import { RIG } from "../src/rig/dimensions";
import { describe, expect, it } from "vitest";
import { solvePose } from "../src/rig/pose";
import { carrySide } from "../src/rig/carry";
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
  // Measure axial rotation directly. Chest displacement measured lateral rocking,
  // which should be stabilized even while the shoulders turn through a carry.
  const twist = (p: ReturnType<typeof solvePose>) => {
   const forward = new Vector3(0, 0, -1).applyQuaternion(p.chestQuat);
   return Math.atan2(forward.x, -forward.z);
  };
  expect(Math.max(...poses.map(twist)) - Math.min(...poses.map(twist))).toBeGreaterThan(.10);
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
    // a centimetre and a half -- two and a half now that the hands lead the arrival;
    // the engine spends the sweep over two and a half metres of approach, which at a
    // sprint is still six milliseconds a step.
    expect(apart(now, previous), `${action} at ${w}%`).toBeLessThan(.03);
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

describe("attacking", () => {
 // The attack the engine names, the mirror of the defence above: the carrier shielding
 // the ball from a presser, the carrier set and reading the Window, and his teammates
 // showing for the ball on their points and cutting for it on the move. Before these
 // a pressed carrier cradled the ball at his chest with the presser's hand at it, a set
 // shooter watched his own hands, and every receiver stood exactly as a bystander stands.
 type Action = "shield" | "set" | "show" | "cut";
 const BALL = new Vector3(0, 1.7, 0);
 const PRESSER = new Vector3(.35, 0, -.9), KEEP = new Vector3(0, 0, -9), CARRIER = new Vector3(-3, 0, -4);
 const still = (action: Action | "idle" | "hold", at: Vector3, weight: number, time = 0) =>
  solvePose({ id: "player-a", time, speed: 0, distance: 0, action, ...(weight > 0 ? { engage: { at, weight } } : {}),
   ...(action === "shield" || action === "set" || action === "hold" ? { ball: BALL } : {}), lookAt: at.clone().setY(1.6) });
 const hold = still("hold", PRESSER, 0), ready = still("idle", CARRIER, 0);
 const joints = (p: typeof ready) => [p.head, p.chest, p.pelvis, ...p.hands, ...p.elbows, ...p.feet, ...p.knees];
 const apart = (a: typeof ready, b: typeof ready) => Math.max(...joints(a).map((j, i) => j.distanceTo(joints(b)[i]!)));
 const forward = (p: typeof ready) => new Vector3(0, 0, -1).applyQuaternion(p.headQuat);
 it("is exactly the hold or the bystander with nothing to play against, and with a weight on the wrong word", () => {
  expect(still("shield", PRESSER, 0)).toEqual(hold);
  expect(still("set", KEEP, 0)).toEqual(still("hold", KEEP, 0));
  expect(still("show", CARRIER, 0)).toEqual(ready);
  expect(still("cut", CARRIER, 0)).toEqual(ready);
  expect(solvePose({ id: "player-a", time: 0, speed: 0, distance: 0, action: "hold", ball: BALL, engage: { at: PRESSER, weight: 1 }, lookAt: PRESSER.clone().setY(1.6) })).toEqual(hold);
 });
 it("a shield takes the ball to the hip away from the presser and turns the body between", () => {
  const shield = still("shield", PRESSER, 1);
  expect(Math.sign(shield.carry!.x), "the ball on the far side").toBe(-Math.sign(PRESSER.x));
  expect(Math.abs(shield.carry!.x), "at the hip, not the chest").toBeGreaterThan(.12);
  expect(shield.carry!.y).toBeLessThan(hold.carry!.y - .10);
  expect(shield.carry!.distanceTo(PRESSER.clone().setY(1.25)), "further from him than the hold left it").toBeGreaterThan(hold.carry!.distanceTo(PRESSER.clone().setY(1.25)) + .10);
  expect(shield.pelvis.y, "lower").toBeLessThan(hold.pelvis.y - .04);
  // The free arm is the one on the presser's side, and it is bent and low across the
  // front -- a straight arm fending him off is a foul (7.3), so it is a guard, not a bar.
  const near = PRESSER.x > 0 ? 1 : 0;
  expect(shield.hands[near]!.distanceTo(shield.shoulders[near]!), "bent").toBeLessThan(.48);
  expect(shield.hands[near]!.y).toBeLessThan(shield.shoulders[near]!.y);
  expect(shield.hands[near]!.y).toBeGreaterThan(shield.pelvis.y - .05);
  // Mirrored for a presser on the other side.
  const other = still("shield", new Vector3(-.35, 0, -.9), 1);
  expect(Math.sign(other.carry!.x)).toBe(1);
 });
 it("a set cocks the ball at the shoulder, staggers toward the Keep and looks at the Window", () => {
  const set = still("set", KEEP, 1), plain = still("hold", KEEP, 0);
  expect(set.carry!.y, "up at the shoulder").toBeGreaterThan(plain.carry!.y + .06);
  expect(Math.abs(set.carry!.x), "to the throwing side").toBeGreaterThan(.14);
  expect(set.carry!.z, "and back off the chest").toBeGreaterThan(plain.carry!.z - .02);
  expect(Math.abs(set.feet[0]!.z - set.feet[1]!.z), "staggered").toBeGreaterThan(Math.abs(plain.feet[0]!.z - plain.feet[1]!.z) + .06);
  expect(forward(set).y, "the eyes up off the hands and on the Window").toBeGreaterThan(forward(plain).y + .12);
  expect(Math.min(...set.hands.map(h => h.distanceTo(set.carry!))), "both hands still on the ball").toBeLessThan(.16);
 });
 it("showing presents both hands to the carrier, open", () => {
  const show = still("show", CARRIER, 1);
  for (let i = 0; i < 2; i++) {
   expect(show.hands[i]!.y, "chest high").toBeGreaterThan(show.pelvis.y + .20);
   expect(show.hands[i]!.y).toBeLessThan(show.shoulders[i]!.y + .12);
   expect(show.hands[i]!.z, "in front").toBeLessThan(show.shoulders[i]!.z - .22);
   expect(show.handCurl[i], "open").toBeLessThan(.15);
  }
  // Toward the carrier: the hands go to him, so they sit on his side of the athlete.
  expect((show.hands[0]!.x + show.hands[1]!.x) / 2).toBeLessThan((ready.hands[0]!.x + ready.hands[1]!.x) / 2 - .04);
  expect(forward(show).x, "and the eyes on him").toBeLessThan(-.25);
 });
 it("a cut keeps the run and raises the near hand to the carrier", () => {
  const running = (action: "run" | "cut", weight: number) => solvePose({ id: "player-a", time: 0, speed: 4, distance: 1.3, action, ...(weight > 0 ? { engage: { at: CARRIER, weight } } : {}), lookAt: CARRIER.clone().setY(1.6) });
  const cut = running("cut", 1), run = running("run", 0);
  expect(cut.feet.map(f => f.toArray()), "the stride is the stride").toEqual(run.feet.map(f => f.toArray()));
  expect(cut.hands[0]!.y, "the near hand up").toBeGreaterThan(cut.shoulders[0]!.y - .06);
  expect(cut.hands[0]!.y).toBeGreaterThan(run.hands[0]!.y + .20);
  expect(cut.handCurl[0], "open to him").toBeLessThan(.15);
  expect(cut.hands[1]!.distanceTo(run.hands[1]!), "the other arm keeps its swing").toBeLessThan(.06);
 });
 it("a cut and a show are one body, at any speed", () => {
  // The word is an episode now, not a gait: the engine names a break from the instant the
  // athlete committed to a new point, so it can change under a body standing still and
  // under one at a sprint. The rig draws one share for both and takes the near hand off
  // the pace instead, so nothing switches anywhere on the sweep -- which is exactly why
  // the engine was free to stop reading the speed. Nought is the load-bearing sample: it
  // was unreachable while the word was a threshold, and it is the first tick of a break.
  for (const speed of [0, .8, 1.2, 1.6, 4, 7]) {
   const a = solvePose({ id: "player-a", time: 0, speed, distance: .4, action: "show", engage: { at: CARRIER, weight: 1 }, lookAt: CARRIER.clone().setY(1.6) });
   const b = solvePose({ id: "player-a", time: 0, speed, distance: .4, action: "cut", engage: { at: CARRIER, weight: 1 }, lookAt: CARRIER.clone().setY(1.6) });
   expect(apart(a, b)).toBeLessThan(1e-9);
  }
 });
 it("and a turned marker and a marker are one body, at any speed", () => {
  // The severity is in the word, not the weight: a marker who has been turned is played
  // against the same man with the same engagement, so the broadcast can say he was beaten
  // without the athlete standing up out of his stance to say it.
  for (const speed of [0, 1.2, 4, 7]) {
   const a = solvePose({ id: "player-a", time: 0, speed, distance: .4, action: "mark", engage: { at: CARRIER, weight: 1 }, lookAt: CARRIER.clone().setY(1.6) });
   const b = solvePose({ id: "player-a", time: 0, speed, distance: .4, action: "turned", engage: { at: CARRIER, weight: 1 }, lookAt: CARRIER.clone().setY(1.6) });
   expect(apart(a, b)).toBeLessThan(1e-9);
  }
 });
 it("arrives on the engagement without a step in it", () => {
  for (const [action, at] of [["shield", PRESSER], ["set", KEEP], ["show", CARRIER]] as const) {
   let previous = still(action, at, 0);
   for (let w = 1; w <= 100; w++) {
    const now = still(action, at, w / 100);
    expect(apart(now, previous), `${action} at ${w}%`).toBeLessThan(.03);
    previous = now;
   }
  }
 });
 it("a shield on the move keeps the carry's stride", () => {
  const carry = (weight: number) => solvePose({ id: "player-a", time: 0, speed: 4, distance: 1.3, action: "shield", ball: BALL, ...(weight > 0 ? { engage: { at: PRESSER, weight } } : {}) });
  expect(carry(1).feet.map(f => f.toArray())).toEqual(carry(0).feet.map(f => f.toArray()));
  expect(Math.sign(carry(1).carry!.x), "and still takes the ball away from him").toBe(-Math.sign(PRESSER.x));
 });
});

