import { describe, expect, it } from "vitest";
import { Vector3 } from "three";
import { boundsOf, capsuleOverlap, closestOnSegment, distanceTo, pushOut, segmentSegment } from "../src/soft/collide";
import type { Collider } from "../src/soft/collide";

const v = (x: number, y: number, z: number) => new Vector3(x, y, z);
const sphere = (x: number, y: number, z: number, r: number): Collider => ({ kind: "sphere", sphere: { c: v(x, y, z), r } });
const capsule = (a: Vector3, b: Vector3, r: number): Collider => ({ kind: "capsule", capsule: { a, b, r } });
const plane = (point: Vector3, normal: Vector3): Collider => ({ kind: "plane", plane: { point, normal } });

describe("closest points", () => {
	it("clamps to the segment's ends", () => {
		const out = new Vector3();
		expect(closestOnSegment(v(0, 2, 0), v(0, 0, 0), v(0, 1, 0), out).y).toBeCloseTo(1, 9);
		expect(closestOnSegment(v(5, .5, 0), v(0, 0, 0), v(0, 1, 0), out).y).toBeCloseTo(.5, 9);
		expect(closestOnSegment(v(5, .5, 0), v(0, 0, 0), v(0, 0, 0), out).length()).toBe(0);
	});
	it("finds the gap between two skew segments", () => {
		const a = new Vector3(), b = new Vector3();
		const d = segmentSegment(v(-1, 0, 0), v(1, 0, 0), v(0, .3, -1), v(0, .3, 1), a, b);
		expect(d).toBeCloseTo(.3, 9);
		expect(a.x).toBeCloseTo(0, 9); expect(b.z).toBeCloseTo(0, 9);
		// Parallel, offset: still the perpendicular gap.
		expect(segmentSegment(v(0, 0, 0), v(1, 0, 0), v(0, .15, 0), v(1, .15, 0), a, b)).toBeCloseTo(.15, 9);
	});
});

describe("signed distance and the push-out", () => {
	it("is negative inside a sphere and pushes out along the normal", () => {
		const n = new Vector3();
		expect(distanceTo(v(0, .05, 0), sphere(0, 0, 0, .1), n)).toBeCloseTo(-.05, 9);
		expect(n.y).toBeCloseTo(1, 9);
		const p = v(0, .05, 0);
		expect(pushOut(p, sphere(0, 0, 0, .1), .02, n)).toBe(1);
		expect(distanceTo(p, sphere(0, 0, 0, .1), n)).toBeCloseTo(.02, 9);
	});
	it("leaves a point outside the band bit-identical", () => {
		const p = v(0, .15, 0), before = p.clone();
		expect(pushOut(p, sphere(0, 0, 0, .1), .02, new Vector3())).toBe(0);
		expect(p.equals(before)).toBe(true);
	});
	it("eases through the band rather than clipping at its edge", () => {
		let previous = 0, worst = 0;
		for (let y = .16; y > .08; y -= .0005) {
			const p = v(0, y, 0); pushOut(p, sphere(0, 0, 0, .1), .02, new Vector3());
			const moved = p.y - y; worst = Math.max(worst, Math.abs(moved - previous)); previous = moved;
		}
		expect(worst).toBeLessThan(.002);
	});
	it("measures a capsule from its axis and a plane from its face", () => {
		const n = new Vector3();
		expect(distanceTo(v(0, 2, 0), capsule(v(0, 0, 0), v(0, 1, 0), .1), n)).toBeCloseTo(.9, 9);
		expect(distanceTo(v(.05, .5, 0), capsule(v(0, 0, 0), v(0, 1, 0), .1), n)).toBeCloseTo(-.05, 9);
		expect(n.x).toBeCloseTo(1, 9);
		expect(distanceTo(v(0, -.2, 0), plane(v(0, 0, 0), v(0, 1, 0)), n)).toBeCloseTo(-.2, 9);
		// A degenerate capsule is a sphere.
		expect(distanceTo(v(0, .3, 0), capsule(v(0, 0, 0), v(0, 0, 0), .1), n)).toBeCloseTo(.2, 9);
	});
	it("measures how far two capsules overlap", () => {
		expect(capsuleOverlap({ a: v(0, 0, 0), b: v(0, 1, 0), r: .1 }, { a: v(.15, 0, 0), b: v(.15, 1, 0), r: .1 })).toBeCloseTo(.05, 9);
		expect(capsuleOverlap({ a: v(0, 0, 0), b: v(0, 1, 0), r: .1 }, { a: v(1, 0, 0), b: v(1, 1, 0), r: .1 })).toBeLessThan(0);
	});
	it("bounds every collider in a sphere", () => {
		const out = { c: new Vector3(), r: 0 };
		boundsOf(capsule(v(0, 0, 0), v(0, 1, 0), .1), out);
		expect(out.c.y).toBeCloseTo(.5, 9); expect(out.r).toBeCloseTo(.6, 9);
		boundsOf(plane(v(0, 0, 0), v(0, 1, 0)), out);
		expect(out.r).toBe(Number.POSITIVE_INFINITY);
	});
	it("does nothing with a number that is not one", () => {
		const p = v(Number.NaN, 0, 0), n = new Vector3();
		expect(pushOut(p, sphere(0, 0, 0, .1), .02, n)).toBe(0);
		const q = v(0, .05, 0);
		expect(pushOut(q, sphere(Number.NaN, 0, 0, .1), .02, n)).toBe(0);
		expect(q.y).toBe(.05);
	});
});
