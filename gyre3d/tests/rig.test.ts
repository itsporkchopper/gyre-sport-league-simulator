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
 it("carries a leap the engine ruled all the way to a body off the floor",()=>{
  // The seam end to end: the snapshot's own hip height, through the step planner --
  // which has to suspend the gait and hold the feet against the take-off -- and into
  // the pose. An engine that rules a leap nobody can see has not modelled one.
  const track=new MotionTrack();
  const hz=50, peak=.45, duration=2*Math.sqrt(2*peak/9.81);
  const frames:{t:number;lift:number;pose:ReturnType<typeof solvePose>}[]=[];
  for(let i=0;i<=Math.round(3*hz);i++){
   const t=i/hz, u=(t-1)/duration;
   const lift=u<=0||u>=1 ? 0:4*peak*u*(1-u);
   const motion=track.capture([{id:"leaper",pos:{x:0,y:t*3},vel:{x:0,y:3},facing:0,lift,visible:true}],t,1).leaper!;
   const position=new Vector3(0,0,-t*3);
   frames.push({t,lift,pose:solvePose({id:"leaper",time:t,speed:motion.speed,distance:motion.distance,cycle:motion.cycle,action:"run",
    lift:motion.lift,liftRate:motion.liftRate,moveDirection:new Vector3(0,0,-1),
    footTargets:motion.feet.map(f=>({point:new Vector3(...f.point).sub(position),pitch:f.pitch,yaw:0,contact:f.contact}))})});
  }
  const air=frames.filter(f=>f.lift>.05);
  expect(air.length,"the arc reaches the track").toBeGreaterThan(20);
  expect(air.every(f=>f.pose.contacts.every(c=>!c)),"both feet leave the floor").toBe(true);
  const top=frames.reduce((best,f)=>f.lift>best.lift?f:best);
  expect(top.pose.pelvis.y,"the hips take the arc").toBeGreaterThan(frames[0]!.pose.pelvis.y+.35);
  for(let i=0;i<2;i++) expect(top.pose.feet[i]!.y,"and the feet come with them").toBeGreaterThan(.35);
  // The landing puts both feet down together, and from there the stride resumes: at
  // three metres a second a stance comes round inside every half second, so the last
  // half second has a foot on the floor in it. Not the last FRAME -- a run has a flight
  // phase, and the last frame is entitled to be in it.
  const down=frames.filter(f=>f.t>1+duration);
  expect(down.some(f=>f.pose.contacts.every(Boolean)),"and it lands").toBe(true);
  expect(down.slice(-Math.round(hz/2)).some(f=>f.pose.contacts.some(Boolean)),"and runs on from there").toBe(true);
  for(const f of frames) for(let i=0;i<2;i++) expect(f.pose.feet[i]!.y).toBeGreaterThanOrEqual(-1e-9);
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
  // Twelve metres a second at the peak of the follow-through, which is a throwing hand
  // and not a jump: it is one smooth hump three frames wide, and a hand that threw a
  // ball travels faster than one that let go of it. `nothing moves faster than a body
  // can` in tests/locomotion.ts is what bounds the speed itself.
  expect(worst).toBeLessThan(.12);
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
 it("starts a gather from the pose the athlete was already in", () => {
  // The engine ramps where the BALL is over the gather and the rig used to take the
  // reach at full strength from the first frame of it: an athlete upright on one frame
  // and folded to the floor on the next with both hands already down there. Reaching
  // for a ball is a movement, and the frame it starts on is the one before it.
  const free = solvePose({ ...idle, time: .5 });
  for (const ball of [new Vector3(0, .09, -.4), new Vector3(0, .09, -1.145), new Vector3(.1, 1.875, 0)]) {
   const reaching = solvePose({ ...idle, time: .5, action: "hold", ball, gather: 0 });
   const joints = (p: typeof free) => [p.head, p.chest, p.pelvis, ...p.hands, ...p.knees, ...p.feet];
   expect(Math.max(...joints(free).map((j, i) => j.distanceTo(joints(reaching)[i]!))),
    `gather from ${ball.toArray()}`).toBeLessThan(.002);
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
     // Against a floor as well as against the frame before. A ratio alone is not a
     // measure of a spike anywhere near a turning point: every smooth curve passes
     // through a frame where it has barely moved, and the frame after that one is a
     // large multiple of nothing. A joint that moves eleven millimetres after six is a
     // hip cresting its own flight arc, not a jump. The floor is what a swing foot
     // covers in a frame at this pace -- three or four centimetres -- so nothing below
     // it is a spike by any measure; eight centimetres after two still is, and that is
     // what this catches, alongside the absolute bound above.
     if (last) expect(move, `${speed} m/s frame ${f} spike`).toBeLessThan(Math.max(last * 1.8, .035));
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

describe("standing and watching", () => {
 const facing = (p: ReturnType<typeof solvePose>) => new Vector3(0, 0, -1).applyQuaternion(p.headQuat);
 it("turns the head onto the play when nothing nearer has claimed the gaze", () => {
  // Fourteen heads all pointed down their own headings is the difference between a
  // floor of athletes and a floor of markers, and it costs one clamped neck rotation.
  const ahead = facing(solvePose(idle));
  const right = facing(solvePose({ ...idle, lookAt: new Vector3(6, 1.4, -6) }));
  const left = facing(solvePose({ ...idle, lookAt: new Vector3(-6, 1.4, -6) }));
  expect(right.x).toBeGreaterThan(ahead.x + .15);
  expect(left.x).toBeLessThan(ahead.x - .15);
  // Behind the athlete is a glance over the shoulder within a neck's range, never a
  // head screwed round to stare backwards.
  const behind = facing(solvePose({ ...idle, lookAt: new Vector3(0, 1.4, 8) }));
  expect(behind.z).toBeLessThan(0);
 });
 it("leaves the gaze of an athlete who already has something to look at", () => {
  // A carrier watches the ball in their own hands, a thrower watches the throw away,
  // and a blocker watches the ball being contested. The play is the fallback, not an
  // override, or every one of those poses loses its own look.
  const ball = new Vector3(0, 1.7, 0), away = new Vector3(-8, 1.4, 6);
  for (const claimed of [{ action: "hold" as const, ball },
   { action: "block" as const, actionTime: 0, contact: new Vector3(.5, 1.95, -.35) }]) {
   const own = facing(solvePose({ ...idle, ...claimed }));
   expect(own.distanceTo(facing(solvePose({ ...idle, ...claimed, lookAt: away })))).toBeLessThan(1e-9);
  }
 });
 it("shifts its weight from one foot to the other instead of standing to attention", () => {
  // The old idle swayed the hips a symmetric two and a half centimetres on a plain
  // sine, which spends all of its time in transit and none of it standing on anything.
  const held = Array.from({ length: 24 * 30 }, (_, i) => solvePose({ ...idle, time: i / 30 }));
  const hips = held.map(p => p.pelvis.x);
  expect(Math.min(...hips)).toBeLessThan(-.06);
  expect(Math.max(...hips)).toBeGreaterThan(.06);
  // Dwelling, not swinging: most of the time the weight is committed to one side.
  expect(held.filter(p => Math.abs(p.pelvis.x) > .06).length / held.length).toBeGreaterThan(.5);
  for (const [i, p] of held.entries()) {
   // The hips list toward the loaded side and the shoulders answer the other way,
   // and through all of it both soles stay on the court.
   const hipList = p.hips[1]!.y - p.hips[0]!.y, shoulderList = p.shoulders[1]!.y - p.shoulders[0]!.y;
   if (Math.abs(p.pelvis.x) > .04) expect(Math.sign(hipList), `frame ${i} list`).toBe(Math.sign(p.pelvis.x));
   if (Math.abs(hipList) > .004) expect(Math.sign(shoulderList), `frame ${i} counter-list`).toBe(-Math.sign(hipList));
   for (const foot of p.feet) expect(foot.y).toBeCloseTo(0, 8);
   expect(p.contacts).toEqual([true, true]);
   if (i) expect(p.pelvis.distanceTo(held[i - 1]!.pelvis), `frame ${i} jump`).toBeLessThan(.01);
  }
 });
 it("builds a squad out of individuals rather than one stance fourteen times", () => {
  const widths = Array.from({ length: 14 }, (_, i) => solvePose({ ...idle, id: `home-${i + 1}` }))
   .map(p => Number((p.feet[1]!.x - p.feet[0]!.x).toFixed(4)));
  expect(new Set(widths).size).toBeGreaterThan(10);
  // Individual, not arbitrary: every one of them is still a stance an athlete stands in.
  for (const width of widths) { expect(width).toBeGreaterThan(.30); expect(width).toBeLessThan(.42); }
  // And it is the athlete's own, not the frame's: the same id stands the same way.
  expect(solvePose({ ...idle, id: "home-3" }).feet[1]!.x).toBe(solvePose({ ...idle, id: "home-3", time: 9 }).feet[1]!.x);
 });
});

describe("blocking", () => {
 const block = (contact: Vector3 | undefined, actionTime: number) =>
  solvePose({ id: "player-a", time: 0, speed: 0, distance: 0, action: "block", actionTime, contact });
 // At the top of the contest rather than at the first frame of it. The arms used to be
 // fully overhead on the frame the engine ruled the block, which is a hundred and fifty
 // metres a second of hand out of a ready stance; they go up over the first half of the
 // window now, so the pose this is asking about is the one at the top of it.
 const TOP = .12;
 it("plays the ball it is contesting rather than one generic raise", () => {
  const left = block(new Vector3(-.5, 1.95, -.35), TOP), right = block(new Vector3(.5, 1.95, -.35), TOP);
  expect(left.hands[0]!.x).toBeLessThan(right.hands[0]!.x - .12);
  expect(left.chest.x).toBeLessThan(right.chest.x);
  for (const [p, i] of [[left, 0], [right, 1]] as const) {
   const ball = i ? new Vector3(.5, 1.95, -.35) : new Vector3(-.5, 1.95, -.35);
   expect(p.hands[i]!.distanceTo(ball), "near hand contests the ball").toBeLessThan(.26);
  }
 });
 it("does not reach through its own back for a ball behind it", () => {
  // The engine's resolver reads reach and not facing, so it can rule a touch on a ball
  // passing behind an athlete; the arm went to it through the trunk -- both hands
  // folded behind the back, palms up. A shoulder reaches a little past the frontal
  // plane and no further: behind that the hands go up, not round.
  for (const x of [.3, -.3, 0]) {
   const behind = block(new Vector3(x, 1.9, .60), TOP);
   for (let i = 0; i < 2; i++) {
    expect(behind.hands[i]!.z, `hand ${i} stays ahead of the shoulder line`).toBeLessThan(behind.shoulders[i]!.z + .12);
    expect(behind.hands[i]!.y, `and goes up`).toBeGreaterThan(behind.shoulders[i]!.y + .25);
   }
  }
  // And a ball beside the athlete is still played: the transition is a band, not a wall.
  const beside = block(new Vector3(.6, 1.9, .05), TOP);
  expect(beside.hands[1]!.distanceTo(new Vector3(.6, 1.9, .05))).toBeLessThan(.30);
 });
 it("enters and leaves the contest from the ready pose it interrupted", () => {
  const ball = new Vector3(.5, 1.95, -.35);
  const ready = solvePose({ id: "player-a", time: 0, speed: 0, distance: 0, action: "idle" });
  const joints = (p: typeof ready) => [p.head, p.chest, p.pelvis, ...p.hands, ...p.feet];
  const apart = (p: typeof ready) => Math.max(...joints(p).map((j, i) => j.distanceTo(joints(ready)[i]!)));
  // Both ends. The engine rules a block at the instant it decides one, so the first
  // frame of the window has to be the stance it interrupted just as the last one does:
  // held at full strength from the first frame, the arms went from a ready stance to
  // fully overhead between two frames, which is the largest jump anywhere in the rig.
  expect(apart(block(ball, 0)), "enters from the ready stance").toBeLessThan(.002);
  expect(apart(block(ball, .25)), "and is back in it by the end").toBeLessThan(.02);
  let worst = 0;
  for (let f = 1; f <= 30; f++) worst = Math.max(worst, ...joints(block(ball, f / 120)).map((j, i) => j.distanceTo(joints(block(ball, (f - 1) / 120))[i]!)));
  // A contest is explosive: a metre and a fifth of hand up and back inside a quarter of
  // a second is fifteen metres a second at the peak of the curve, and no smooth curve
  // over that window is slower. The bound this replaces was .09, which was measured
  // against a block that snapped up in one frame and only ever eased down -- it never
  // saw the raise at all.
  expect(worst, "no jump through the block").toBeLessThan(.135);
 });
});

describe("defending", () => {
 // The defence the engine names: a marker on his man, a Pivot closing the carrier, the
 // presser inside a stride of him, the Warden set on the axis, and the thief's snatch.
 // Before these there was one defensive word in the vocabulary, `block`, and every one
 // of these athletes was posed as a body standing on a formation point.
 type Action = "mark" | "close" | "press" | "guard";
 const still = (action: Action | "idle", at: Vector3, weight: number, time = 0) =>
  solvePose({ id: "player-a", time, speed: 0, distance: 0, action, ...(weight > 0 ? { engage: { at, weight } } : {}), lookAt: at.clone().setY(1.7) });
 const ready = solvePose({ id: "player-a", time: 0, speed: 0, distance: 0, action: "idle", lookAt: new Vector3(0, 1.7, -2.2) });
 const joints = (p: typeof ready) => [p.head, p.chest, p.pelvis, ...p.hands, ...p.elbows, ...p.feet, ...p.knees];
 const apart = (a: typeof ready, b: typeof ready) => Math.max(...joints(a).map((j, i) => j.distanceTo(joints(b)[i]!)));
 const MAN = new Vector3(0, 0, -2.2), CARRIER = new Vector3(.6, 0, -2.0), CLOSE = new Vector3(.25, 0, -.95), SHOOTER = new Vector3(0, 0, -6);
 it("is exactly the bystander with nothing to defend, and with a weight on the wrong word", () => {
  for (const [action, at] of [["mark", MAN], ["close", CARRIER], ["press", CLOSE], ["guard", SHOOTER]] as const)
   expect(still(action, at, 0), `${action} at nothing`).toEqual(still("idle", at, 0));
  // A weight arriving on an action that is not a duty is nothing either.
  expect(solvePose({ id: "player-a", time: 0, speed: 0, distance: 0, action: "idle", engage: { at: MAN, weight: 1 }, lookAt: MAN.clone().setY(1.7) })).toEqual(ready);
 });
 it("a marker sinks, widens and brings the hands up in front", () => {
  const mark = still("mark", MAN, 1);
  expect(mark.pelvis.y, "lower").toBeLessThan(ready.pelvis.y - .06);
  expect(mark.feet[1]!.x - mark.feet[0]!.x, "wider").toBeGreaterThan((ready.feet[1]!.x - ready.feet[0]!.x) * 1.15);
  for (let i = 0; i < 2; i++) {
   expect(mark.hands[i]!.y, "hands up").toBeGreaterThan(ready.hands[i]!.y + .15);
   expect(mark.hands[i]!.z, "and in front").toBeLessThan(ready.hands[i]!.z - .10);
   expect(mark.handCurl[i], "ready, not fisted").toBeLessThan(ready.handCurl[i]!);
  }
  expect(mark.chest.z - mark.pelvis.z, "trunk over the feet").toBeLessThan(ready.chest.z - ready.pelvis.z - .02);
 });
 it("a close-out puts the arm on the ball's side highest and both hands wide", () => {
  const close = still("close", CARRIER, 1);
  for (let i = 0; i < 2; i++) expect(close.hands[i]!.y, "above the shoulder").toBeGreaterThan(close.shoulders[i]!.y);
  expect(close.hands[1]!.y, "the near arm leads").toBeGreaterThan(close.hands[0]!.y + .08);
  expect(close.hands[1]!.x - close.hands[0]!.x, "wide").toBeGreaterThan((ready.hands[1]!.x - ready.hands[0]!.x) + .30);
  // Mirrored for a carrier on the other side.
  const other = still("close", new Vector3(-.6, 0, -2.0), 1);
  expect(other.hands[0]!.y).toBeGreaterThan(other.hands[1]!.y + .08);
 });
 it("the Warden is set lower and wider than anyone, with open palms", () => {
  const set = still("guard", SHOOTER, 1), mark = still("mark", MAN, 1);
  expect(set.pelvis.y).toBeLessThan(mark.pelvis.y - .03);
  expect(set.feet[1]!.x - set.feet[0]!.x).toBeGreaterThan(mark.feet[1]!.x - mark.feet[0]!.x + .05);
  for (let i = 0; i < 2; i++) {
   expect(set.hands[i]!.y).toBeGreaterThan(set.shoulders[i]!.y - .05);
   expect(Math.abs(set.hands[i]!.x), "wide").toBeGreaterThan(.45);
   expect(set.handCurl[i]).toBeLessThan(.15);
  }
  // Every sole stays on the floor: a set is a stance, not a crouch on the toes.
  for (const foot of set.feet) expect(foot.y).toBeCloseTo(0, 6);
 });
 it("a press keeps one hand going for the ball and never at full stretch", () => {
  const ball = CLOSE.clone().add(new Vector3(0, 1.25, 0));
  let nearest = Infinity, furthest = 0;
  for (let f = 0; f <= 240; f++) {
   const p = still("press", CLOSE, 1, f / 120);
   const d = Math.min(...p.hands.map(h => h.distanceTo(ball)));
   nearest = Math.min(nearest, d); furthest = Math.max(furthest, d);
   // The near hand is the one on the ball's side; the other holds the guard up.
   expect(p.hands[1]!.distanceTo(ball)).toBeLessThan(p.hands[0]!.distanceTo(ball));
   expect(p.hands[0]!.y).toBeGreaterThan(ready.hands[0]!.y + .10);
  }
  expect(nearest, "reaches for it").toBeLessThan(.30);
  expect(nearest, "short of it").toBeGreaterThan(.08);
  expect(furthest - nearest, "and keeps going").toBeGreaterThan(.10);
 });
 it("arrives on the engagement without a step in it", () => {
  // The engine fades the weight over the metres of approach; whatever it publishes
  // between two frames, the body between the bystander and the stance is continuous.
  for (const [action, at] of [["mark", MAN], ["close", CARRIER], ["press", CLOSE], ["guard", SHOOTER]] as const) {
   let previous = still(action, at, 0);
   for (let w = 1; w <= 100; w++) {
    const now = still(action, at, w / 100);
    // A hand goes from the hip to overhead across the sweep, so a hundredth of it is
    // a centimetre and a half; the engine spends the sweep over two and a half metres
    // of approach, which at a sprint is still six milliseconds a step.
    expect(apart(now, previous), `${action} at ${w}%`).toBeLessThan(.025);
    previous = now;
   }
  }
 });
 it("a marker running to his man is a runner", () => {
  // The stance is gated off the run, on the gait's own curve: a marker at pace is not
  // holding a stance, he is getting there. Recorded footfalls are left to the planner.
  const running = (weight: number) => solvePose({ id: "player-a", time: 0, speed: 4, distance: 1.3, action: "mark", ...(weight > 0 ? { engage: { at: MAN, weight } } : {}) });
  expect(apart(running(1), running(0))).toBeLessThan(.002);
 });
 it("a strip enters from the carry and is back in it by the end", () => {
  const taken = new Vector3(.55, 1.45, -.95);
  const snatch = (weight: number) => solvePose({ id: "player-a", time: 0, speed: 0, distance: 0, action: "strip", ball: taken, gather: 1 - weight, engage: { at: taken.clone().setY(0), weight } });
  const carry = (weight: number) => solvePose({ id: "player-a", time: 0, speed: 0, distance: 0, action: "hold", ball: taken, gather: 1 - weight });
  expect(apart(snatch(1), carry(1)), "enters from the gather it interrupted").toBeLessThan(.002);
  expect(apart(snatch(0), carry(0)), "and is the carry by the end").toBeLessThan(.002);
  const top = snatch(1 - .12 / .35), same = carry(1 - .12 / .35);
  expect(top.pelvis.clone().setY(0).distanceTo(same.pelvis.clone().setY(0)), "the hips go after the ball").toBeGreaterThan(.05);
  expect(top.pelvis.z, "toward the carrier").toBeLessThan(same.pelvis.z);
  // Against the gather the engine runs underneath it, which is the fast thing here: a
  // hand brings a ball in from arm's length in a quarter of a second. The snatch adds
  // the hips and the trunk to that, and must not add a step.
  let worst = 0, baseline = 0;
  for (let f = 1; f <= 42; f++) {
   worst = Math.max(worst, apart(snatch(1 - f / 120 / .35), snatch(1 - (f - 1) / 120 / .35)));
   baseline = Math.max(baseline, apart(carry(1 - f / 120 / .35), carry(1 - (f - 1) / 120 / .35)));
  }
  expect(worst, "no jump through the snatch").toBeLessThan(baseline + .015);
 });
});

import { spineFrame } from "../src/rig/pose";
describe("the trunk between the hips and the ribs", () => {
 // A run at pace is the pose that used to shear the waist: the pelvis turns with the
 // swinging leg and the shoulder girdle turns against it, about one shared origin.
 const running = solvePose({ id: "spine-audit", speed: 6, distance: 0, cycle: .18, time: 0, action: "run" });
 const throwing = solvePose({ id: "spine-audit", speed: 0, distance: 0, time: 0, action: "pass", actionTime: .18,
  releaseOrigin: new Vector3(0, 1.7, 0), releaseDirection: new Vector3(0, .1, -1).normalize() });

 it("ends exactly where the rigid rod ended, so nothing hung off the chest moves", () => {
  for (const pose of [running, throwing, solvePose(idle)]) {
   expect(spineFrame(pose, 0).point.distanceTo(pose.pelvis)).toBeLessThan(1e-9);
   expect(spineFrame(pose, 1).point.distanceTo(pose.chest)).toBeLessThan(1e-9);
   expect(spineFrame(pose, 0).quat.angleTo(pose.pelvisQuat)).toBeLessThan(1e-6);
   expect(spineFrame(pose, 1).quat.angleTo(pose.chestQuat)).toBeLessThan(1e-6);
  }
 });
 it("leaves the pelvis along the pelvis and arrives at the chest along the chest", () => {
  // A surface tangent to neither end creases at both. The tangent is the segment's own
  // up axis, which is what makes the waistband sit flat on the hips.
  const e = 1e-4;
  for (const pose of [running, throwing]) {
   for (const [t, quat] of [[0, pose.pelvisQuat], [1, pose.chestQuat]] as const) {
    const step = spineFrame(pose, t + (t ? -e : e)).point.sub(spineFrame(pose, t).point).normalize();
    const axis = new Vector3(0, 1, 0).applyQuaternion(quat).multiplyScalar(t ? -1 : 1);
    expect(step.dot(axis), `tangent at ${t}`).toBeGreaterThan(.9995);
   }
  }
 });
 it("spends the bend low and the twist high, as a spine does", () => {
  // Flexion is mostly lumbar and axial rotation mostly thoracic. Spending both evenly
  // up the trunk is what makes a bending body read as a hosepipe.
  const half = spineFrame(throwing, .5).quat;
  const bendAt = (q: typeof half) => new Vector3(0, 1, 0).applyQuaternion(q).angleTo(new Vector3(0, 1, 0).applyQuaternion(throwing.pelvisQuat));
  const total = bendAt(throwing.chestQuat);
  expect(total, "the throw folds the trunk").toBeGreaterThan(.15);
  expect(bendAt(half) / total, "half way up, most of the fold is done").toBeGreaterThan(.55);
  const twistAt = (q: typeof half) => {
   const across = new Vector3(1, 0, 0).applyQuaternion(q);
   const base = new Vector3(1, 0, 0).applyQuaternion(throwing.pelvisQuat);
   return Math.abs(Math.atan2(across.x * base.z - across.z * base.x, across.x * base.x + across.z * base.z));
  };
  const turned = twistAt(throwing.chestQuat);
  expect(turned, "and turns it").toBeGreaterThan(.15);
  expect(twistAt(half) / turned, "half way up, most of the turn is still to come").toBeLessThan(.45);
 });
 it("moves smoothly up the trunk and smoothly through a stride", () => {
  for (const pose of [running, throwing]) {
   let previous = spineFrame(pose, -.42);
   for (let i = -41; i <= 100; i++) {
    const now = spineFrame(pose, i / 100);
    expect(now.point.distanceTo(previous.point), `step at ${i / 100}`).toBeLessThan(.014);
    expect(now.quat.angleTo(previous.quat), `turn at ${i / 100}`).toBeLessThan(.05);
    previous = now;
   }
  }
  for (const t of [-.3, 0, .25, .5, .75, 1]) {
   let previous = spineFrame(solvePose({ id: "spine-audit", speed: 6, distance: 0, cycle: 0, time: 0, action: "run" }), t);
   for (let f = 1; f <= 120; f++) {
    const now = spineFrame(solvePose({ id: "spine-audit", speed: 6, distance: 0, cycle: f / 120, time: 0, action: "run" }), t);
    expect(now.point.distanceTo(previous.point), `${t} frame ${f}`).toBeLessThan(.03);
    previous = now;
   }
  }
 });
});