describe("a stance arrives in sequence and is held alive", () => {
 // The engine fades one weight over the metres of approach; the body does not arrive
 // as one piece, and a stance held is not a stance frozen. Both the defence and the
 // attack read the same three curves off the one weight and the same slow oscillators.
 const MAN = new Vector3(0, 0, -2.2), PRESSER = new Vector3(.35, 0, -.9), KEEP = new Vector3(0, 0, -9), CARRIER = new Vector3(-3, 0, -4);
 const BALL = new Vector3(0, 1.7, 0);
 const at = (action: "mark" | "guard" | "shield" | "set" | "show" | "idle" | "hold", target: Vector3, weight: number, time = 0) =>
  solvePose({ id: "player-a", time, speed: 0, distance: 0, action, ...(weight > 0 ? { engage: { at: target, weight } } : {}),
   ...(action === "shield" || action === "set" || action === "hold" ? { ball: BALL } : {}), lookAt: target.clone().setY(1.6) });
 const frac = (a: number, from: number, to: number) => (a - from) / (to - from);
 it("the hands lead and the hips follow, on the defence and the attack alike", () => {
  for (const [action, target, rest] of [["mark", MAN, "idle"], ["guard", KEEP, "idle"], ["show", CARRIER, "idle"], ["shield", PRESSER, "hold"]] as const) {
   const off = at(rest, target, 0), on = at(action, target, 1), half = at(action, target, .4);
   const handRise = frac(half.hands[0]!.y + half.hands[1]!.y, off.hands[0]!.y + off.hands[1]!.y, on.hands[0]!.y + on.hands[1]!.y);
   const hipSink = frac(half.pelvis.y, off.pelvis.y, on.pelvis.y);
   expect(Math.abs(hipSink), `${action}: the hips have started`).toBeGreaterThan(.02);
   expect(handRise, `${action}: the hands are ahead of the hips`).toBeGreaterThan(hipSink + .15);
  }
 });
 it("the hands overshoot a little on the way in and settle", () => {
  const off = at("idle", MAN, 0), on = at("mark", MAN, 1);
  let peak = 0;
  for (let w = .3; w <= .95; w += .01) {
   const p = at("mark", MAN, w);
   peak = Math.max(peak, frac(p.hands[0]!.y + p.hands[1]!.y, off.hands[0]!.y + off.hands[1]!.y, on.hands[0]!.y + on.hands[1]!.y));
  }
  expect(peak).toBeGreaterThan(1.02);
  expect(peak).toBeLessThan(1.12);
 });
 it("a held stance bobs, rocks and drifts, and a bystander does not", () => {
  const travel = (action: "mark" | "guard" | "set" | "show" | "shield" | "idle", target: Vector3, weight: number) => {
   const frames = Array.from({ length: 121 }, (_, f) => at(action, target, weight, f / 30));
   const range = (pick: (p: typeof frames[number]) => number) => Math.max(...frames.map(pick)) - Math.min(...frames.map(pick));
   return { hip: range(p => p.pelvis.y), side: range(p => p.pelvis.x), hand: range(p => p.hands[1]!.distanceTo(p.pelvis)) };
  };
  const still = travel("idle", MAN, 0);
  for (const [action, target] of [["mark", MAN], ["guard", KEEP], ["shield", PRESSER], ["show", CARRIER]] as const) {
   const t = travel(action, target, 1);
   expect(t.hip, `${action} bobs`).toBeGreaterThan(still.hip + .003);
   expect(t.hip, `${action} does not hop`).toBeLessThan(.03);
   expect(t.side, `${action} rocks`).toBeGreaterThan(still.side + .01);
   expect(t.hand, `${action} hands drift`).toBeGreaterThan(.010);
  }
  const set = travel("set", KEEP, 1), hold = travel("hold", KEEP, 0);
  expect(set.hand, "a set pumps the ball").toBeGreaterThan(hold.hand + .012);
 });
 it("a throw from a set starts from the cocked ball, and hands the base to the throw", () => {
  const set = at("set", KEEP, 1);
  const release = (releaseSet: number | undefined, age: number) => solvePose({ id: "player-a", time: 0, speed: 0, distance: 0, action: "shot", actionTime: age,
   releaseOrigin: BALL.clone(), releaseDirection: new Vector3(0, .3, -1).normalize(), ...(releaseSet !== undefined ? { releaseSet } : {}) });
  const from = release(1, 0), cradle = release(undefined, 0);
  const hand = carrySide("player-a") > 0 ? 1 : 0;
  expect(from.hands[hand]!.distanceTo(set.hands[hand]!), "the throwing hand leaves from where the set had it").toBeLessThan(.05);
  expect(from.hands[hand]!.distanceTo(cradle.hands[hand]!), "which is not the cradle").toBeGreaterThan(.15);
  expect(Math.abs(from.feet[0]!.z - from.feet[1]!.z), "on the set's stagger").toBeCloseTo(Math.abs(set.feet[0]!.z - set.feet[1]!.z), 2);
  expect(release(0, 0)).toEqual(cradle);
  // And the hand-over is a movement, not a switch: no frame of it jumps further than
  // the same throw from the cradle already does, and the feet do not jump at all.
  const jumps = (releaseSet: number | undefined) => {
   let hand = 0, foot = 0, previous = release(releaseSet, 0);
   for (let f = 1; f <= 42; f++) {
    const now = release(releaseSet, f / 120);
    hand = Math.max(hand, ...now.hands.map((h, i) => h.distanceTo(previous.hands[i]!)));
    foot = Math.max(foot, ...now.feet.map((h, i) => h.distanceTo(previous.feet[i]!)));
    previous = now;
   }
   return { hand, foot };
  };
  expect(jumps(1).hand).toBeLessThan(jumps(undefined).hand + .012);
  expect(jumps(1).foot).toBeLessThan(.012);
  expect(Math.max(...release(1, .35).hands.map((h, i) => h.distanceTo(release(undefined, .35).hands[i]!))), "and is gone by the end of the throw").toBeLessThan(.005);
 });
});

