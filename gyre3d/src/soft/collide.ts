/** Closest points, signed distances and a soft push-out, for the shapes a body is made of.
 *
 * The picture had no collision geometry at all. The engine keeps athletes apart as
 * discs in plan and reaches for the ball with cylinders, and the rig's three clearance
 * terms (head against ball, hand against skull, carried ball against skull) are each
 * a distance between two points with a radius attached. Nothing could ask how far a
 * jersey vertex was inside another athlete's shoulder, or how deep the ball was in a
 * palm, because nothing had a surface to be inside of. These are the primitives: a
 * sphere, a capsule, a plane, each with a signed distance and an outward normal, and a
 * push-out with a band so that a pressed surface eases into the pressing one instead
 * of clipping to it on one frame and letting go on the next.
 *
 * Nothing here allocates per call. Every function writes into vectors the caller owns,
 * because the dent pass runs over every vertex of every skin a collider is near.
 */
import { Vector3 } from "three";

export interface Capsule { a: Vector3; b: Vector3; r: number }
export interface Sphere { c: Vector3; r: number }
/** `normal` points to the free side: a floor's is up, a wall's is toward the pitch. */
export interface Plane { point: Vector3; normal: Vector3 }
export type Collider =
	| { kind: "capsule"; capsule: Capsule }
	| { kind: "sphere"; sphere: Sphere }
	| { kind: "plane"; plane: Plane };

const ab = new Vector3(), ap = new Vector3(), scratch = new Vector3();
const d1 = new Vector3(), d2 = new Vector3(), r = new Vector3();

const finite = (v: Vector3) => Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z);

/** The point of segment `a`-`b` nearest `p`, written to `out`. A zero-length segment is its point. */
export const closestOnSegment = (p: Vector3, a: Vector3, b: Vector3, out: Vector3): Vector3 => {
	ab.subVectors(b, a); ap.subVectors(p, a);
	const len = ab.lengthSq();
	const u = len > 1e-18 ? Math.max(0, Math.min(1, ap.dot(ab) / len)) : 0;
	return out.copy(a).addScaledVector(ab, u);
};

/** The gap between two segments and the two points that realise it. Ericson's
 * closest-point-of-two-segments, with the parallel case handled by clamping one
 * parameter first. */
export const segmentSegment = (a0: Vector3, a1: Vector3, b0: Vector3, b1: Vector3, outA: Vector3, outB: Vector3): number => {
	d1.subVectors(a1, a0); d2.subVectors(b1, b0); r.subVectors(a0, b0);
	const a = d1.lengthSq(), e = d2.lengthSq(), f = d2.dot(r);
	let s = 0, t = 0;
	if (a <= 1e-18 && e <= 1e-18) { s = t = 0; }
	else if (a <= 1e-18) { t = Math.max(0, Math.min(1, f / e)); }
	else {
		const c = d1.dot(r);
		if (e <= 1e-18) { s = Math.max(0, Math.min(1, -c / a)); }
		else {
			const b = d1.dot(d2), denom = a * e - b * b;
			s = denom > 1e-18 ? Math.max(0, Math.min(1, (b * f - c * e) / denom)) : 0;
			t = (b * s + f) / e;
			if (t < 0) { t = 0; s = Math.max(0, Math.min(1, -c / a)); }
			else if (t > 1) { t = 1; s = Math.max(0, Math.min(1, (b - c) / a)); }
		}
	}
	outA.copy(a0).addScaledVector(d1, s); outB.copy(b0).addScaledVector(d2, t);
	return outA.distanceTo(outB);
};

/** Signed distance of `p` from the collider's surface, negative inside, with the push
 * direction written to `outNormal`. `Infinity` (and a zero normal) for anything that is
 * not a number, which every caller treats as "no contact". */
export const distanceTo = (p: Vector3, collider: Collider, outNormal: Vector3): number => {
	if (!finite(p)) { outNormal.set(0, 0, 0); return Number.POSITIVE_INFINITY; }
	switch (collider.kind) {
		case "sphere": {
			const { c, r } = collider.sphere;
			scratch.subVectors(p, c);
			const d = scratch.length();
			if (!Number.isFinite(d) || !Number.isFinite(r)) { outNormal.set(0, 0, 0); return Number.POSITIVE_INFINITY; }
			if (d > 1e-12) outNormal.copy(scratch).divideScalar(d); else outNormal.set(0, 1, 0);
			return d - r;
		}
		case "capsule": {
			const { a, b, r } = collider.capsule;
			closestOnSegment(p, a, b, scratch);
			const dx = p.x - scratch.x, dy = p.y - scratch.y, dz = p.z - scratch.z;
			const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
			if (!Number.isFinite(d) || !Number.isFinite(r)) { outNormal.set(0, 0, 0); return Number.POSITIVE_INFINITY; }
			if (d > 1e-12) outNormal.set(dx / d, dy / d, dz / d);
			else { ab.subVectors(b, a); outNormal.set(-ab.y, ab.x, 0); if (outNormal.lengthSq() < 1e-18) outNormal.set(0, 1, 0); else outNormal.normalize(); }
			return d - r;
		}
		case "plane": {
			const { point, normal } = collider.plane;
			const d = scratch.subVectors(p, point).dot(normal);
			if (!Number.isFinite(d)) { outNormal.set(0, 0, 0); return Number.POSITIVE_INFINITY; }
			outNormal.copy(normal);
			return d;
		}
	}
};

/** Move `p` out of the collider. Inside, it comes to `margin` off the surface; within
 * `margin` outside, it is eased outward so the displacement is continuous across the
 * band; beyond, untouched. Returns how hard it was pushed, 0 to 1, for the caller to
 * blend a normal by. */
export const pushOut = (p: Vector3, collider: Collider, margin: number, outNormal: Vector3): number => {
	const d = distanceTo(p, collider, outNormal);
	if (!(d < margin)) return 0;
	if (d <= 0) { p.addScaledVector(outNormal, margin - d); return 1; }
	// Ease: at d = 0 the full margin is added; at d = margin nothing. Smoothstep on the
	// remaining fraction keeps the slope zero at the outer edge of the band.
	const u = 1 - d / margin, f = u * u * (3 - 2 * u);
	p.addScaledVector(outNormal, (margin - d) * f);
	return f;
};

const pa = new Vector3(), pb = new Vector3();
/** How deep two capsules are into each other, m; negative is the gap between them. */
export const capsuleOverlap = (x: Capsule, y: Capsule): number =>
	x.r + y.r - segmentSegment(x.a, x.b, y.a, y.b, pa, pb);

/** A sphere around the collider, for the broadphase. A plane has none. */
export const boundsOf = (collider: Collider, out: Sphere): Sphere => {
	switch (collider.kind) {
		case "sphere": out.c.copy(collider.sphere.c); out.r = collider.sphere.r; return out;
		case "capsule": {
			const { a, b, r } = collider.capsule;
			out.c.addVectors(a, b).multiplyScalar(.5); out.r = a.distanceTo(b) / 2 + r; return out;
		}
		case "plane": out.c.copy(collider.plane.point); out.r = Number.POSITIVE_INFINITY; return out;
	}
};
