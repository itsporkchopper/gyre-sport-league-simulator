import { describe, expect, it } from "vitest";
import { ReplayBuffer } from "../src/playback";
import { ball, flight, player, snapshot } from "./soft-fixtures";
import { trajectorySegment } from "../../src/engine/positional/ballMotion";
import { Quaternion, Vector3 } from "three";
import { localActions } from "../src/rig/actions";
import { solvePose } from "../src/rig/pose";
import { RIG } from "../src/rig/dimensions";

const thrower = player("thrower", { action: "pass", engage: null });
const lane = [trajectorySegment({ x: 0, y: 0 }, { x: 2, y: 0 }, 10, 10.1, 1.7, 1.5, 0)];
const thrown = flight({ trajectory: lane });
const frame = (time: number, flying: boolean) => snapshot({
 t: time, elapsedSec: time,
 players: [{ ...thrower, action: flying ? "pass" : "show", engage: flying ? null : { at: { x: 2, y: 0 }, weight: 1 } }],
 ball: flying ? ball({ kind: "flight", flight: thrown, pos: { x: 1, y: 0 }, height: 1.6, visible: true })
  : ball({ kind: "held", carrier: "receiver", pos: { x: 2, y: 0 }, height: 1.5, visible: true }),
});

describe("recorded action blending", () => {
 it("finishes a short pass over the next stance after another athlete catches it", () => {
  const replay = new ReplayBuffer();
  replay.append([frame(10, true), frame(10.05, true), frame(10.1, false), frame(10.2, false), frame(10.4, false)]);
  const blended = replay.sample(10.2)!.motion!.thrower!;
  expect(blended.actions?.release?.action).toBe("pass");
  expect(blended.actions?.release?.startedAt).toBe(10);
  expect(blended.stances!.find(s => s.action === "show")!.weight).toBeGreaterThan(0);
  expect(replay.sample(10.36)!.motion!.thrower!.actions?.release).toBeUndefined();
 });

 it("does not anticipate a release and gives identical layers after scrubbing", () => {
  const replay = new ReplayBuffer();
  replay.append([frame(9.95, false), frame(10, true), frame(10.1, false), frame(10.3, false)]);
  expect(replay.sample(9.999)!.motion!.thrower!.actions?.release).toBeUndefined();
  const saved = structuredClone(replay.sample(10.15)!.motion!.thrower!.actions);
  expect(saved?.release).toBeDefined();
  replay.sample(10.29); replay.sample(9.97);
  expect(replay.sample(10.15)!.motion!.thrower!.actions).toEqual(saved);
 });

 it("converts a stopped-clock release to presentation time and clears it on a new turn", () => {
  const replay = new ReplayBuffer();
  const release = frame(10, true);
  release.elapsedSec = 100;
  replay.append([release, { ...frame(10.1, false), elapsedSec: 100.1 }]);
  expect(replay.sample(100.1)!.motion!.thrower!.actions?.release?.startedAt).toBe(100);
  replay.append([{ ...frame(10.15, false), elapsedSec: 100.15, turn: 2 }]);
  expect(replay.sample(100.15)!.motion!.thrower!.actions?.release).toBeUndefined();
 });

 it("keeps a block and strip alive when their current action changes", () => {
  const replay = new ReplayBuffer();
  const first = frame(10, true);
  first.players = [player("blocker", { action: "block", engage: null }),
   player("thief", { action: "strip", engage: { at: { x: 1, y: 0 }, weight: 1 } })];
  first.ball.flight = { ...thrown, touch: { by: "blocker", atT: 10, resolved: true } };
  const next = snapshot({ t: 10.1, elapsedSec: 10.1, players: first.players.map(p => ({ ...p, action: "run", engage: null })) });
  replay.append([first, next, { ...next, t: 10.4, elapsedSec: 10.4 }]);
  const at = replay.sample(10.15)!;
  expect(at.motion!.blocker!.actions?.block?.startedAt).toBe(10);
  expect(at.motion!.thief!.actions?.strip?.startedAt).toBe(10);
  expect(replay.sample(10.3)!.motion!.blocker!.actions?.block).toBeUndefined();
  expect(replay.sample(10.36)!.motion!.thief!.actions?.strip).toBeUndefined();
 });

 it("poses a retained throw over the current movement and stance", () => {
  const replay = new ReplayBuffer();
  replay.append([frame(10, true), frame(10.1, false), frame(10.2, false)]);
  const motion = replay.sample(10.15)!.motion!.thrower!;
  const actions = localActions(motion.actions!, 10.15, new Vector3(), new Quaternion());
  const common = { id: "thrower", time: 10.15, speed: 4, distance: .6, cycle: .2,
   stances: [{ action: "show" as const, weight: .2, at: new Vector3(2, 0, 0) }] };
  const blended = solvePose({ ...common, action: "show", actions });
  const expected = solvePose({ ...common, action: "pass", actionTime: .15,
   releaseOrigin: new Vector3(0, 1.7, 0), releaseDirection: new Vector3(2, -.2, 0).normalize(), releaseRange: 2 });
  blended.hands.forEach((h, i) => expect(h.distanceTo(expected.hands[i]!)).toBeLessThan(1e-8));
 });

 it("combines contact actions with running without changing limb lengths", () => {
  const common = { id: "blend", time: .12, speed: 4, distance: .4, cycle: .2, action: "run" as const };
  const actions = { block: { age: .12, at: new Vector3(.4, 1.8, -.5) }, strip: { age: .12, at: new Vector3(1, 0, -1) } };
  const pose = solvePose({ ...common, actions });
  const running = solvePose(common);
  expect(pose.hands[1]!.distanceTo(running.hands[1]!)).toBeGreaterThan(.1);
  for (let i = 0; i < 2; i++) {
   expect(pose.shoulders[i]!.distanceTo(pose.elbows[i]!)).toBeCloseTo(RIG.upperArm, 5);
   expect(pose.elbows[i]!.distanceTo(pose.hands[i]!)).toBeCloseTo(RIG.forearm, 5);
   expect(pose.hips[i]!.distanceTo(pose.knees[i]!)).toBeCloseTo(RIG.thigh, 5);
   expect(pose.knees[i]!.distanceTo(pose.ankles[i]!)).toBeCloseTo(RIG.shin, 5);
  }
 });

 it("gives a new possession priority over an old throw", () => {
  const common = { id: "thrower", time: .12, speed: 4, distance: .4, action: "hold" as const, ball: new Vector3(0, 1.7, 0) };
  expect(solvePose({ ...common, actions: { release: { action: "shot", age: .12 } } })).toEqual(solvePose(common));
 });

 it("captures the current stance for a new release even when the action name repeats", () => {
  const replay = new ReplayBuffer();
  const set = frame(9.95, false);
  set.players[0] = { ...thrower, action: "set", engage: { at: { x: 0, y: 5 }, weight: 1 } };
  const second = frame(10.1, true);
  second.ball.flight = flight({ trajectory: [trajectorySegment({ x: 0, y: 0 }, { x: 1, y: 2 }, 10.1, 10.3, 1.7, 1.5, 0)] });
  replay.append([set, frame(10, true), second]);
  const motion = replay.sample(10.1)!.motion!.thrower!;
  expect(motion.actions!.release!.stances![0]!.weight).toBeCloseTo(motion.stances![0]!.weight, 8);
  expect(motion.actions!.release!.startedAt).toBeCloseTo(10.1, 8);
 });

 it("keeps the block on its recorded contact when the live ball moves or disappears", () => {
  const common = { id: "blocker", time: .12, speed: 0, distance: 0, action: "block" as const,
   actions: { block: { age: .12, at: new Vector3(.4, 1.8, -.5) } } };
  const before = solvePose({ ...common, contact: new Vector3(1.4, 1.8, -.5) });
  const after = solvePose({ ...common, action: "run" });
  before.hands.forEach((h, i) => expect(h.distanceTo(after.hands[i]!)).toBeLessThan(1e-8));
 });
});