describe("the shot by its range, and the roll", () => {
 // One word, `shot`, covers a four-metre jab and a thirteen-metre lob (TDD 8.4), and the
 // trajectory the engine publishes says which. The release-and-recover (3.4) is a roll
 // past a defender, not a throw at half effort.
 const release = (action: "shot" | "pass" | "releaseRecover", age: number, range?: number, pitch = .1) =>
  solvePose({ id: "player-a", time: 0, speed: 0, distance: 0, action, actionTime: age, releaseOrigin: new Vector3(0, 1.7, 0),
   releaseDirection: new Vector3(0, pitch, -1).normalize(), ...(range !== undefined ? { releaseRange: range } : {}) });
 const throwing = (p: ReturnType<typeof solvePose>) => p.hands[carrySide("player-a") > 0 ? 1 : 0]!;
 it("a jab pushes from the chest and a lob finishes tall", () => {
  const jab = release("shot", .20, 4, .05), lob = release("shot", .20, 13, .45), plain = release("shot", .20, undefined, .3);
  expect(throwing(lob).y, "the lob's hand higher").toBeGreaterThan(throwing(jab).y + .15);
  expect(throwing(jab).distanceTo(jab.chest), "the jab stays near the chest").toBeLessThan(throwing(lob).distanceTo(lob.chest) - .10);
  expect(jab.chest.z - jab.pelvis.z, "and whips the trunk less").toBeGreaterThan(lob.chest.z - lob.pelvis.z - .01);
  expect(throwing(plain).y, "no range, the shot it was: between the two").toBeGreaterThan(throwing(jab).y);
  expect(throwing(plain).y).toBeLessThan(throwing(lob).y);
 });
 it("the range arrives without a step in it", () => {
  let previous = release("shot", .20, 3, .2);
  for (let r = 3.2; r <= 15; r += .2) {
   const now = release("shot", .20, r, .2);
   expect(Math.max(...now.hands.map((h, i) => h.distanceTo(previous.hands[i]!))), `at ${r} m`).toBeLessThan(.03);
   previous = now;
  }
 });
 it("a roll goes down and forward off the hand, and the eyes go with it", () => {
  const roll = release("releaseRecover", .18, undefined, -.6), pass = release("pass", .18);
  expect(throwing(roll).y, "the hand below the hip").toBeLessThan(roll.pelvis.y + .05);
  expect(throwing(roll).z, "and ahead").toBeLessThan(-.25);
  expect(roll.chest.z - roll.pelvis.z, "the trunk folds forward over it").toBeLessThan(pass.chest.z - pass.pelvis.z - .02);
  expect(new Vector3(0, 0, -1).applyQuaternion(roll.headQuat).y, "watching it away").toBeLessThan(-.15);
  // And it is a release like any other at both ends: the hand starts on the ball and
  // the athlete is handed back to the ready stance.
  const start = release("releaseRecover", 0, undefined, -.6);
  expect(throwing(start).distanceTo(start.carry!)).toBeLessThan(.16);
  const done = release("releaseRecover", .35, undefined, -.6), idle = solvePose({ id: "player-a", time: 0, speed: 0, distance: 0, action: "idle" });
  expect(Math.max(...done.hands.map((h, i) => h.distanceTo(idle.hands[i]!)))).toBeLessThan(.02);
 });
});

