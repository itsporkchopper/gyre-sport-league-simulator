import { describe, expect, it } from "vitest";
import { bearingFromOffset, clockPosition, distance, offsetFromHeading, signedDelta, toPolar, toVec, wrapDeg } from "./angles";

describe("angles", () => {
	it("wraps and signs deltas", () => {
		expect(wrapDeg(-10)).toBe(350);
		expect(wrapDeg(370)).toBe(10);
		expect(signedDelta(350, 10)).toBe(20);
		expect(signedDelta(10, 350)).toBe(-20);
	});

	it("offsets are positive on the leading edge in both rotation directions", () => {
		expect(offsetFromHeading(100, 90, 1)).toBe(10);
		expect(offsetFromHeading(80, 90, 1)).toBe(-10);
		expect(offsetFromHeading(80, 90, -1)).toBe(10);
		expect(bearingFromOffset(90, -1, 10)).toBe(80);
	});

	it("clock positions follow the glossary: 12 at 0 deg, 4 at 120 deg", () => {
		expect(clockPosition(0)).toBe(12);
		expect(clockPosition(120)).toBe(4);
		expect(clockPosition(180)).toBe(6);
		expect(clockPosition(355)).toBe(12);
	});

	it("polar/cartesian round-trips with 3 o'clock at +x", () => {
		const v = toVec({ r: 5, bearing: 90 });
		expect(v.x).toBeCloseTo(5, 9);
		expect(v.y).toBeCloseTo(0, 9);
		const p = toPolar(v);
		expect(p.r).toBeCloseTo(5, 9);
		expect(p.bearing).toBeCloseTo(90, 9);
		expect(distance({ r: 5, bearing: 0 }, { r: 5, bearing: 180 })).toBeCloseTo(10, 9);
	});
});
