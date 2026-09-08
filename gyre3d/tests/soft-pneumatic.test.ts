import { describe, expect, it } from "vitest";
import { BALL_COR, BALL_DIAMETER_M, BALL_MASS_KG, BALL_PRESSURE_PA } from "../../src/geometry/constants";
import { BALL_CONTACT_SEC, BALL_DAMPING, BALL_STIFFNESS, BALL_TIME_SCALE } from "../src/soft/constants";

describe("the ball as the TDD specifies it", () => {
	it("derives its spring from the inflation and the radius", () => {
		expect(BALL_MASS_KG).toBe(0.4); expect(BALL_PRESSURE_PA).toBe(40_000);
		expect(BALL_STIFFNESS).toBeCloseTo(2 * Math.PI * BALL_PRESSURE_PA * BALL_DIAMETER_M / 2, 6);
		expect(BALL_TIME_SCALE * 1000).toBeCloseTo(4.2, 1);
		expect(BALL_CONTACT_SEC * 1000).toBeCloseTo(13.2, 0);
	});
	it("takes its damping from the restitution", () => {
		const e = Math.exp(-BALL_DAMPING * Math.PI / Math.sqrt(1 - BALL_DAMPING ** 2));
		expect(e).toBeCloseTo(BALL_COR, 6);
	});
});

import { BALL_RADIUS, BALL_RING_SEC } from "../src/soft/constants";
import { depthOf, squashAt } from "../src/soft/pneumatic";
import type { BallContact } from "../src/soft/pneumatic";

const floor = (t: number, speed: number): BallContact => ({ t, normal: [0, 1, 0], speed });

describe("a pneumatic ball: compression and ringing in closed form", () => {
	it("is round before the contact and round again once the ringing has gone", () => {
		const c = floor(10, 6);
		expect(depthOf(c, 9.99)).toBe(0);
		expect(Math.abs(depthOf(c, 10 + BALL_RING_SEC))).toBeLessThan(.01 * 6 * BALL_TIME_SCALE);
		expect(depthOf(c, 10 + BALL_RING_SEC + 1)).toBe(0);
	});
	it("compresses a shoulder-height drop by twenty-five millimetres", () => {
		// TDD 5: dropped from 1.8 m onto the reference floor.
		const speed = Math.sqrt(2 * 9.81 * 1.8);
		const peak = depthOf(floor(10, speed), 10 + BALL_CONTACT_SEC / 2);
		expect(peak * 1000).toBeGreaterThan(24); expect(peak * 1000).toBeLessThan(26);
	});
	it("rings after the contact with the restitution's own decay", () => {
		const c = floor(10, 6);
		const peak = 6 * BALL_TIME_SCALE;
		// One full period after the contact the ball is on its next oblate swing, smaller
		// by the restitution twice over (two half-cycles), give or take the phase.
		let worst = 0;
		for (let u = BALL_CONTACT_SEC; u < BALL_RING_SEC; u += 1 / 2000) worst = Math.max(worst, Math.abs(depthOf(c, 10 + u)));
		expect(worst).toBeLessThan(peak); expect(worst).toBeGreaterThan(peak * .3);
	});
	it("is smooth at a fine enough step to see the contact", () => {
		const c = floor(10, 12);
		let previous = 0, worst = 0;
		for (let t = 9.9; t < 10.2; t += 1 / 2000) { const now = depthOf(c, t); worst = Math.max(worst, Math.abs(now - previous)); previous = now; }
		// The surface never closes on the ball faster than the ball arrived at it.
		expect(worst).toBeLessThan(12 / 2000 * 1.05);
	});
	it("sustains a static squash under a force, and no ringing", () => {
		const resting: BallContact = { t: 10, normal: [0, 1, 0], speed: 0, force: 0.4 * 9.81 };
		expect(depthOf(resting, 10.5) * 1000).toBeCloseTo(.17, 1);
		expect(depthOf(resting, 12) * 1000).toBeCloseTo(.17, 1);
		expect(depthOf(resting, 9)).toBe(0);
	});
	it("sums contacts into one squash with a unit axis", () => {
		const s = squashAt([floor(10, 6), { t: 10, normal: [1, 0, 0], speed: 3 }], 10 + BALL_CONTACT_SEC / 2);
		expect(s.axis.length()).toBeCloseTo(1, 9);
		expect(s.axis.y).toBeGreaterThan(s.axis.x); expect(s.axis.x).toBeGreaterThan(0);
		expect(s.depth).toBeCloseTo(9 * BALL_TIME_SCALE, 6);
		const none = squashAt([], 10);
		expect(none.depth).toBe(0); expect(none.axis.length()).toBeCloseTo(1, 9);
	});
	it("never exceeds the ball and never produces a number that is not one", () => {
		expect(Math.abs(squashAt([floor(10, 400)], 10 + BALL_CONTACT_SEC / 2).depth)).toBeLessThanOrEqual(BALL_RADIUS * .6 + 1e-12);
		expect(depthOf(floor(10, Number.NaN), 10.001)).toBe(0);
		expect(depthOf(floor(Number.NaN, 5), 10.001)).toBe(0);
		expect(Number.isFinite(squashAt([{ t: 10, normal: [0, 0, 0], speed: 5 }], 10.001).axis.x)).toBe(true);
	});
});
