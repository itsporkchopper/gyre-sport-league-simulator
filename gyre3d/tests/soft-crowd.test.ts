import { describe, expect, it } from "vitest";
import { trajectorySegment } from "../../src/engine/positional/ballMotion";
import { crowdOf, emptyCrowd } from "../src/soft/crowd";
import { ball, flight, player } from "./soft-fixtures";

const me = player("me");
const at = (x: number, y: number) => player("other", { pos: { x, y } });
const crowd = (others: ReturnType<typeof player>[], b = ball(), self = me, time = 10) => crowdOf(self, others, b, time, emptyCrowd());

describe("what a body yields to", () => {
	it("crowds the side a neighbour is on, and only that side", () => {
		// Facing 0 is +y; a neighbour at +x is on the right.
		const near = crowd([at(.7, 0)]);
		expect(near.right).toBeGreaterThan(.5); expect(near.left).toBeLessThan(.05);
		const far = crowd([at(3, 0)]);
		expect(far.right).toBe(0); expect(far.left).toBe(0); expect(far.yield.length()).toBe(0);
		const mirror = crowd([at(-.7, 0)]);
		expect(mirror.left).toBeCloseTo(near.right, 9);
	});
	it("leans away from a neighbour, harder when they are closing", () => {
		const still = crowd([at(.7, 0)]);
		expect(still.yield.x).toBeLessThan(-.01);
		const closing = crowd([player("other", { pos: { x: .7, y: 0 }, vel: { x: -3, y: 0 } })]);
		expect(closing.yield.x).toBeLessThan(still.yield.x);
		expect(closing.yield.length()).toBeLessThanOrEqual(.12 + 1e-9);
	});
	it("crowds the arm against the coping", () => {
		const wall = crowd([], ball(), player("me", { pos: { x: 17.8, y: 0 } }));
		expect(wall.right).toBeGreaterThan(.5); expect(wall.left).toBe(0);
		const clear = crowd([], ball(), player("me", { pos: { x: 16.5, y: 0 } }));
		expect(clear.right).toBe(0);
	});
	it("gets the trunk off the line of a ball the engine sends through it", () => {
		// A lane along +x at chest height, a whisker in front of the athlete's axis, past at 10.25.
		const lane = [trajectorySegment({ x: -2.5, y: .05 }, { x: 2.5, y: .05 }, 10, 10.5, 1.2, 1.2, 0)];
		const coming = ball({ kind: "flight", pos: { x: -1, y: .05 }, height: 1.2, visible: true, flight: flight({ trajectory: lane, hands: { me: 10.05 } }) });
		const dodge = crowd([], coming, me, 10.15);
		expect(dodge.yield.z).toBeGreaterThan(.04);          // back, away from a ball passing in front
		expect(Math.abs(dodge.yield.x)).toBeLessThan(.01);   // and not along the lane
		// Not before the athlete has read the ball, not for the athlete playing it, not once it is gone.
		expect(crowd([], coming, me, 10.02).yield.length()).toBe(0);
		expect(crowd([], ball({ ...coming, carrier: "me" }), me, 10.15).yield.length()).toBe(0);
		expect(crowd([], ball({ ...coming, flight: flight({ trajectory: lane, by: "me", hands: { me: 10.05 } }) }), me, 10.15).yield.length()).toBe(0);
		expect(crowd([], ball({ ...coming, flight: flight({ trajectory: lane, hands: {} }) }), me, 10.15).yield.length()).toBe(0);
		expect(crowd([], coming, me, 10.25 + .35).yield.length()).toBe(0);
		// A lane a metre wide of the trunk is not a ball to get out of the way of.
		const wide = [trajectorySegment({ x: -2.5, y: 1 }, { x: 2.5, y: 1 }, 10, 10.5, 1.2, 1.2, 0)];
		expect(crowd([], ball({ ...coming, flight: flight({ trajectory: wide, hands: { me: 10.05 } }) }), me, 10.15).yield.length()).toBe(0);
	});
	it("arrives and recovers without a step in it", () => {
		const lane = [trajectorySegment({ x: -2.5, y: .05 }, { x: 2.5, y: .05 }, 10, 10.5, 1.2, 1.2, 0)];
		const coming = ball({ kind: "flight", pos: { x: -1, y: .05 }, height: 1.2, visible: true, flight: flight({ trajectory: lane, hands: { me: 10 } }) });
		let previous = 0, worst = 0;
		for (let t = 9.8; t < 10.9; t += 1 / 120) {
			const now = crowd([], coming, me, t).yield.length();
			worst = Math.max(worst, Math.abs(now - previous)); previous = now;
		}
		expect(worst).toBeLessThan(.02);
	});
	it("ignores the invisible, the benched and the athlete themself", () => {
		const bench = crowd([at(.7, 0), player("me"), player("ghost", { pos: { x: -.7, y: 0 }, visible: false }), player("off", { pos: { x: 0, y: .7 }, onPitch: false })]);
		expect(bench.left).toBe(0); expect(bench.right).toBeGreaterThan(.5);
	});
});
