import { RIG } from "../src/rig/dimensions";
import { describe, expect, it } from "vitest";
import { solvePose } from "../src/rig/pose";
import { MotionTrack } from "../src/rig/motion";
import { Vector3 } from "three";

const idle = { id: "player-a", time: 0, speed: 0, action: "idle" as const, distance: 0 };
describe("anatomy and contact", () => {
 it("keeps an upright head and both idle soles on the court", () => {
  const pose = solvePose(idle);
  expect(Math.abs(pose.head.z - pose.pelvis.z)).toBeLessThan(.04);
  for (const foot of pose.feet) expect(foot.y).toBeCloseTo(0, 8);
  expect(pose.head.y).toBeGreaterThan(1.55);
 });
 it("folds knees forward of the hip-to-ankle line while feet remain planted", () => {
  const pose = solvePose({...idle, ball: new Vector3(0,.09,-.4)});
  for (let i=0;i<2;i++) {
   expect(pose.knees[i]!.z).toBeLessThan((pose.hips[i]!.z + pose.ankles[i]!.z)/2);
   expect(pose.feet[i]!.y).toBeCloseTo(0, 8);
  }
 });
 it.each([[0,1.7,0],[0,.09,-.4],[0,.09,-1.145],[.1,1.875,0]])("reaches held/gathered ball (%s,%s,%s) with head clearance", (x,y,z) => {
  const ball = new Vector3(x,y,z), pose=solvePose({...idle, ball});
  for(let i=0;i<2;i++) {
   expect(pose.hands[i]!.distanceTo(pose.handTargets[i]!)).toBeLessThan(.015);
   expect(pose.shoulders[i]!.distanceTo(pose.elbows[i]!)).toBeCloseTo(RIG.upperArm,5);
   expect(pose.elbows[i]!.distanceTo(pose.hands[i]!)).toBeCloseTo(RIG.forearm,5);
  }
  // Clearance is owed to the ball the viewer can see, which is where the rig holds it.
  // The engine's possession point sits inside a standing athlete's head by construction.
  expect(pose.head.distanceTo(pose.carry!)).toBeGreaterThan(.235);
  expect(Math.min(...pose.hands.map(h=>h.distanceTo(pose.carry!)))).toBeLessThan(.16);
 });
 it("uses independent distance-driven strides and lifts only swing feet", () => {
  const a=solvePose({...idle,speed:3,distance:.4}), b=solvePose({...idle,id:"player-b",speed:3,distance:.4});
  expect(a.feet.map(f=>f.toArray())).not.toEqual(b.feet.map(f=>f.toArray()));
  expect(solvePose({...idle,speed:3,distance:.4,time:20}).feet).toEqual(a.feet);
  for(let d=0;d<5;d+=.02) {
   const p=solvePose({...idle,speed:3,distance:d});
   p.feet.forEach((foot,i)=>{ expect(foot.y).toBeGreaterThanOrEqual(0); if(p.contacts[i]) expect(foot.y).toBe(0); });
  }
 });
});
describe("presentation motion history",()=>{
 it("retains distance across duplicate ticks and interpolates rewind without render-rate dependence",()=>{
  const track=new MotionTrack();
  const p={id:"p",pos:{x:0,y:0},visible:true,facing:0};
  const a=track.capture([p],0,1);
  const b=track.capture([{...p,pos:{x:0,y:1}}],1,1);
  const duplicate=track.capture([{...p,pos:{x:0,y:1}}],1,1);
  expect(b.p!.distance).toBe(1); expect(duplicate.p!.distance).toBe(1);
  expect(track.interpolate(a,b,.25).p!.distance).toBe(.25);
  expect(track.interpolate(a,b,.75).p!.distance).toBe(.75);
 });
});

describe("athletic cycle quality", () => {
 it("has running flight and cyclic compression rather than a crouched walk", () => {
  const poses = Array.from({length: 200}, (_, i) => solvePose({...idle, speed:4, distance:i*.02}));
  expect(poses.some(p=>p.contacts.every(c=>!c))).toBe(true);
  expect(poses.some(p=>p.contacts.every(Boolean))).toBe(false);
  expect(Math.max(...poses.map(p=>p.pelvis.y))-Math.min(...poses.map(p=>p.pelvis.y))).toBeGreaterThan(.025);
 });
 it("keeps a lateral gather continuous across a 30 cm reach", () => {
  const a = solvePose({...idle, ball:new Vector3(.3-1e-7,.09,0)});
  const b = solvePose({...idle, ball:new Vector3(.3+1e-7,.09,0)});
  expect(a.head.distanceTo(b.head)).toBeLessThan(.001);
 });
});

