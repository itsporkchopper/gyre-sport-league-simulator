/**
 * Fatigue.
 *
 * Before this module a tired Warden orbited as fast as a fresh one and the
 * TDD's orbit-load statistic (12.2) had nothing to drive. Fatigue accrues
 * with movement intensity and, for the band holder inside the Ring, with the
 * angular distance orbited; it recovers on the bench and partially at the
 * Turn break. Every effect is the identity at fatigue 0 so only the accrual
 * term needs a population centre.
 */

import { centerOf } from "../attributes/centers";
import type { GyreAttributes } from "../attributes/derive";
import { z50 } from "../attributes/scale";

export const SPRINT_SPEED_REF = 7.5;
/** Fatigue per second at full sprint. */
export const BASE_RATE = 1 / 420;
export const STAMINA_GAIN = 0.35;
/** Fatigue per revolution orbited as Warden. */
export const ORBIT_COST = 0.012;
export const ORBIT_GAIN = 0.45;
export const REC_RATE = 1 / 150;
export const F_OUT = 0.3;
export const F_MIST = 0.5;
export const F_SPD = 0.25;
export const F_REACH = 0.35;

export interface FatigueEffects {
	outputMult: number;
	mistakeGain: number;
	speedCap: number;
	reachMult: number;
}

export const accrueMovement = (fatigue: number, dt: number, speedMps: number, attrs: GyreAttributes): number => {
	const intensity = Math.min(1, (speedMps / SPRINT_SPEED_REF) ** 2);
	const gain = 1 - STAMINA_GAIN * z50(attrs.stamina, centerOf("stamina"));
	return Math.min(1, fatigue + dt * BASE_RATE * intensity * gain);
};

export const accrueOrbit = (fatigue: number, deltaHeadingDeg: number, attrs: GyreAttributes): number => {
	const revs = Math.abs(deltaHeadingDeg) / 360;
	const gain = 1 - ORBIT_GAIN * z50(attrs.orbitStamina, centerOf("orbitStamina", "W"));
	return Math.min(1, fatigue + revs * ORBIT_COST * gain);
};

export const recoverBench = (fatigue: number, dt: number, attrs: GyreAttributes): number =>
	Math.max(0, fatigue - dt * REC_RATE * (0.4 + 1.2 * (attrs.recovery / 100)));

export const recoverTurnBreak = (fatigue: number, attrs: GyreAttributes): number =>
	Math.max(0, fatigue * Math.max(0.1, 0.35 - 0.5 * z50(attrs.recovery, centerOf("recovery"))));

export const fatigueEffects = (fatigue: number): FatigueEffects => {
	const f = Math.max(0, Math.min(1, fatigue));
	return {
		outputMult: 1 - F_OUT * f * f,
		mistakeGain: 1 + F_MIST * f * f,
		speedCap: 1 - F_SPD * f,
		reachMult: 1 - F_REACH * f,
	};
};
