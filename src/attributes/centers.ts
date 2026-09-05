/**
 * Measured population centres.
 *
 * Every lever that reads a derived attribute is mean-zero against the centre
 * of the population that actually reaches it, not against 50. A Warden's
 * `lateral` centres well above 50 because Wardens are SELECTED for it, and a
 * lever centred on 50 would hand every Warden a standing bonus. The table is
 * seeded at 50 with MEASURED false; `probe:centers` prints the minute-weighted
 * on-pitch centres by role for pasting here, and centers.test.ts warns when a
 * regenerated centre drifts more than 3 points from the committed one.
 */

import type { GyreAttributeKey } from "./derive";

export type CenterRole = "W" | "P" | "S" | "A" | "R" | "any";

export const CENTERS_MEASURED = false;

const flat = (v: number): Partial<Record<GyreAttributeKey, number>> => ({
	shotAccuracy: v,
	shotRange: v,
	quickRelease: v,
	jabShot: v,
	lobShot: v,
	stillShot: v,
	passAccuracy: v,
	wallPass: v,
	vision: v,
	catching: v,
	security: v,
	groundBall: v,
	spoutRead: v,
	speed: v,
	acceleration: v,
	lateral: v,
	stamina: v,
	orbitStamina: v,
	recovery: v,
	workRate: v,
	reach: v,
	blockTiming: v,
	shadowing: v,
	stripping: v,
	interception: v,
	laneReading: v,
	windowTiming: v,
	decision: v,
	composure: v,
	discipline: v,
	aggression: v,
	consistency: v,
	adaptability: v,
	strength: v,
	height: v,
});

export const CENTERS: Record<CenterRole, Partial<Record<GyreAttributeKey, number>>> = {
	W: flat(50),
	P: flat(50),
	S: flat(50),
	A: flat(50),
	R: flat(50),
	any: flat(50),
};

export const centerOf = (key: GyreAttributeKey, role: CenterRole = "any"): number =>
	CENTERS[role][key] ?? CENTERS.any[key] ?? 50;
