/**
 * The coping as a passing surface, TDD sections 3.3 and 10.3 ("Wall and go").
 *
 * The wall is a circle of radius 18 m. A wall pass from A to B reflects off
 * the point P on the circle where the angle of incidence equals the angle of
 * reflection about the inward normal (which for a circle is the radial line
 * through P). There is no closed form for the general two-point reflection on
 * a circle, so the bearing of P is found by bisection on the sign of the
 * incidence/reflection mismatch; the search is deterministic and RNG-free.
 */

import { DEG, toPolar, toVec, wrapDeg, type Polar, type Vec2 } from "./angles";
import { BALL_COR, PITCH_RADIUS_M } from "./constants";

const pointOnWall = (bearing: number, radius: number): Vec2 => ({
	x: radius * Math.sin(bearing * DEG),
	y: radius * Math.cos(bearing * DEG),
});

/**
 * Signed mismatch between incidence and reflection angles at wall bearing b.
 * With `tangentOverNormal` above one the wall keeps more of the tangential
 * speed than of the normal speed (section 5: restitution 0.58 on the normal,
 * a padded wall drags less along it), so the outgoing ray leaves at a
 * steeper angle from the normal: tan(out) = ratio * tan(in).
 */
const mismatch = (a: Vec2, b: Vec2, bearing: number, radius: number, tangentOverNormal: number): number => {
	const p = pointOnWall(bearing, radius);
	// Inward normal at p points to the centre.
	const nx = -p.x / radius;
	const ny = -p.y / radius;
	const ax = a.x - p.x;
	const ay = a.y - p.y;
	const bx = b.x - p.x;
	const by = b.y - p.y;
	const la = Math.hypot(ax, ay) || 1;
	const lb = Math.hypot(bx, by) || 1;
	// Angle of each ray from the normal, signed by the tangential component.
	const ta = Math.atan2(ax * ny - ay * nx, ax * nx + ay * ny);
	const tb = Math.atan2(bx * ny - by * nx, bx * nx + by * ny);
	void la;
	void lb;
	if (tangentOverNormal === 1) return ta + tb; // zero when the rays are mirror images about the normal
	return Math.tan(tb) + tangentOverNormal * Math.tan(ta);
};

export interface WallReflection {
	point: Polar;
	leg1M: number;
	leg2M: number;
}

/**
 * Find the reflection point for a wall pass from `from` to `to`, searching the
 * arc between their bearings on the far side of the centre from the chord.
 * Returns null when no usable reflection exists (points nearly collinear with
 * the centre, or one of them outside the wall).
 */
export const wallReflection = (from: Polar, to: Polar, radius: number = PITCH_RADIUS_M, tangentOverNormal: number = 1): WallReflection | null => {
	if (from.r >= radius || to.r >= radius) return null;
	const a = toVec(from);
	const b = toVec(to);
	const mid = wrapDeg((from.bearing + to.bearing) / 2 + (Math.abs(from.bearing - to.bearing) > 180 ? 180 : 0));
	// Bracket the root on either side of the midpoint bearing.
	let lo = mid - 89;
	let hi = mid + 89;
	let flo = mismatch(a, b, lo, radius, tangentOverNormal);
	const fhi = mismatch(a, b, hi, radius, tangentOverNormal);
	if (Number.isNaN(flo) || Number.isNaN(fhi) || Math.sign(flo) === Math.sign(fhi)) return null;
	for (let i = 0; i < 40; i++) {
		const m = (lo + hi) / 2;
		const fm = mismatch(a, b, m, radius, tangentOverNormal);
		if (Math.sign(fm) === Math.sign(flo)) {
			lo = m;
			flo = fm;
		} else {
			hi = m;
		}
	}
	const bearing = wrapDeg((lo + hi) / 2);
	const p = pointOnWall(bearing, radius);
	const point = toPolar(p);
	return {
		point,
		leg1M: Math.hypot(a.x - p.x, a.y - p.y),
		leg2M: Math.hypot(b.x - p.x, b.y - p.y),
	};
};

/** Reflect a velocity off the wall at bearing `wallBearing`, scaled by the COR. */
export const reboundVelocity = (vel: Vec2, wallBearing: number, cor: number = BALL_COR): Vec2 => {
	const nx = -Math.sin(wallBearing * DEG);
	const ny = -Math.cos(wallBearing * DEG);
	const dot = vel.x * nx + vel.y * ny;
	return { x: (vel.x - 2 * dot * nx) * cor, y: (vel.y - 2 * dot * ny) * cor };
};