describe("releases", () => {
 const stand = { id: "player-a", time: 0, speed: 0, distance: 0 } as const;
 const aim = (action: "pass" | "shot") => new Vector3(0, action === "shot" ? .55 : .1, -1).normalize();
 const thrown = (action: "pass" | "shot", actionTime: number) =>
  solvePose({ ...stand, action, actionTime, releaseOrigin: new Vector3(0, 1.7, 0), releaseDirection: aim(action) });
 const joints = (p: ReturnType<typeof solvePose>) => [p.head, p.chest, p.pelvis, ...p.hands, ...p.feet, ...p.knees];
 const apart = (a: ReturnType<typeof solvePose>, b: ReturnType<typeof solvePose>) =>
  Math.max(...joints(a).map((j, i) => j.distanceTo(joints(b)[i]!)));

 it.each(["pass", "shot"] as const)("leaves the carry it came out of without a %s pose switch", action => {
  // The engine gives no wind-up: the release frame follows a held ball directly, so
  // the throw has to start from the carry rather than replace it.
  expect(apart(solvePose({ ...stand, action: "hold", ball: new Vector3(0, 1.7, 0) }), thrown(action, 0))).toBeLessThan(.01);
  expect(apart(thrown(action, .35), solvePose({ ...stand, action: "idle" }))).toBeLessThan(.02);
 });
 it("whips the chest through the aim instead of laying the trunk back", () => {
  const arc = Array.from({ length: 43 }, (_, f) => thrown("pass", f / 120));
  const lean = arc.map(p => p.chest.z - p.pelvis.z);
  expect(lean[0]!).toBeLessThan(.15);
  expect(Math.min(...lean)).toBeLessThan(-.12);
  expect(Math.max(...lean.slice(0, 12))).toBeLessThan(.15);
 });
 it("crosses the whole action without a jump at any frame", () => {
  let worst = 0;
  for (let f = 1; f <= 48; f++) {
   const t = f / 120;
   worst = Math.max(worst, apart(thrown("pass", t - 1 / 120), solvePose(t >= .35
    ? { ...stand, action: "idle" }
    : { ...stand, action: "pass", actionTime: t, releaseOrigin: new Vector3(0, 1.7, 0), releaseDirection: aim("pass") })));
  }
  expect(worst).toBeLessThan(.10);
 });
 it("throws with the free arm in front of the athlete, not behind them", () => {
  for (const t of [0, .05, .1, .15]) expect(thrown("pass", t).hands[0]!.z).toBeLessThan(.10);
 });
});

