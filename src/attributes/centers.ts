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
 *
 * The `any` row spans 50.9-52.5 and is nearly uniform across the attributes.
 * It was 51.7-55.1 before the molds in `player/archetypes.ts` were made
 * zero-sum: an unbalanced mold set was dragging whole attributes off the
 * population centre. What remains above 50 is selection, not bias -- these are
 * STARTING SEVENS, not the whole population -- which is exactly why a lever is
 * centred here and never on the literal 50.
 */

import type { GyreAttributeKey } from "./derive";

export type CenterRole = "W" | "P" | "S" | "A" | "R" | "any";

/** Measured over 60 generated teams (seed "centers"), starting sevens; regenerate with `node --run probe:centers`. */
export const CENTERS_MEASURED = true;

export const CENTERS: Record<CenterRole, Partial<Record<GyreAttributeKey, number>>> = {
	W: { shotAccuracy: 46.3, shotRange: 42.1, quickRelease: 48.7, jabShot: 48.3, lobShot: 44.0, stillShot: 47.4, passAccuracy: 47.2, wallPass: 47.6, vision: 48.3, catching: 46.7, security: 47.9, groundBall: 49.8, spoutRead: 48.2, speed: 54.6, acceleration: 57.9, lateral: 65.7, stamina: 57.6, orbitStamina: 61.7, recovery: 57.0, workRate: 53.1, reach: 55.7, blockTiming: 56.7, shadowing: 59.5, stripping: 49.1, interception: 49.0, laneReading: 50.8, windowTiming: 47.9, decision: 48.9, composure: 50.7, discipline: 51.0, aggression: 48.5, consistency: 48.2, adaptability: 49.5, strength: 51.1 },
	P: { shotAccuracy: 51.4, shotRange: 47.9, quickRelease: 49.8, jabShot: 51.1, lobShot: 49.4, stillShot: 50.8, passAccuracy: 49.5, wallPass: 48.6, vision: 47.2, catching: 52.7, security: 52.1, groundBall: 51.8, spoutRead: 52.6, speed: 51.2, acceleration: 51.1, lateral: 51.1, stamina: 50.5, orbitStamina: 50.8, recovery: 50.8, workRate: 51.4, reach: 51.3, blockTiming: 50.6, shadowing: 53.5, stripping: 56.7, interception: 56.3, laneReading: 56.0, windowTiming: 48.4, decision: 48.5, composure: 50.7, discipline: 49.8, aggression: 52.2, consistency: 50.5, adaptability: 49.0, strength: 50.8 },
	S: { shotAccuracy: 59.9, shotRange: 61.8, quickRelease: 57.1, jabShot: 57.0, lobShot: 61.0, stillShot: 59.1, passAccuracy: 58.2, wallPass: 56.5, vision: 55.4, catching: 49.3, security: 51.6, groundBall: 48.5, spoutRead: 53.8, speed: 46.6, acceleration: 46.3, lateral: 45.8, stamina: 48.3, orbitStamina: 47.0, recovery: 48.1, workRate: 51.7, reach: 49.6, blockTiming: 54.3, shadowing: 48.9, stripping: 50.4, interception: 50.9, laneReading: 49.7, windowTiming: 59.6, decision: 56.7, composure: 57.0, discipline: 53.3, aggression: 55.1, consistency: 55.5, adaptability: 56.2, strength: 48.8 },
	A: { shotAccuracy: 48.8, shotRange: 54.9, quickRelease: 50.0, jabShot: 53.1, lobShot: 52.1, stillShot: 50.1, passAccuracy: 50.5, wallPass: 50.9, vision: 52.1, catching: 56.0, security: 54.5, groundBall: 56.7, spoutRead: 52.3, speed: 47.1, acceleration: 45.3, lateral: 41.1, stamina: 48.6, orbitStamina: 44.9, recovery: 50.3, workRate: 50.6, reach: 60.7, blockTiming: 51.0, shadowing: 46.8, stripping: 51.3, interception: 50.9, laneReading: 50.3, windowTiming: 51.9, decision: 51.7, composure: 50.9, discipline: 49.9, aggression: 52.5, consistency: 51.6, adaptability: 51.5, strength: 67.6 },
	R: { shotAccuracy: 47.9, shotRange: 47.8, quickRelease: 52.4, jabShot: 48.5, lobShot: 47.8, stillShot: 48.6, passAccuracy: 50.3, wallPass: 51.6, vision: 52.7, catching: 52.5, security: 51.8, groundBall: 54.6, spoutRead: 49.8, speed: 65.3, acceleration: 63.3, lateral: 58.7, stamina: 55.6, orbitStamina: 57.1, recovery: 55.9, workRate: 53.9, reach: 47.2, blockTiming: 47.5, shadowing: 50.8, stripping: 49.5, interception: 48.4, laneReading: 48.8, windowTiming: 50.0, decision: 51.4, composure: 50.1, discipline: 49.4, aggression: 52.2, consistency: 51.6, adaptability: 51.4, strength: 48.1 },
	any: { shotAccuracy: 52.2, shotRange: 52.0, quickRelease: 52.2, jabShot: 52.3, lobShot: 52.1, stillShot: 52.3, passAccuracy: 51.9, wallPass: 51.5, vision: 51.2, catching: 51.3, security: 51.6, groundBall: 51.7, spoutRead: 51.9, speed: 51.8, acceleration: 51.6, lateral: 51.3, stamina: 51.3, orbitStamina: 51.3, recovery: 51.6, workRate: 51.9, reach: 52.2, blockTiming: 52.1, shadowing: 51.7, stripping: 52.0, interception: 51.8, laneReading: 51.6, windowTiming: 52.3, decision: 51.8, composure: 52.4, discipline: 50.9, aggression: 52.5, consistency: 51.9, adaptability: 51.8, strength: 52.3 },
};

export const centerOf = (key: GyreAttributeKey, role: CenterRole = "any"): number =>
	CENTERS[role][key] ?? CENTERS.any[key] ?? 50;