describe("catching", () => {
 // The catch, read off the hands: the posture the engine prices and records on the
 // gather reaches the rig, and the rig draws the catch the engine ruled. Before this
 // every catch was the one procedural reach and the carry it handed over to, and a
 // bobble, a one-handed grab, an over-the-shoulder take, a drop and a snatch all looked
 // like a chest catch. Every term is keyed on a field that is absent when it does not
 // apply, and absent is exactly the pose it was.
 const BALL = new Vector3(0, 1.7, 0);
 const posture = { blind: 0, side: 0, extension: 0, hands: 2 as const, relSpeed: 6 };
 const joints = (p: ReturnType<typeof solvePose>) => [p.head, p.chest, p.pelvis, ...p.hands, ...p.elbows, ...p.feet, ...p.knees];
 const apart = (a: ReturnType<typeof solvePose>, b: ReturnType<typeof solvePose>) => Math.max(...joints(a).map((j, i) => j.distanceTo(joints(b)[i]!)));
 const yawOf = (p: ReturnType<typeof solvePose>) => { const f = new Vector3(0, 0, -1).applyQuaternion(p.chestQuat); return Math.atan2(-f.x, -f.z); };
 it("a catch with nothing recorded, a soft clean one, and a spill long over are exactly the poses they were", () => {
  const contact = new Vector3(.3, 1.6, -.6);
  const reach = solvePose({ ...idle, contest: .8, contact, lookAt: contact });
  // A receiver's own ball takes the eyes; the body is the reach it was.
  const own = solvePose({ ...idle, contest: .8, contact, lookAt: contact, catch: posture });
  expect(Math.max(...[own.pelvis, own.chest, ...own.hands, ...own.elbows, ...own.feet, ...own.knees].map((j, i) => j.distanceTo([reach.pelvis, reach.chest, ...reach.hands, ...reach.elbows, ...reach.feet, ...reach.knees][i]!)))).toBeLessThan(1e-6);
  const hold = solvePose({ ...idle, action: "hold", ball: BALL, gather: 1.2 });
  expect(solvePose({ ...idle, action: "hold", ball: BALL, gather: 1.2, catch: { ...posture, relSpeed: 3, grade: "clean" } })).toEqual(hold);
  expect(solvePose({ ...idle, spill: .6 })).toEqual(solvePose(idle));
 });
 it("an over-the-shoulder ball turns the trunk further onto it than a front ball", () => {
  // A ball a hundred degrees round on the right, reached for at the top of the contest.
  const contact = new Vector3(.75, 1.6, .13);
  const front = solvePose({ ...idle, speed: 4, distance: 2, action: "run", contest: 1, contact, catch: { ...posture, side: .9 } });
  const blind = solvePose({ ...idle, speed: 4, distance: 2, action: "run", contest: 1, contact, catch: { ...posture, side: .9, blind: 1 } });
  // (`yawOf` is negative to the right.)
  expect(yawOf(blind), "chest turned further to the right").toBeLessThan(yawOf(front) - .05);
  // And nothing switches: half blind is between the two.
  const half = solvePose({ ...idle, speed: 4, distance: 2, action: "run", contest: 1, contact, catch: { ...posture, side: .9, blind: .5 } });
  expect(yawOf(half)).toBeLessThan(yawOf(front));
  expect(yawOf(half)).toBeGreaterThan(yawOf(blind));
 });
 it("a one-handed ball keeps the far arm out of it until the near hand has it", () => {
  const contact = new Vector3(.72, 1.65, -.25);
  const two = solvePose({ ...idle, contest: 1, contact, catch: { ...posture, side: .9, extension: .95, hands: 2 } });
  const one = solvePose({ ...idle, contest: 1, contact, catch: { ...posture, side: .9, extension: .95, hands: 1 } });
  // The near (right) hand is at the ball either way; the far (left) hand, which could
  // not reach a ball that wide anyway, stops pointing at it and stays out on its own side.
  expect(one.hands[1]!.distanceTo(contact)).toBeLessThan(two.hands[1]!.distanceTo(contact) + .03);
  expect(one.hands[0]!.x, "far hand not pulled across").toBeLessThan(two.hands[0]!.x - .08);
  // Over the gather the far hand comes to the ball: by the end of it the two agree.
  const twoLate = solvePose({ ...idle, action: "hold", ball: BALL, gather: 1, catch: { ...posture, side: .9, extension: .95, hands: 2 } });
  const oneLate = solvePose({ ...idle, action: "hold", ball: BALL, gather: 1, catch: { ...posture, side: .9, extension: .95, hands: 1 } });
  expect(apart(oneLate, twoLate)).toBeLessThan(.02);
 });
 it("a hard ball is secured after the gather: drawn in to the chest, the trunk giving, and let go by a gather and a half", () => {
  const soft = (g: number) => solvePose({ ...idle, action: "hold", ball: BALL, gather: g, catch: { ...posture, relSpeed: 4 } });
  const hard = (g: number) => solvePose({ ...idle, action: "hold", ball: BALL, gather: g, catch: { ...posture, relSpeed: 15 } });
  const peak = 1.07;
  expect(hard(peak).carry!.distanceTo(hard(peak).chest), "ball nearer the chest").toBeLessThan(soft(peak).carry!.distanceTo(soft(peak).chest) - .04);
  const pitch = (p: ReturnType<typeof solvePose>) => new Vector3(0, 0, -1).applyQuaternion(p.chestQuat).y;
  expect(pitch(hard(peak)), "trunk folded forward").toBeLessThan(pitch(soft(peak)) - .02);
  expect(apart(hard(1.7), soft(1.7)), "gone").toBeLessThan(1e-6);
  expect(apart(hard(.2), soft(.2)), "not yet").toBeLessThan(.03);
 });
 it("a bobbled ball is chased from beneath with the hands open, and the head goes up with it", () => {
  const clean = solvePose({ ...idle, action: "hold", ball: BALL, gather: .5, catch: { ...posture, grade: "clean" } });
  const bobble = solvePose({ ...idle, action: "hold", ball: BALL, gather: .5, catch: { ...posture, grade: "bobble" } });
  for (const i of [0, 1]) {
   expect(bobble.hands[i]!.y, "hand under the ball").toBeLessThan(clean.hands[i]!.y - .06);
   expect(bobble.handCurl[i]!, "open").toBeLessThan(clean.handCurl[i]! - .2);
  }
  const up = (p: ReturnType<typeof solvePose>) => new Vector3(0, 0, -1).applyQuaternion(p.headQuat).y;
  expect(up(bobble)).toBeGreaterThan(up(clean));
  // And back in by the end of the gather.
  expect(apart(solvePose({ ...idle, action: "hold", ball: BALL, gather: 1, catch: { ...posture, grade: "bobble" } }),
   solvePose({ ...idle, action: "hold", ball: BALL, gather: 1, catch: { ...posture, grade: "clean" } }))).toBeLessThan(.04);
 });
 it("a spilled ball is grabbed after and then let go", () => {
  const contact = new Vector3(.2, 1.1, -.7);
  const ready = solvePose({ ...idle, contact, lookAt: contact });
  const grab = solvePose({ ...idle, contact, lookAt: contact, spill: .12 });
  const pitch = (p: ReturnType<typeof solvePose>) => new Vector3(0, 0, -1).applyQuaternion(p.chestQuat).y;
  expect(pitch(grab), "trunk over it").toBeLessThan(pitch(ready) - .03);
  expect(grab.hands[0]!.distanceTo(contact), "hands after the ball").toBeLessThan(ready.hands[0]!.distanceTo(contact) - .10);
  expect(apart(solvePose({ ...idle, contact, lookAt: contact, spill: .45 }), ready)).toBeLessThan(1e-6);
  // Smooth through it.
  let previous = ready, worst = 0;
  for (let t = 0; t <= .45; t += 1 / 120) {
   const pose = solvePose({ ...idle, contact, lookAt: contact, spill: t });
   worst = Math.max(worst, apart(pose, previous)); previous = pose;
  }
  expect(worst).toBeLessThan(.06);
 });
 it("a snatch sits lower into the ball than a receiver's take, with the fingers spread", () => {
  const contact = new Vector3(.35, 1.7, -.5);
  const take = solvePose({ ...idle, contest: 1, contact, catch: { ...posture, side: .4 } });
  const snatch = solvePose({ ...idle, contest: 1, contact, catch: { ...posture, side: .4, snatch: true } });
  expect(snatch.pelvis.y).toBeLessThan(take.pelvis.y - .02);
  expect(snatch.handCurl[1]!).toBeLessThan(take.handCurl[1]!);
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
