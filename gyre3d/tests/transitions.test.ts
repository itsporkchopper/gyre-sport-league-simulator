import { describe, expect, it } from "vitest";
import { Quaternion, Vector3 } from "three";
import { MotionTrack, type PlayerMotion } from "../src/rig/motion";
import { solvePose, type PoseInput } from "../src/rig/pose";
import { localStances } from "../src/rig/stance";
import { RIG } from "../src/rig/dimensions";
import { sampleScenario } from "../src/playerlab/scenarios";

const id = "player-a";
const player = (action: PoseInput["action"], at = { x: .5, y: 1.2 }, weight = 1) => ({
 id, action, pos: { x: 0, y: 0 }, vel: { x: 0, y: 0 }, facing: 0, visible: true,
 ...(!["idle", "hold"].includes(action) ? { engage: { at, weight } } : {}),
});
const posed = (p: ReturnType<typeof player>, motion: PlayerMotion, held = false) => solvePose({
 id, time: 0, speed: 0, distance: 0, action: p.action,
 engage: p.engage ? { at: new Vector3(p.engage.at.x, 0, -p.engage.at.y), weight: p.engage.weight } : undefined,
 stances: motion.stances ? localStances(motion.stances, new Vector3(), new Quaternion()) : undefined,
 ...(held ? { ball: new Vector3(0, 1.7, 0) } : {}),
});

