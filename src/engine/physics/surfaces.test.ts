import { describe, expect, it } from "vitest";
import { resolveRuleset } from "../ruleset";
import { trajectorySegment } from "../positional/ballMotion";
import { firstSurfaceHit, reflect } from "./surfaces";

const rs = resolveRuleset();

describe("first surface hit", () => {
	it("a flight into the drum below the halo stops at its exterior", () => {
		const seg = trajectorySegment({ x: 0, y: 12 }, { x: 0, y: 0.5 }, 0, 0.8, 1.5, 1.5);
		const hit = firstSurfaceHit(seg, rs);
		expect(hit?.kind).toBe("drum");
		expect(Math.hypot(hit!.pos.x, hit!.pos.y)).toBeCloseTo(0.8 + 0.09, 6);
		expect(hit!.normal.y).toBeCloseTo(1, 6);
		expect(hit!.t).toBeGreaterThan(0.7);
	});

	it("a flat flight above the halo clears the drum", () => {
		const seg = trajectorySegment({ x: 0, y: 12 }, { x: 0, y: -12 }, 0, 2, 2.5, 2.5, 0);
		expect(firstSurfaceHit(seg, rs)).toBeNull();
	});

	it("a descending ball over the drum lands on the roof", () => {
		const seg = trajectorySegment({ x: 0, y: 3 }, { x: 0, y: 0 }, 0, 1, 4, 0.5);
		const hit = firstSurfaceHit(seg, rs);
		expect(hit?.kind).toBe("roof");
		expect(hit!.height).toBeCloseTo(2.0 + 0.09, 6);
		expect(Math.hypot(hit!.pos.x, hit!.pos.y)).toBeLessThanOrEqual(0.89);
		expect(hit!.normal).toEqual({ x: 0, y: 0, z: 1 });
	});

	it("a low flight reaches the coping face and stays in", () => {
		const seg = trajectorySegment({ x: 0, y: 10 }, { x: 0, y: 19 }, 0, 1, 0.5, 0.5, 0);
		const hit = firstSurfaceHit(seg, rs);
		expect(hit?.kind).toBe("coping");
		expect(hit!.overCoping).toBe(false);
		expect(Math.hypot(hit!.pos.x, hit!.pos.y)).toBeCloseTo(18 - 0.09, 6);
		expect(hit!.normal.y).toBeCloseTo(-1, 6);
	});

	it("a flight above the coping top is over the coping", () => {
		const seg = trajectorySegment({ x: 0, y: 10 }, { x: 0, y: 19 }, 0, 1, 1.5, 1.5, 0);
		const hit = firstSurfaceHit(seg, rs);
		expect(hit?.kind).toBe("coping");
		expect(hit!.overCoping).toBe(true);
	});

	it("an outward flight never hits the drum and an inward one never hits the coping", () => {
		const out = trajectorySegment({ x: 0, y: 2 }, { x: 0, y: 6 }, 0, 0.5, 1.5, 1.5, 0);
		expect(firstSurfaceHit(out, rs)).toBeNull();
		const inward = trajectorySegment({ x: 0, y: 17 }, { x: 0, y: 12 }, 0, 0.5, 1.5, 1.5, 0);
		expect(firstSurfaceHit(inward, rs)).toBeNull();
	});
});

describe("reflect", () => {
	it("returns the normal component with the restitution and keeps a share of the tangent", () => {
		expect(reflect({ x: 0, y: -10, z: 0 }, { x: 0, y: 1, z: 0 }, 0.58, 0.8)).toEqual({ x: 0, y: 5.8, z: 0 });
		const r = reflect({ x: 3, y: -4, z: 1 }, { x: 0, y: 1, z: 0 }, 0.5, 0.5);
		expect(r).toEqual({ x: 1.5, y: 2, z: 0.5 });
	});
});
