/**
 * The composite seam: the ONLY sanctioned engine input.
 *
 * Seventeen frozen keys, value-only and JSON-serialisable. Each is a
 * normalised blend of raw attributes so that a player with every raw rating
 * at 50 has every composite at 50 exactly. The engine, the tactics layer and
 * the renderer all read `GyreComposites` (through derive.ts); none of them
 * ever sees `RawRatings`, so the persisted schema and the engine vocabulary
 * can evolve independently.
 *
 * Match-time modifiers (form, knocks) apply here multiplicatively and never
 * write back to the raw ratings.
 *
 * THE OWNERSHIP RULE. A raw attribute's weight reaches a derived key as the
 * product of its weight here and that key's weight in derive.ts. The blends
 * were first written for meaning alone, and the products came out wrong: raw
 * `aggression` put 0.24 into derived `stripping` while raw `stripping` put
 * only 0.18, so the number the engine calls stripping was mostly aggression.
 * The same held for `anticipation` over `stripping` (0.30), `vision` over
 * `wallPass` (0.40) and `decision` (0.25), `endurance` and `agility` over
 * `orbitStamina` (0.30 each), `aggression` and `endurance` over `workRate`
 * (0.30 each), and `windowReading` tying `blocking` on `blockTiming`. An
 * attribute that moves someone else's key still moves the match, which is
 * why the wiring probe reported these as OFF-CHANNEL rather than dead - the
 * rating sheet was lying about which attribute was doing the work.
 *
 * The rule these weights now satisfy: for every derived key that carries a
 * raw attribute's NAME, that attribute must be the largest single raw
 * contributor to it. `probe:attributes` is the check.
 *
 * Three exceptions are structural and cannot be fixed by any choice of
 * weights while the key sets stay frozen. `catching`, `ballSecurity` and
 * `groundBall` reach the engine only through `handling`, so each one's weight
 * into derived `catching`, `security` and `groundBall` is the same number
 * scaled by that key's handling share - whichever of the three leads
 * `handling` therefore leads all three keys, and catching leads because
 * receiving is the commonest thing a Gyre player does. `composure` and
 * `discipline` are the same pair inside `poise`. For those, the engine
 * separates the attributes by which lever reads which derived key and how
 * hard, not by the seam; see the gains in engine/positional/constants.ts.
 */

import { HEIGHT_MEAN_CM, HEIGHT_SD_CM, type Anthro, type RawRatings } from "./keys";
import { blend, clamp } from "./scale";

export const GYRE_COMPOSITE_KEYS = [
	"shooting",
	"range",
	"passing",
	"handling",
	"pace",
	"lateral",
	"conditioning",
	"ringDefence",
	"lanePlay",
	"fieldDefence",
	"timing",
	"playmaking",
	"poise",
	"temperament",
	"steadiness",
	"frame",
	"robustness",
] as const;

export type GyreCompositeKey = (typeof GYRE_COMPOSITE_KEYS)[number];
export type GyreComposites = Record<GyreCompositeKey, number>;

export interface MatchModifiers {
	/** -1..+1 short-term form; scales every composite by (1 + FORM_GAIN * form). */
	form?: number;
	/** Multiplicative knock penalties on specific composites. */
	knocks?: Partial<Record<GyreCompositeKey, number>>;
}

export const FORM_GAIN = 0.04;

/** Height as a 0-100 rating around the population centre. */
export const heightZ = (heightCm: number): number => clamp(50 + 12 * ((heightCm - HEIGHT_MEAN_CM) / HEIGHT_SD_CM), 0, 100);

const compose = (r: RawRatings, anthro: Anthro): GyreComposites => ({
	shooting: blend([
		[r.throwAccuracy, 0.5],
		[r.throwTouch, 0.3],
		[r.windowReading, 0.2],
	]),
	range: blend([
		[r.throwPower, 0.6],
		[r.throwAccuracy, 0.25],
		[r.throwTouch, 0.15],
	]),
	passing: blend([
		[r.throwAccuracy, 0.35],
		[r.wallPass, 0.3],
		[r.vision, 0.2],
		[r.throwTouch, 0.15],
	]),
	handling: blend([
		[r.catching, 0.45],
		[r.ballSecurity, 0.35],
		[r.groundBall, 0.2],
	]),
	pace: blend([
		[r.speed, 0.44],
		[r.acceleration, 0.38],
		[r.agility, 0.18],
	]),
	lateral: blend([
		[r.agility, 0.44],
		[r.orbitEndurance, 0.38],
		[r.acceleration, 0.18],
	]),
	conditioning: blend([
		[r.endurance, 0.55],
		[r.orbitEndurance, 0.25],
		[r.workRate, 0.2],
	]),
	ringDefence: blend([
		[r.blocking, 0.45],
		[r.shadowing, 0.32],
		[r.positioning, 0.13],
		[r.agility, 0.1],
	]),
	lanePlay: blend([
		[r.stripping, 0.48],
		[r.anticipation, 0.4],
		[r.positioning, 0.12],
	]),
	fieldDefence: blend([
		[r.shadowing, 0.38],
		[r.positioning, 0.32],
		[r.anticipation, 0.3],
	]),
	timing: blend([
		[r.windowReading, 0.55],
		[r.decision, 0.3],
		[r.composure, 0.15],
	]),
	playmaking: blend([
		[r.vision, 0.38],
		[r.decision, 0.32],
		[r.wallPass, 0.3],
	]),
	poise: blend([
		[r.composure, 0.6],
		[r.discipline, 0.4],
	]),
	temperament: blend([
		[r.aggression, 0.55],
		[r.workRate, 0.45],
	]),
	steadiness: blend([
		[r.consistency, 0.8],
		[r.composure, 0.2],
	]),
	frame: blend([
		[heightZ(anthro.heightCm), 0.6],
		[r.strength, 0.4],
	]),
	robustness: r.durability,
});

/**
 * Resolve the seam from raw ratings. `mods` undefined or `{}` is byte-identical
 * to the unmodified blend (presence-gated).
 */
export const resolveComposites = (raw: RawRatings, anthro: Anthro, mods?: MatchModifiers): GyreComposites => {
	const c = compose(raw, anthro);
	if (!mods) return c;
	const formMult = mods.form !== undefined ? 1 + FORM_GAIN * clamp(mods.form, -1, 1) : 1;
	for (const k of GYRE_COMPOSITE_KEYS) {
		const knock = mods.knocks?.[k] ?? 1;
		c[k] = clamp(c[k] * formMult * knock, 0, 100);
	}
	return c;
};

export const makeComposites = (fill: number): GyreComposites => {
	const out = {} as GyreComposites;
	for (const k of GYRE_COMPOSITE_KEYS) out[k] = fill;
	return out;
};
