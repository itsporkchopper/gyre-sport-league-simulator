import { describe, expect, it } from "vitest";
import { DEG, toVec } from "./angles";
import { reboundVelocity, wallReflection } from "./coping";

describe("coping reflections (TDD 3.3, 10.3)", () => {
	it("finds a symmetric reflection point for a symmetric pair", () => {
		const r = wallReflection({ r: 12, bearing: 60 }, { r: 12, bearing: 120 });
		expect(r).not.toBeNull();
		expect(r!.point.bearing).toBeCloseTo(90, 3);
		expect(r!.point.r).toBeCloseTo(18, 6);
		expect(r!.leg1M).toBeCloseTo(r!.leg2M, 6);
	});

	it("angle of incidence equals angle of reflection for an asymmetric pair", () => {
		const from = { r: 10, bearing: 30 };
		const to = { r: 15, bearing: 100 };
		const r = wallReflection(from, to)!;
		const p = toVec(r.point);
		const a = toVec(from);
		const b = toVec(to);
		const n = { x: -p.x / 18, y: -p.y / 18 };
		const ang = (v: { x: number; y: number }): number => Math.acos((v.x * n.x + v.y * n.y) / Math.hypot(v.x, v.y));
		expect(ang({ x: a.x - p.x, y: a.y - p.y })).toBeCloseTo(ang({ x: b.x - p.x, y: b.y - p.y }), 4);
	});

	it("rebounds with the coefficient of restitution", () => {
		// Ball moving straight toward the wall at 12 o'clock comes straight back at 58%.
		const v = reboundVelocity({ x: 0, y: 10 }, 0);
		expect(v.x).toBeCloseTo(0, 9);
		expect(v.y).toBeCloseTo(-5.8, 9);
		void DEG;
	});
});
