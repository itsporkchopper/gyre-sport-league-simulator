/**
 * The derived engine vocabulary.
 *
 * `GyreAttributes` is what the match loop and the tactics layer read. It is
 * a pure projection of the composite seam, so engine internals can add or
 * re-weight keys here without touching the persisted schema or the frozen
 * seam. Two players with identical composites get identical derived
 * attributes; every key is 50 when every composite is 50.
 *
 * The weights here are half of the ownership rule documented in
 * composites.ts: a raw attribute reaches a derived key as (its weight in the
 * composite) x (that composite's weight here), and a derived key that carries
 * an attribute's name must be led by that attribute. Several keys were
 * re-weighted for that reason rather than for meaning - `stripping` leans
 * harder on `lanePlay` and less on `temperament` so raw stripping outweighs
 * raw aggression in it; `interception` gives up some `lanePlay` for
 * `fieldDefence` so raising stripping's share of lanePlay does not hand
 * interception to it; `decision` trades `poise` for `timing`; `wallPass`
 * leans to `passing`; and `security`/`groundBall` take more `handling` for
 * signal even though, as composites.ts explains, they can never outrank
 * `catching` on it.
 */

import { makeComposites, type GyreComposites } from "./composites";
import { blend } from "./scale";

export interface GyreAttributes {
	shotAccuracy: number;
	shotRange: number;
	quickRelease: number;
	jabShot: number;
	lobShot: number;
	stillShot: number;
	passAccuracy: number;
	wallPass: number;
	vision: number;
	catching: number;
	security: number;
	groundBall: number;
	spoutRead: number;
	speed: number;
	acceleration: number;
	lateral: number;
	stamina: number;
	orbitStamina: number;
	recovery: number;
	workRate: number;
	reach: number;
	blockTiming: number;
	shadowing: number;
	stripping: number;
	interception: number;
	laneReading: number;
	windowTiming: number;
	decision: number;
	composure: number;
	discipline: number;
	aggression: number;
	consistency: number;
	adaptability: number;
	strength: number;
	height: number;
}

export type GyreAttributeKey = keyof GyreAttributes;

export const deriveAttributes = (c: GyreComposites): GyreAttributes => ({
	shotAccuracy: c.shooting,
	shotRange: c.range,
	quickRelease: blend([
		[c.timing, 0.5],
		[c.shooting, 0.3],
		[c.pace, 0.2],
	]),
	jabShot: blend([
		[c.shooting, 0.55],
		[c.poise, 0.25],
		[c.frame, 0.2],
	]),
	lobShot: blend([
		[c.range, 0.55],
		[c.shooting, 0.45],
	]),
	stillShot: blend([
		[c.shooting, 0.55],
		[c.poise, 0.35],
		[c.range, 0.1],
	]),
	passAccuracy: blend([
		[c.passing, 0.7],
		[c.timing, 0.3],
	]),
	wallPass: blend([
		[c.passing, 0.6],
		[c.playmaking, 0.4],
	]),
	vision: c.playmaking,
	catching: c.handling,
	security: blend([
		[c.handling, 0.85],
		[c.poise, 0.15],
	]),
	groundBall: blend([
		[c.handling, 0.6],
		[c.pace, 0.2],
		[c.frame, 0.2],
	]),
	spoutRead: blend([
		[c.timing, 0.5],
		[c.lanePlay, 0.3],
		[c.handling, 0.2],
	]),
	speed: c.pace,
	acceleration: blend([
		[c.pace, 0.6],
		[c.lateral, 0.4],
	]),
	lateral: c.lateral,
	stamina: c.conditioning,
	orbitStamina: blend([
		[c.conditioning, 0.5],
		[c.lateral, 0.5],
	]),
	recovery: blend([
		[c.conditioning, 0.6],
		[c.robustness, 0.4],
	]),
	workRate: blend([
		[c.temperament, 0.55],
		[c.conditioning, 0.45],
	]),
	reach: blend([
		[c.frame, 0.6],
		[c.ringDefence, 0.4],
	]),
	blockTiming: blend([
		[c.ringDefence, 0.65],
		[c.timing, 0.35],
	]),
	shadowing: blend([
		[c.fieldDefence, 0.5],
		[c.lateral, 0.3],
		[c.ringDefence, 0.2],
	]),
	stripping: blend([
		[c.lanePlay, 0.78],
		[c.temperament, 0.22],
	]),
	interception: blend([
		[c.lanePlay, 0.4],
		[c.fieldDefence, 0.35],
		[c.timing, 0.25],
	]),
	laneReading: blend([
		[c.lanePlay, 0.5],
		[c.fieldDefence, 0.3],
		[c.playmaking, 0.2],
	]),
	windowTiming: c.timing,
	decision: blend([
		[c.playmaking, 0.45],
		[c.timing, 0.4],
		[c.poise, 0.15],
	]),
	composure: c.poise,
	discipline: 0.7 * c.poise + 0.3 * (100 - c.temperament),
	aggression: c.temperament,
	consistency: c.steadiness,
	adaptability: blend([
		[c.playmaking, 0.5],
		[c.poise, 0.5],
	]),
	strength: c.frame,
	height: c.frame,
});

export const GYRE_ATTRIBUTE_KEYS = Object.keys(deriveAttributes(makeComposites(50))) as GyreAttributeKey[];
