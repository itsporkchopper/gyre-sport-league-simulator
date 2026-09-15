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

/** Measured over 60 generated teams (seed "centers"), starting sevens; regenerate with `node --run probe:centers`. */
export const CENTERS_MEASURED = true;

export const CENTERS: Record<CenterRole, Partial<Record<GyreAttributeKey, number>>> = {
	W: { shotAccuracy: 49.6, shotRange: 41.7, quickRelease: 51.1, jabShot: 50.8, lobShot: 45.3, stillShot: 50.0, passAccuracy: 49.1, wallPass: 48.6, vision: 48.6, catching: 49.0, security: 49.6, groundBall: 50.7, spoutRead: 50.7, speed: 55.4, acceleration: 60.0, lateral: 66.9, stamina: 58.2, orbitStamina: 62.6, recovery: 57.7, workRate: 53.9, reach: 56.0, blockTiming: 58.6, shadowing: 61.2, stripping: 52.2, interception: 53.6, laneReading: 53.1, windowTiming: 50.3, decision: 49.9, composure: 52.9, discipline: 51.9, aggression: 50.4, consistency: 50.0, adaptability: 50.7, strength: 51.3, height: 51.3 },
	P: { shotAccuracy: 53.2, shotRange: 47.0, quickRelease: 52.0, jabShot: 52.6, lobShot: 49.8, stillShot: 52.5, passAccuracy: 51.1, wallPass: 50.1, vision: 48.5, catching: 53.5, security: 53.4, groundBall: 52.8, spoutRead: 54.4, speed: 52.7, acceleration: 52.3, lateral: 51.5, stamina: 50.6, orbitStamina: 51.1, recovery: 51.1, workRate: 52.0, reach: 52.0, blockTiming: 53.0, shadowing: 55.8, stripping: 59.0, interception: 57.7, laneReading: 57.7, windowTiming: 51.0, decision: 50.1, composure: 52.8, discipline: 51.1, aggression: 53.1, consistency: 51.5, adaptability: 50.7, strength: 50.6, height: 50.6 },
	S: { shotAccuracy: 63.4, shotRange: 61.2, quickRelease: 59.7, jabShot: 59.6, lobShot: 62.2, stillShot: 61.9, passAccuracy: 60.4, wallPass: 58.5, vision: 56.4, catching: 50.7, security: 52.0, groundBall: 50.0, spoutRead: 55.6, speed: 48.8, acceleration: 48.0, lateral: 46.8, stamina: 49.2, orbitStamina: 48.0, recovery: 49.2, workRate: 53.5, reach: 49.8, blockTiming: 54.6, shadowing: 50.4, stripping: 50.5, interception: 53.3, laneReading: 51.4, windowTiming: 61.8, decision: 59.1, composure: 59.6, discipline: 54.6, aggression: 56.9, consistency: 57.2, adaptability: 58.0, strength: 49.3, height: 49.3 },
	A: { shotAccuracy: 51.7, shotRange: 54.5, quickRelease: 52.6, jabShot: 55.3, lobShot: 53.2, stillShot: 52.4, passAccuracy: 52.6, wallPass: 52.0, vision: 52.6, catching: 56.4, security: 55.9, groundBall: 57.1, spoutRead: 54.5, speed: 48.4, acceleration: 45.7, lateral: 41.5, stamina: 49.1, orbitStamina: 45.3, recovery: 50.6, workRate: 51.8, reach: 61.3, blockTiming: 52.6, shadowing: 48.9, stripping: 53.0, interception: 53.1, laneReading: 52.6, windowTiming: 54.8, decision: 53.5, composure: 53.0, discipline: 50.9, aggression: 54.0, consistency: 53.1, adaptability: 52.8, strength: 67.9, height: 67.9 },
	R: { shotAccuracy: 51.9, shotRange: 48.6, quickRelease: 54.2, jabShot: 50.6, lobShot: 50.1, stillShot: 51.1, passAccuracy: 53.3, wallPass: 54.1, vision: 53.8, catching: 55.1, security: 54.4, groundBall: 55.7, spoutRead: 51.6, speed: 65.9, acceleration: 62.7, lateral: 57.9, stamina: 54.7, orbitStamina: 56.3, recovery: 55.2, workRate: 53.3, reach: 46.1, blockTiming: 46.8, shadowing: 51.3, stripping: 50.8, interception: 50.4, laneReading: 50.9, windowTiming: 51.0, decision: 52.2, composure: 50.5, discipline: 49.7, aggression: 52.2, consistency: 51.7, adaptability: 52.2, strength: 47.2, height: 47.2 },
	any: { shotAccuracy: 55.2, shotRange: 51.6, quickRelease: 54.5, jabShot: 54.4, lobShot: 53.2, stillShot: 54.6, passAccuracy: 54.0, wallPass: 53.1, vision: 52.1, catching: 52.7, security: 52.9, groundBall: 52.7, spoutRead: 53.8, speed: 53.3, acceleration: 52.7, lateral: 51.9, stamina: 51.7, orbitStamina: 51.8, recovery: 52.0, workRate: 52.8, reach: 52.4, blockTiming: 53.3, shadowing: 53.4, stripping: 53.6, interception: 54.1, laneReading: 53.6, windowTiming: 54.5, decision: 53.4, composure: 54.5, discipline: 52.0, aggression: 53.8, consistency: 53.2, adaptability: 53.3, strength: 52.3, height: 52.3 },
};

export const centerOf = (key: GyreAttributeKey, role: CenterRole = "any"): number =>
	CENTERS[role][key] ?? CENTERS.any[key] ?? 50;
