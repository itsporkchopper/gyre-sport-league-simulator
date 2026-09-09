import { describe, expect, it } from "vitest";
import { Vector3 } from "three";
import { sampleGather, trajectorySegment } from "../../src/engine/positional/ballMotion";
import { BALL_GATHER_SECONDS } from "../../src/engine/positional/constants";
import { solvePose } from "../src/rig/pose";
import { catchRead, contestOf } from "../src/rig/contest";

/** A pass along +x at head height, arriving over five metres in half a second. */
const lane = (startHeight = 1.6, endHeight = 1.6) =>
	[trajectorySegment({ x: -2.5, y: 0 }, { x: 2.5, y: 0 }, 10, 10.5, startHeight, endHeight, 0)];

describe("a ball in the air, and the athlete about to be within reach of it", () => {
	it("ignores a ball that never comes near", () => {
		// Four metres off the lane is not a contest, it is a spectator.
		expect(contestOf(lane(), 10.2, { x: 0, y: 4 })).toBeNull();
		expect(contestOf(undefined, 10.2, { x: 0, y: 0 })).toBeNull();
		expect(contestOf([], 10.2, { x: 0, y: 0 })).toBeNull();
	});
	it("ignores a ball too low or too high for a standing hand", () => {
		// The reach solver owns a ball at the floor and nothing owns one over the roof.
		expect(contestOf(lane(.05, .05), 10.2, { x: 0, y: 0 })).toBeNull();
		expect(contestOf(lane(3.2, 3.2), 10.2, { x: 0, y: 0 })).toBeNull();
	});
	it("reaches hardest for a ball arriving at the athlete", () => {
		// The lane passes exactly through them at 10.25 s.
		const at = contestOf(lane(), 10.25, { x: 0, y: 0 });
		expect(at).not.toBeNull();
		expect(at!.reach).toBeGreaterThan(.95);
		expect(at!.height).toBeCloseTo(1.6, 2);
		expect(Math.hypot(at!.at.x, at!.at.y)).toBeLessThan(.06);
	});
	it("has the hands on the way up before the ball and on the way down after", () => {
		const before = contestOf(lane(), 10.13, { x: 0, y: 0 });
		const after = contestOf(lane(), 10.37, { x: 0, y: 0 });
		expect(before!.reach).toBeGreaterThan(.05);
		expect(before!.reach).toBeLessThan(.85);
		expect(after!.reach).toBeGreaterThan(.05);
		expect(after!.reach).toBeLessThan(.85);
		// And nothing at all a second either side of it: an athlete does not hold their
		// hands up for a ball that is still half a lane away, or one long gone.
		expect(contestOf(lane(), 9.6, { x: 0, y: 0 })).toBeNull();
		expect(contestOf(lane(), 11.2, { x: 0, y: 0 })).toBeNull();
	});
	it("arrives and leaves without a step in it", () => {
		// The whole point is a reaction rather than a pose switch, so the curve has to be
		// smooth in time as well as bounded: this is what the rig's own contest curve
		// could not be, because the engine rules a touch at an instant.
		let previous = 0, worst = 0;
		for (let t = 9.5; t < 11.4; t += 1 / 120) {
			const now = contestOf(lane(), t, { x: 0, y: 0 })?.reach ?? 0;
			worst = Math.max(worst, Math.abs(now - previous));
			previous = now;
		}
		expect(worst, "step in the reach between two frames").toBeLessThan(.06);
	});
	it("hands a reach over to the catch instead of dropping it", () => {
		// A gather begins from the pose the athlete was already in, and for an athlete who
		// was reaching that is a hand on the ball. Keyed separately, the reach let go on the
		// frame the engine ruled the catch and the carry started from the free pose: eight
		// hundred millimetres of hand and elbow on that one frame. `contest` fades on the
		// mirror of the curve that brings the carry in, so the two sum to one across it.
		const caught = { x: .38, y: -.26 }, height = 1.55;
		const lane = [trajectorySegment({ x: 2.4, y: -.9 }, caught, -.4, 0, 1.75, height, 0)];
		const ease = (x: number) => x * x * (3 - 2 * x);
		const joints = (p: ReturnType<typeof solvePose>) => [p.head, p.chest, p.pelvis, ...p.hands, ...p.elbows];
		let previous: ReturnType<typeof solvePose> | undefined, worst = 0, at = 0;
		for (let f = -48; f <= 60; f++) {
			const t = f / 120;
			let pose: ReturnType<typeof solvePose>;
			if (t < 0) {
				const found = contestOf(lane, t, { x: 0, y: 0 });
				pose = solvePose({ id: "p07", time: 1 + t, speed: 0, distance: 0, cycle: .2, action: "idle",
					contest: found?.reach, contact: found ? new Vector3(found.at.x, found.height, -found.at.y) : undefined });
			} else {
				const progress = Math.min(1, t / BALL_GATHER_SECONDS);
				const sampled = sampleGather({ from: caught, height, startedT: 0, durationSec: BALL_GATHER_SECONDS },
					{ pos: { x: 0, y: 0 }, vel: { x: 0, y: 0 } }, t);
				const ball = new Vector3(sampled.pos!.x, sampled.height, -sampled.pos!.y);
				pose = solvePose({ id: "p07", time: 1 + t, speed: 0, distance: 0, cycle: .2, action: "hold",
					ball, gather: progress, contact: ball,
					contest: ease(Math.max(0, 1 - progress / .46)) || undefined });
			}
			if (previous) for (const [i, j] of joints(pose).entries()) {
				const moved = j.distanceTo(joints(previous)[i]!);
				if (moved > worst) { worst = moved; at = t; }
			}
			previous = pose;
		}
		expect(worst, `worst joint move at ${at.toFixed(3)} s`).toBeLessThan(.30);
	});
	it("reaches less for a ball at the edge of the reach than for one at the hands", () => {
		const middle = contestOf(lane(), 10.25, { x: 0, y: 0 })!.reach;
		const edge = contestOf(lane(), 10.25, { x: 0, y: .95 })!.reach;
		expect(edge).toBeLessThan(middle * .75);
		expect(edge).toBeGreaterThan(0);
	});
});