describe("tactical movement transitions", () => {
 it.each([.2, .5, .8])("releases from the visible carry at %s engagement", weight => {
  for (const action of ["shield", "set"] as const) for (const speed of [0, 4]) {
   const stances = [{ action, weight, at: new Vector3(.5, 0, -1.2) }];
   const common = { id, time: 0, speed, distance: 0, stances, lookAt: new Vector3(0, 1.5, -5) };
   const held = solvePose({ ...common, action, ball: new Vector3(0, 1.7, 0) });
   const released = solvePose({ ...common, action: "shot", actionTime: 0,
    releaseStances: stances, releaseSet: 1, releaseOrigin: new Vector3(0, 1.7, 0),
   });
   expect(held.carry!.distanceTo(released.carry!), `${action} ball at ${speed} m/s`).toBeLessThan(.005);
   held.hands.forEach((h, i) => expect(h.distanceTo(released.hands[i]!), `${action} hand ${i} at ${speed} m/s`).toBeLessThan(.02));
  }
 });
 it.each([
  ["mark", "press", false], ["guard", "idle", false], ["show", "idle", false],
  ["shield", "set", true], ["set", "hold", true], ["idle", "guard", false],
 ] as const)("carries the body continuously from %s into %s", (from, to, held) => {
  const track = new MotionTrack(), start = player(from);
  let previous = posed(start, track.capture([start], 0, 1)[id]!, held);
  let maxHand = 0, maxHead = 0;
  for (let f = 1; f <= 144; f++) {
   const p = player(to), pose = posed(p, track.capture([p], f / 120, 1)[id]!, held);
   maxHand = Math.max(maxHand, ...pose.hands.map((h, i) => h.distanceTo(previous.hands[i]!)));
   maxHead = Math.max(maxHead, pose.head.distanceTo(previous.head));
   previous = pose;
  }
  expect(maxHand, "hand travel per 120 Hz frame").toBeLessThan(7 / 120);
  expect(maxHead, "head travel per 120 Hz frame").toBeLessThan(2.5 / 120);
  const settled = solvePose({ id, time: 0, speed: 0, distance: 0, action: to,
   engage: player(to).engage ? { at: new Vector3(.5, 0, -1.2), weight: 1 } : undefined,
   ...(held ? { ball: new Vector3(0, 1.7, 0) } : {}),
  });
  expect(Math.max(...previous.hands.map((h, i) => h.distanceTo(settled.hands[i]!))), "settles into the requested action").toBeLessThan(.005);
 });

 it("fades engagement removal even when the action name stays the same", () => {
  const track = new MotionTrack(), p = player("guard");
  const start = track.capture([p], 0, 1);
  const empty = { ...p, engage: undefined };
  const boundary = track.capture([empty], .05, 1);
  expect(posed(empty, boundary[id]!)).toEqual(posed(p, start[id]!));
  const fading = track.capture([empty], .10, 1)[id]!.stances!;
  expect(fading[0]!.weight).toBeGreaterThan(0);
  expect(fading[0]!.weight).toBeLessThan(1);
 });

 it("keeps the old target during a handover and does not anticipate future decisions", () => {
  const track = new MotionTrack(), shield = player("shield", { x: .5, y: 1 });
  const a = track.capture([shield], 0, 1);
  const set = player("set", { x: -1, y: 9 });
  const b = track.capture([set], .05, 1);
  expect(track.interpolate(a, b, .9)[id]!.stances!.map(s => s.action)).toEqual(["shield"]);
  const c = track.capture([set], .1, 1);
  expect(c[id]!.stances!.map(s => s.action)).toEqual(["shield", "set"]);
  expect(c[id]!.stances!.find(s => s.action === "shield")!.at).toEqual(a[id]!.stances![0]!.at);
  expect(c[id]!.stances!.find(s => s.action === "set")!.at).toEqual([-1, 0, -9]);
  const saved = structuredClone(c);
  const replay = track.interpolate(b, c, .4);
  set.engage!.at.x = 200;
  track.capture([player("guard")], .15, 1);
  track.interpolate(b, c, .9);
  track.interpolate(a, b, .1);
  expect(track.interpolate(b, c, .4)).toEqual(replay);
  expect(c).toEqual(saved);
 });

 it("gives the same response at different capture rates", () => {
  const capture = (hz: number) => {
   const track = new MotionTrack();
   for (let i = 0; i <= hz; i++) track.capture([player(i < hz / 2 ? "mark" : "press")], i / hz, 1);
   return track.capture([player("press")], 1, 1)[id]!;
  };
  const a = posed(player("press"), capture(20)), b = posed(player("press"), capture(60));
  a.hands.forEach((h, i) => expect(h.distanceTo(b.hands[i]!)).toBeLessThan(1e-8));
 });

 it("records the release posture once and retains it through turns and replay", () => {
  const track = new MotionTrack();
  track.capture([player("hold")], 0, 1);
  track.capture([player("set")], .05, 1);
  const before = track.capture([player("set")], .15, 1);
  const release = track.capture([player("shot")], .2, 1);
  const seed = structuredClone(release[id]!.releaseStances!);
  expect(seed[0]!.weight).toBeGreaterThan(0);
  expect(seed[0]!.weight).toBeLessThan(1);
  expect(track.interpolate(before, release, .9)[id]!.releaseStances).toBeUndefined();
  const turning = track.capture([{ ...player("shot"), facing: 90 }], .35, 1);
  expect(turning[id]!.releaseStances).toEqual(seed);
  track.interpolate(release, turning, .9);
  expect(track.interpolate(release, turning, .1)[id]!.releaseStances).toEqual(seed);
  expect(track.capture([player("idle")], .6, 1)[id]!.releaseStances).toBeUndefined();
 });

 it.each(["shield", "set"] as const)("finishes a throw begun during %s without a pose jump", action => {
  const track = new MotionTrack();
  let previous: ReturnType<typeof solvePose> | undefined;
  for (let f = 0; f <= 120; f++) {
   const time = f / 120, throwing = f >= 24 && f < 66;
   const p = player(f < 6 ? "hold" : f < 24 ? action : throwing ? "shot" : "idle");
   const m = track.capture([p], time, 1)[id]!;
   const pose = solvePose({ id, time, speed: 0, distance: 0, action: p.action,
    stances: localStances(m.stances!, new Vector3(), new Quaternion()),
    releaseStances: m.releaseStances?.map(s => ({ ...s, at: new Vector3(...s.at) })),
    ...(f < 24 ? { ball: new Vector3(0, 1.7, 0) } : {}),
    actionTime: time - .2, releaseSet: 1, releaseOrigin: new Vector3(0, 1.7, 0),
   });
   if (previous) {
    pose.hands.forEach((h, i) => expect(h.distanceTo(previous!.hands[i]!) * 120, `${action} hand at ${time}`).toBeLessThan(20));
    expect(pose.headQuat.angleTo(previous.headQuat) * 120 * 180 / Math.PI, `${action} head at ${time}`).toBeLessThan(650);
   }
   previous = pose;
  }
 });

 it.each(["turn", "teleport", "visibility", "rewind"])("starts cleanly after a %s discontinuity", kind => {
  const track = new MotionTrack();
  track.capture([player("shield")], 1, 1);
  if (kind === "visibility") track.capture([{ ...player("shield"), visible: false }], 1.05, 1);
  const next = { ...player("guard"), ...(kind === "teleport" ? { pos: { x: 20, y: 0 } } : {}) };
  const frame = track.capture([next], kind === "rewind" ? .5 : 1.1, kind === "turn" ? 2 : 1)[id]!;
  expect(frame.stances!.map(s => [s.action, s.weight])).toEqual([["guard", 1]]);
 });

 it.each(["defensiveFlow", "shieldSetFlow"])("keeps anatomy and continuity when %s is interrupted", clip => {
  for (const speed of [0, 4]) {
   let previous: ReturnType<typeof solvePose> | undefined;
   for (let f = 60; f <= 960; f++) {
    const pose = solvePose(sampleScenario(clip, f / 120, speed, id).input);
    for (let i = 0; i < 2; i++) {
     expect(pose.shoulders[i]!.distanceTo(pose.elbows[i]!)).toBeCloseTo(RIG.upperArm, 5);
     expect(pose.elbows[i]!.distanceTo(pose.hands[i]!)).toBeCloseTo(RIG.forearm, 5);
     expect(pose.hips[i]!.distanceTo(pose.knees[i]!)).toBeCloseTo(RIG.thigh, 5);
     expect(pose.knees[i]!.distanceTo(pose.ankles[i]!)).toBeCloseTo(RIG.shin, 5);
    }
    if (previous && speed === 0) {
     pose.hands.forEach((h, i) => expect(h.distanceTo(previous!.hands[i]!) * 120, `${clip} hand at ${f / 120}`).toBeLessThan(7));
     expect(pose.head.distanceTo(previous.head) * 120, `${clip} head at ${f / 120}`).toBeLessThan(2.5);
    }
    previous = pose;
   }
  }
 });
});
