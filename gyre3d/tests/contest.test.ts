import { describe, expect, it } from "vitest";
import { trajectorySegment } from "../../src/engine/positional/ballMotion";
import { contestOf } from "../src/rig/contest";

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
	it("reaches less for a ball at the edge of the reach than for one at the hands", () => {
		const middle = contestOf(lane(), 10.25, { x: 0, y: 0 })!.reach;
		const edge = contestOf(lane(), 10.25, { x: 0, y: .95 })!.reach;
		expect(edge).toBeLessThan(middle * .75);
		expect(edge).toBeGreaterThan(0);
	});
});
