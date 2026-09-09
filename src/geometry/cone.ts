/**
 * The acceptance cone, TDD section 8.1.
 *
 * A ball of diameter d arriving at angle alpha from the Window's outward
 * normal sees a projected clear width of `w cos(alpha) - t sin(alpha)` through
 * a straight throat of width w and depth t, and passes if that is at least d.
 * The theoretical half-angle for the Rev 1.0 apparatus is about 36.5 deg; the
 * practical shooting cone is +-30 deg (dispersion, and a ball that clips the
 * throat wall loses energy). The exact limit for w 0.45, t 0.30, d 0.18 is
 * 36.87 deg (the TDD table rounds it to 36.5). Both numbers are computed, so a
 * ruleset that changes the throat depth (section 14) changes the cone.
 */

import { BALL_DIAMETER_M, PRACTICAL_HALF_ANGLE_DEG, THROAT_DEPTH_M, WINDOW_WIDTH_M } from "./constants";
import { DEG, hypot } from "./angles";

export interface ConeSpec {
	windowWidthM: number;
	throatDepthM: number;
	ballDiameterM: number;
}

export const DEFAULT_CONE: ConeSpec = {
	windowWidthM: WINDOW_WIDTH_M,
	throatDepthM: THROAT_DEPTH_M,
	ballDiameterM: BALL_DIAMETER_M,
};

/** Projected clear width, m, for an arrival angle in degrees (section 8.1). */
export const projectedWidth = (alphaDeg: number, spec: ConeSpec = DEFAULT_CONE): number => {
	const a = Math.abs(alphaDeg) * DEG;
	return spec.windowWidthM * Math.cos(a) - spec.throatDepthM * Math.sin(a);
};

/** Whether a ball placed dead centre passes at this arrival angle. */
export const passesAt = (alphaDeg: number, spec: ConeSpec = DEFAULT_CONE): boolean =>
	projectedWidth(alphaDeg, spec) >= spec.ballDiameterM;

/**
 * The limit half-angle in degrees: the alpha at which the projected width
 * equals the ball diameter. Solved in closed form: w cos a - t sin a = d is
 * R cos(a + phi) = d with R = sqrt(w^2 + t^2), phi = atan2(t, w).
 */
export const acceptanceHalfAngle = (spec: ConeSpec = DEFAULT_CONE): number => {
	const R = hypot(spec.windowWidthM, spec.throatDepthM);
	const phi = Math.atan2(spec.throatDepthM, spec.windowWidthM);
	const ratio = spec.ballDiameterM / R;
	if (ratio >= 1) return 0;
	return (Math.acos(ratio) - phi) / DEG;
};

/** Practical half-angle: the limit less a fixed dispersion margin, floored at 0. */
export const practicalHalfAngle = (spec: ConeSpec = DEFAULT_CONE): number => {
	const limit = acceptanceHalfAngle(spec);
	const margin = acceptanceHalfAngle(DEFAULT_CONE) - PRACTICAL_HALF_ANGLE_DEG;
	return Math.max(0, limit - margin);
};

export const isInsideCone = (offsetDeg: number, halfAngleDeg: number): boolean => Math.abs(offsetDeg) <= halfAngleDeg;
