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
 * Note how far every `any` centre sits above 50: the molds in
 * `player/archetypes.ts` are not zero-sum, so archetype choice moves a player's
 * LEVEL and not only their shape. That is why nothing may be priced against a
 * literal 50.
 */

import type { GyreAttributeKey } from "./derive";

export type CenterRole = "W" | "P" | "S" | "A" | "R" | "any";

/** Measured over 60 generated teams (seed "centers"), starting sevens; regenerate with `node --run probe:centers`. */
export const CENTERS_MEASURED = true;

export const CENTERS: Record<CenterRole, Partial<Record<GyreAttributeKey, number>>> = {
	W: { shotAccuracy: 50.3, shotRange: 42.6, quickRelease: 51.6, jabShot: 50.9, lobShot: 46.0, stillShot: 50.4, passAccuracy: 49.7, wallPass: 49.1, vision: 48.9, catching: 48.1, security: 49.5, groundBall: 50.7, spoutRead: 50.7, speed: 56.3, acceleration: 59.5, lateral: 66.8, stamina: 58.5, orbitStamina: 62.7, recovery: 57.9, workRate: 54.3, reach: 55.2, blockTiming: 57.8, shadowing: 61.0, stripping: 51.6, interception: 52.1, laneReading: 53.2, windowTiming: 50.6, decision: 50.4, composure: 52.7, discipline: 51.9, aggression: 50.0, consistency: 49.9, adaptability: 50.8, strength: 50.2 },
	P: { shotAccuracy: 53.0, shotRange: 47.4, quickRelease: 52.2, jabShot: 52.5, lobShot: 49.9, stillShot: 52.4, passAccuracy: 51.0, wallPass: 49.6, vision: 48.4, catching: 54.4, security: 53.9, groundBall: 53.2, spoutRead: 54.8, speed: 53.1, acceleration: 52.6, lateral: 51.4, stamina: 50.3, orbitStamina: 50.9, recovery: 50.9, workRate: 51.9, reach: 52.0, blockTiming: 52.9, shadowing: 55.3, stripping: 57.7, interception: 57.8, laneReading: 57.4, windowTiming: 51.4, decision: 50.3, composure: 52.8, discipline: 51.0, aggression: 53.4, consistency: 51.4, adaptability: 50.6, strength: 50.7 },
	S: { shotAccuracy: 63.8, shotRange: 61.5, quickRelease: 60.0, jabShot: 59.8, lobShot: 62.5, stillShot: 62.0, passAccuracy: 60.5, wallPass: 57.9, vision: 55.9, catching: 50.7, security: 53.3, groundBall: 50.0, spoutRead: 56.1, speed: 49.4, acceleration: 48.8, lateral: 47.6, stamina: 49.0, orbitStamina: 48.3, recovery: 49.2, workRate: 52.8, reach: 49.8, blockTiming: 55.3, shadowing: 50.6, stripping: 52.7, interception: 53.7, laneReading: 51.9, windowTiming: 62.0, decision: 58.1, composure: 59.4, discipline: 54.6, aggression: 56.5, consistency: 56.9, adaptability: 57.6, strength: 49.2 },
	A: { shotAccuracy: 51.3, shotRange: 54.6, quickRelease: 51.8, jabShot: 54.9, lobShot: 53.1, stillShot: 51.9, passAccuracy: 51.7, wallPass: 51.3, vision: 51.7, catching: 57.0, security: 55.6, groundBall: 57.5, spoutRead: 54.3, speed: 47.7, acceleration: 45.6, lateral: 40.6, stamina: 48.3, orbitStamina: 44.5, recovery: 50.0, workRate: 50.7, reach: 61.1, blockTiming: 51.9, shadowing: 47.8, stripping: 53.2, interception: 53.4, laneReading: 52.3, windowTiming: 53.8, decision: 52.3, composure: 52.2, discipline: 50.6, aggression: 53.1, consistency: 52.4, adaptability: 52.0, strength: 68.1 },
	R: { shotAccuracy: 50.7, shotRange: 47.4, quickRelease: 54.4, jabShot: 50.8, lobShot: 48.9, stillShot: 50.9, passAccuracy: 51.8, wallPass: 52.3, vision: 52.9, catching: 53.7, security: 53.3, groundBall: 55.7, spoutRead: 51.8, speed: 65.8, acceleration: 63.6, lateral: 58.6, stamina: 55.6, orbitStamina: 57.1, recovery: 56.2, workRate: 54.6, reach: 47.8, blockTiming: 48.1, shadowing: 51.4, stripping: 51.4, interception: 50.6, laneReading: 50.4, windowTiming: 52.1, decision: 52.5, composure: 52.1, discipline: 50.4, aggression: 53.6, consistency: 53.1, adaptability: 52.5, strength: 49.4 },
	any: { shotAccuracy: 55.1, shotRange: 51.8, quickRelease: 54.6, jabShot: 54.4, lobShot: 53.3, stillShot: 54.6, passAccuracy: 53.8, wallPass: 52.5, vision: 51.7, catching: 52.7, security: 53.3, groundBall: 52.9, spoutRead: 54.1, speed: 53.5, acceleration: 53.1, lateral: 52.0, stamina: 51.6, orbitStamina: 51.8, recovery: 52.0, workRate: 52.7, reach: 52.5, blockTiming: 53.4, shadowing: 53.2, stripping: 53.9, interception: 54.2, laneReading: 53.5, windowTiming: 54.8, decision: 53.2, composure: 54.5, discipline: 52.0, aggression: 53.8, consistency: 53.2, adaptability: 53.1, strength: 52.5 },
};

export const centerOf = (key: GyreAttributeKey, role: CenterRole = "any"): number =>
	CENTERS[role][key] ?? CENTERS.any[key] ?? 50;