describe("carrying", () => {
 const carry = (speed: number, cycle: number, id = "player-a", extra: Record<string, unknown> = {}) =>
  solvePose({ id, time: cycle, speed, distance: 0, cycle, action: "carry", ball: new Vector3(0, 1.7, 0), ...extra });
 const cyclePoses = (speed: number, id = "player-a") => Array.from({ length: 120 }, (_, i) => carry(speed, i / 120, id));

 it.each([0, 1.4, 3, 5, 7])("holds the ball in a hand and clear of the head at %s m/s", speed => {
  for (const p of cyclePoses(speed)) {
   // The engine parks possession on the athlete's own axis at head height. Posed
   // literally that is a ball inside the skull and two hands beside the ear.
   expect(Math.min(...p.hands.map(h => h.distanceTo(p.carry!)))).toBeLessThan(.16);
   expect(p.head.distanceTo(p.carry!)).toBeGreaterThan(.30);
   expect(p.carry!.y).toBeGreaterThan(.9);
   expect(Math.hypot(p.carry!.x, p.carry!.z), "presentation offset in plan").toBeLessThan(.28);
  }
 });
 it("frees the arm that is not carrying once the athlete is running", () => {
  const swingOf = (poses: ReturnType<typeof solvePose>[], i: number) =>
   Math.max(...poses.map(p => p.hands[i]!.z)) - Math.min(...poses.map(p => p.hands[i]!.z));
  for (const speed of [4, 7]) {
   const poses = cyclePoses(speed), free = poses[0]!.carry!.x > 0 ? 0 : 1;
   const running = Array.from({ length: 120 }, (_, i) => solvePose({ id: "player-a", time: i / 120, speed, distance: 0, cycle: i / 120, action: "run" }));
   // Both hands used to be welded to the ball: .001 m of travel over a full cycle.
   expect(swingOf(poses, free), `${speed} m/s free arm`).toBeGreaterThan(swingOf(running, free) * .7);
   expect(swingOf(poses, 1 - free), `${speed} m/s carrying arm`).toBeLessThan(.16);
  }
  // A walk still carries with both hands.
  for (const i of [0, 1]) expect(swingOf(cyclePoses(1.2), i)).toBeLessThan(.10);
 });
 it("keeps the gait's trunk rotation under a carry instead of locking the torso", () => {
  const poses = cyclePoses(6);
  const twist = (p: ReturnType<typeof solvePose>) => p.chest.x - p.pelvis.x;
  expect(Math.max(...poses.map(twist)) - Math.min(...poses.map(twist))).toBeGreaterThan(.04);
  expect(Math.max(...poses.map(p => p.chest.z - p.pelvis.z))).toBeLessThan(0);
 });
 it("mirrors a left-handed carrier rather than posing a broken right-handed one", () => {
  const sides = new Set(Array.from({ length: 40 }, (_, i) => Math.sign(carry(5, 0, `player-${i}`).carry!.x)));
  expect(sides).toEqual(new Set([-1, 1]));
  for (let i = 0; i < 40; i++) {
   const p = carry(5, 0, `player-${i}`), near = p.carry!.x > 0 ? 1 : 0;
   expect(p.hands[near]!.distanceTo(p.carry!), `player-${i} carries on its own side`).toBeLessThan(.16);
  }
 });
 it("reaches the carry through the engine's gather without a jump", () => {
  const from = new Vector3(0, .09, -.4), hold = new Vector3(0, 1.7, 0);
  for (const speed of [0, 4]) {
   let previous: ReturnType<typeof solvePose> | undefined, last = 0;
   for (let f = 0; f <= 60; f++) {
    const t = f / 120, gather = Math.min(1, t / .25);
    const p = solvePose({ id: "player-a", time: t, speed, distance: 0, cycle: t, action: "hold", gather,
     ball: from.clone().lerp(hold, gather) });
    // The ball is exactly where the engine's gather put it until the gather lands.
    if (gather === 0) expect(p.carry!.distanceTo(from)).toBeLessThan(1e-9);
    if (previous) {
     // The engine moves a gathered ball 1.66 m in .25 s -- 6.6 m/s -- and the athlete
     // has to follow it, so what matters is that nothing spikes: no frame may run away
     // from the one before it, and none may outrun the ball by more than half again.
     const joints = (q: typeof p) => [q.head, q.chest, q.pelvis, ...q.hands, ...q.feet, q.carry!];
     const move = Math.max(...joints(p).map((j, i) => j.distanceTo(joints(previous!)[i]!)));
     expect(move, `${speed} m/s frame ${f}`).toBeLessThan(.10);
     if (last) expect(move / Math.max(last, 1e-6), `${speed} m/s frame ${f} spike`).toBeLessThan(1.8);
     last = move;
    }
    previous = p;
   }
  }
 });
 it("hands a thrown ball back to its trajectory instead of keeping it in the fist", () => {
  const throwAt = (actionTime: number) => solvePose({ id: "player-a", time: 0, speed: 4, distance: 0, cycle: 0,
   action: "pass", actionTime, releaseOrigin: new Vector3(0, 1.7, 0), releaseDirection: new Vector3(0, .1, -1).normalize() });
  // At the release frame the ball is still where it was carried; by the end of the
  // launch window the shift is gone and the ball is exactly on the engine's flight.
  expect(throwAt(0).ballShift!.length()).toBeGreaterThan(.3);
  expect(throwAt(.13).ballShift!.length()).toBeLessThan(.005);
  expect(throwAt(.35).ballShift!.length()).toBeLessThan(.005);
  let last = throwAt(0).ballShift!.length();
  for (let f = 1; f <= 20; f++) {
   const now = throwAt(f / 120).ballShift!.length();
   expect(last - now, `frame ${f}`).toBeLessThan(.06);
   last = now;
  }
 });
 it.each([0, 4])("leaves a %s m/s carry for a throw with every joint and the ball in place", speed => {
  const held = carry(speed, 0);
  const thrown = solvePose({ id: "player-a", time: 0, speed, distance: 0, cycle: 0, action: "pass", actionTime: 0,
   releaseOrigin: new Vector3(0, 1.7, 0), releaseDirection: new Vector3(0, .1, -1).normalize() });
  const joints = (p: typeof held) => [p.head, p.chest, p.pelvis, ...p.hands, ...p.feet, ...p.knees, p.carry!];
  expect(Math.max(...joints(held).map((j, i) => j.distanceTo(joints(thrown)[i]!)))).toBeLessThan(.001);
 });
});

describe("blocking", () => {
 const block = (contact: Vector3 | undefined, actionTime: number) =>
  solvePose({ id: "player-a", time: 0, speed: 0, distance: 0, action: "block", actionTime, contact });
 it("plays the ball it is contesting rather than one generic raise", () => {
  const left = block(new Vector3(-.5, 1.95, -.35), 0), right = block(new Vector3(.5, 1.95, -.35), 0);
  expect(left.hands[0]!.x).toBeLessThan(right.hands[0]!.x - .12);
  expect(left.chest.x).toBeLessThan(right.chest.x);
  for (const [p, i] of [[left, 0], [right, 1]] as const) {
   const ball = i ? new Vector3(.5, 1.95, -.35) : new Vector3(-.5, 1.95, -.35);
   expect(p.hands[i]!.distanceTo(ball), "near hand contests the ball").toBeLessThan(.26);
  }
 });
 it("returns to the ready pose by the end of the engine's block window", () => {
  const ball = new Vector3(.5, 1.95, -.35);
  const ready = solvePose({ id: "player-a", time: 0, speed: 0, distance: 0, action: "idle" });
  const joints = (p: typeof ready) => [p.head, p.chest, p.pelvis, ...p.hands, ...p.feet];
  expect(Math.max(...joints(block(ball, .25)).map((j, i) => j.distanceTo(joints(ready)[i]!)))).toBeLessThan(.02);
  let worst = 0;
  for (let f = 1; f <= 30; f++) worst = Math.max(worst, ...joints(block(ball, f / 120)).map((j, i) => j.distanceTo(joints(block(ball, (f - 1) / 120))[i]!)));
  expect(worst, "no jump through the block").toBeLessThan(.09);
 });
});
