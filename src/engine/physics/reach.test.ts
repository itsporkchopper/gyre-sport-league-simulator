import { describe, expect, it } from "vitest";
import { trajectorySegment } from "../positional/ballMotion";
import { contactAt, interceptPoint, reachOf } from "./reach";

const flat = (fromY: number, toY: number, height: number, endT: number) => trajectorySegment({ x: 0, y: fromY }, { x: 0, y: toY }, 0, endT, height, height, 0);

describe("reach envelope", () => {
	it("grows with the reach attribute", () => {
		expect(reachOf({ reach: 0 }).radiusM).toBeCloseTo(0.55, 9);
		expect(reachOf({ reach: 100 }).radiusM).toBeCloseTo(1.0, 9);
		expect(reachOf({ reach: 0 }).heightM).toBeCloseTo(1.9, 9);
		expect(reachOf({ reach: 100 }).heightM).toBeCloseTo(2.7, 9);
	});
});

describe("contact instant", () => {
	const reach = { radiusM: 1, heightM: 2.4 };
	it("is the first instant the ball is inside the envelope", () => {
		// 8.2 m in 0.82 s: 10 m/s. A body at y = 5 with 1 m reach is entered at y = 6, t = 0.3.
		const seg = flat(9, 0.8, 1.5, 0.82);
		expect(contactAt(seg, 0, 0.82, { x: 0, y: 5 }, reach)).toBeCloseTo(0.3, 6);
	});
	it("respects the interval and reports null outside it", () => {
		const seg = flat(9, 0.8, 1.5, 0.82);
		expect(contactAt(seg, 0, 0.2, { x: 0, y: 5 }, reach)).toBeNull();
		expect(contactAt(seg, 0.2, 0.35, { x: 0, y: 5 }, reach)).toBeCloseTo(0.3, 6);
		// Already inside at t0: the contact is t0 itself is not reported again; the caller tracks who has touched.
		expect(contactAt(seg, 0.35, 0.5, { x: 0, y: 5 }, reach)).toBeCloseTo(0.35, 6);
	});
	it("a body beside the lane beyond its reach never contacts", () => {
		const seg = flat(9, 0.8, 1.5, 0.82);
		expect(contactAt(seg, 0, 0.82, { x: 1.2, y: 5 }, reach)).toBeNull();
		expect(contactAt(seg, 0, 0.82, { x: 0.8, y: 5 }, reach)).not.toBeNull();
	});
	it("a ball above the reach height passes untouched", () => {
		const seg = flat(9, 0.8, 2.6, 0.82);
		expect(contactAt(seg, 0, 0.82, { x: 0, y: 5 }, reach)).toBeNull();
	});
	it("a descending ball is contacted once it drops into reach", () => {
		// 16.4 m/s and falling: the ball is at 2.51 m when it comes abreast of the reach circle at 0.183 s and drops through 2.4 m at 0.202 s.
		const seg = trajectorySegment({ x: 0, y: 9 }, { x: 0, y: 0.8 }, 0, 0.5, 3.4, 0.2);
		const t = contactAt(seg, 0, 0.5, { x: 0, y: 5 }, reach)!;
		expect(t).toBeGreaterThan(0.19);
		expect(t).toBeLessThan(0.21);
		// The same arc a metre higher never drops into reach inside the circle.
		const high = trajectorySegment({ x: 0, y: 9 }, { x: 0, y: 0.8 }, 0, 0.5, 4.4, 1.2);
		expect(contactAt(high, 0, 0.5, { x: 0, y: 5 }, reach)).toBeNull();
	});
});

describe("intercept point", () => {
	const reach = { radiusM: 0.8, heightM: 2.4 };
	it("a quick runner beside the lane reaches the ball before it passes", () => {
		const seg = flat(9, 0.8, 1.5, 0.82);
		const hit = interceptPoint([seg], { pos: { x: 3, y: 5 }, vmax: 6, reach }, 0);
		expect(hit).not.toBeNull();
		expect(hit!.t).toBeLessThanOrEqual(0.82);
		expect(Math.abs(hit!.pos.x)).toBeLessThan(1e-9);
		// The ball is abreast of the runner (y = 5) at 0.49 s and the runner needs 0.37 s to get there: the earliest point is upstream of that.
		expect(hit!.t).toBeLessThan(0.49);
		expect(hit!.pos.y).toBeGreaterThanOrEqual(5 - 1e-6);
	});
	it("a slow or late runner cannot reach the flight", () => {
		const seg = flat(9, 0.8, 1.5, 0.82);
		expect(interceptPoint([seg], { pos: { x: 3, y: 5 }, vmax: 1, reach }, 0)).toBeNull();
		expect(interceptPoint([seg], { pos: { x: 3, y: 5 }, vmax: 6, reach }, 0.7)).toBeNull();
	});
	it("prefers the earliest reachable point", () => {
		const seg = flat(9, 0.8, 1.5, 0.82);
		const hit = interceptPoint([seg], { pos: { x: 0.5, y: 7 }, vmax: 6, reach }, 0)!;
		expect(hit.t).toBeLessThan(0.25);
	});
	it("spans segments and ignores a ball too high to contact", () => {
		const a = flat(9, 5, 3.0, 0.4);
		const b = trajectorySegment({ x: 0, y: 5 }, { x: 0, y: 0.8 }, 0.4, 0.82, 1.5, 1.5, 0);
		const hit = interceptPoint([a, b], { pos: { x: 0, y: 7 }, vmax: 6, reach }, 0)!;
		expect(hit.t).toBeGreaterThanOrEqual(0.4);
	});
});
