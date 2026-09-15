/**
 * Shared scale helpers.
 *
 * Every lever in the engine that turns a rating into an effect goes through
 * `z50` against a MEASURED centre and, for talent-to-outcome levers, through
 * `talentSwing`, so talent respect is one global knob instead of thirty local
 * ones. A blend of ratings that all sit at the centre returns exactly the
 * centre; that identity is what the composite and derived tests pin.
 */

export const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

export const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);

/** Normalised weighted mean: weights need not sum to one. */
export const blend = (terms: ReadonlyArray<readonly [value: number, weight: number]>): number => {
	let sum = 0;
	let wsum = 0;
	for (const [v, w] of terms) {
		sum += v * w;
		wsum += w;
	}
	return wsum === 0 ? 0 : sum / wsum;
};

/** Rating expressed as a fraction of the 0-100 half-scale from a centre: +1 at centre + 50. */
export const z50 = (rating: number, center: number): number => (rating - center) / 50;

/**
 * The intended single talent-to-outcome scalar: calibration would tune
 * TALENT_RESPECT so a one-sd roster gap wins the target share of matches,
 * per-lever `gain` values setting the shape and this the level.
 *
 * It does not currently do that. Nothing in `src/` calls `talentSwing`, so
 * nothing reads TALENT_RESPECT either - every lever in the engine hand-rolls
 * `gain * z50(attr, centerOf(key, role))` instead. The knob is therefore
 * inert, and the `stronger roster win share` band is held by the individual
 * gains rather than by anything global. Do not reach for this constant
 * expecting it to move talent respect; wiring it would mean routing roughly
 * thirty call sites through `talentSwing`, which moves the golden.
 */
export const TALENT_RESPECT = 1.0;

export const talentSwing = (attr: number, center: number, gain: number): number => TALENT_RESPECT * gain * z50(attr, center);

export const remapClamped = (v: number, inLo: number, inHi: number, outLo: number, outHi: number): number => {
	if (inHi === inLo) return outLo;
	const t = clamp01((v - inLo) / (inHi - inLo));
	return outLo + (outHi - outLo) * t;
};

export const sigmoid = (x: number): number => 1 / (1 + Math.exp(-x));

export const mean = (xs: readonly number[]): number => (xs.length === 0 ? 0 : xs.reduce((s, x) => s + x, 0) / xs.length);
