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
		[r.vision, 0.3],
		[r.throwTouch, 0.2],
		[r.wallPass, 0.15],
	]),
	handling: blend([
		[r.catching, 0.45],
		[r.ballSecurity, 0.35],
		[r.groundBall, 0.2],
	]),
	pace: blend([
		[r.speed, 0.4],
		[r.acceleration, 0.4],
		[r.agility, 0.2],
	]),
	lateral: blend([
		[r.agility, 0.6],
		[r.acceleration, 0.2],
		[r.orbitEndurance, 0.2],
	]),
	conditioning: blend([
		[r.endurance, 0.6],
		[r.orbitEndurance, 0.25],
		[r.workRate, 0.15],
	]),
	ringDefence: blend([
		[r.blocking, 0.4],
		[r.shadowing, 0.35],
		[r.positioning, 0.15],
		[r.agility, 0.1],
	]),
	lanePlay: blend([
		[r.anticipation, 0.5],
		[r.stripping, 0.3],
		[r.positioning, 0.2],
	]),
	fieldDefence: blend([
		[r.shadowing, 0.4],
		[r.positioning, 0.4],
		[r.anticipation, 0.2],
	]),
	timing: blend([
		[r.windowReading, 0.6],
		[r.decision, 0.2],
		[r.composure, 0.2],
	]),
	playmaking: blend([
		[r.vision, 0.5],
		[r.decision, 0.35],
		[r.wallPass, 0.15],
	]),
	poise: blend([
		[r.composure, 0.6],
		[r.discipline, 0.4],
	]),
	temperament: blend([
		[r.aggression, 0.6],
		[r.workRate, 0.4],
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