describe("the catch the reach is reading", () => {
	it("a snatch goes up later and faster than a take, and arrives at the same ball", () => {
		// A fifth of a second out the receiver's hands are already on their way; the
		// interceptor's are not. A tenth out the snatch is further up than the take.
		expect(contestOf(lane(), 10.05, { x: 0, y: 0 })!.reach).toBeGreaterThan(0);
		expect(contestOf(lane(), 10.05, { x: 0, y: 0 }, { snatch: true })).toBeNull();
		// Steeper: over the last tenth before the ball the snatch covers more of its rise.
		const rise = (snatch: boolean) => contestOf(lane(), 10.20, { x: 0, y: 0 }, { snatch })!.reach - contestOf(lane(), 10.15, { x: 0, y: 0 }, { snatch })!.reach;
		expect(rise(true)).toBeGreaterThan(rise(false) + .1);
		expect(contestOf(lane(), 10.15, { x: 0, y: 0 }, { snatch: true })!.at).toEqual(contestOf(lane(), 10.15, { x: 0, y: 0 })!.at);
		expect(contestOf(lane(), 10.25, { x: 0, y: 0 }, { snatch: true })!.reach).toBeCloseTo(contestOf(lane(), 10.25, { x: 0, y: 0 })!.reach, 6);
	});
	it("reads the posture the engine prices: a standing athlete faces the ball, a runner is blind to one from behind", () => {
		const at = contestOf(lane(), 10.25, { x: 0, y: 0 })!;
		expect(at.velocity.x).toBeGreaterThan(0);
		expect(catchRead(at, { pos: { x: 0, y: 0 }, vel: { x: 0, y: 0 } }).blind).toBe(0);
		// Running +x with the ball travelling +x: over the shoulder.
		expect(catchRead(at, { pos: { x: 0, y: 0 }, vel: { x: 5, y: 0 } }).blind).toBe(1);
		expect(catchRead(at, { pos: { x: 0, y: 0 }, vel: { x: -5, y: 0 } }).blind).toBe(0);
		// A ball at the body is two hands; one a reach out to the side is one.
		expect(catchRead(at, { pos: { x: 0, y: 0 }, vel: { x: 0, y: 0 } }).hands).toBe(2);
		const wide = contestOf(lane(), 10.25, { x: 0, y: .7 })!;
		const read = catchRead(wide, { pos: { x: 0, y: .7 }, vel: { x: 0, y: 0 } });
		expect(read.hands).toBe(1);
		expect(read.extension).toBeGreaterThan(.8);
		expect(Math.abs(read.side)).toBeGreaterThan(.8);
	});
});
