/**
 * Age curves for generation and for year-on-year development.
 *
 * Athletic attributes peak in the early-to-mid twenties and decline after 28;
 * craft matures later and holds; the hybrids -- technique with an athletic
 * component -- sit between the two. Applied as additive deltas at generation so
 * the population centre stays at 50 for a prime-age player, and read again by
 * `league/development.ts` as the year-on-year slope of the same curve, so a
 * generated 30-year-old and a developed one agree.
 *
 * EVERY rated attribute names its curve. The first draft tested membership of
 * two lists and returned 0 for anything in neither, which silently left THIRTEEN
 * of the twenty-seven attributes -- catching, blocking, shadowing, stripping,
 * anticipation, positioning, groundBall, ballSecurity, throwPower, durability,
 * consistency, aggression, workRate -- perfectly flat from 18 to 36, at
 * generation and in development alike. An 18-year-old and a 36-year-old had the
 * same expected positioning, and because `durability` was among them, age had
 * no effect at all on injury risk. A `Record<RawKey, AgeCurve>` cannot be
 * incomplete: a new attribute does not compile until it names a curve.
 */

import { AGE_CURVE, type AgeCurve, type RawKey } from "../attributes/keys";

export const AGE_MIN = 18;
export const AGE_MAX = 36;
export const AGE_MODE = 26;

/**
 * `rise` points a year below `riseTo`, flat to `holdTo`, `fall` points a year
 * after it. The athletic and craft numbers are the original ones, unchanged.
 */
export type { AgeCurve };

export const AGE_SHAPES: Readonly<Record<AgeCurve, { riseTo: number; holdTo: number; rise: number; fall: number }>> = {
	/** Raw physical output: arrives early, goes first. */
	athletic: { riseTo: 22, holdTo: 28, rise: 0.8, fall: 1.2 },
	/** Technique with a physical component: matures a little later, fades gently. */
	hybrid: { riseTo: 24, holdTo: 30, rise: 0.9, fall: 0.9 },
	/** Reading the game: slow to arrive, holds deep into the thirties. */
	craft: { riseTo: 26, holdTo: 32, rise: 1.0, fall: 0.7 },
	/** Temperament, not capability: a player does not get more or less willing with age. */
	flat: { riseTo: 0, holdTo: AGE_MAX + 1, rise: 0, fall: 0 },
};

export const ageDelta = (key: RawKey, age: number): number => {
	const s = AGE_SHAPES[AGE_CURVE[key]];
	if (age < s.riseTo) return -s.rise * (s.riseTo - age);
	if (age > s.holdTo) return -s.fall * (age - s.holdTo);
	return 0;
};
