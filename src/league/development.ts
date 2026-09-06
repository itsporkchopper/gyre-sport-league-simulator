/**
 * Year-on-year development, and when a career ends.
 *
 * The generator applies an age curve once at creation; nothing moved a
 * player afterwards. Development is the year-on-year slope of that same
 * curve (so a generated 30-year-old and a developed one agree), plus a
 * hidden growth scalar that tapers to zero by 27 and is shared out by age
 * class -- craft moves most, temperament not at all -- plus noise, all under
 * the same soft ceiling the generator applies, so a developing player cannot
 * walk past a cap the population he is measured against cannot cross.
 *
 * Retirement is a hazard by age with bonuses for low value and for going
 * unsigned past thirty. Attributes and depth charts are derived, so nothing
 * else needs updating.
 */

import { AGE_CURVE, ATTRIBUTE_KEYS, softCapRating, type RawKey } from "../attributes/keys";
import { ageDelta } from "../player/age";
import type { Player } from "../player/types";
import type { Rng } from "../rng/Rng";
import {
	DEV_NOISE_SD,
	GROWTH_BY_CURVE,
	GROWTH_END_AGE,
	GROWTH_GAIN,
	GROWTH_START_AGE,
	RATING_CEIL,
	RATING_FLOOR,
	RETIRE_HAZARD,
	RETIRE_LOW_VALUE_BONUS,
	RETIRE_LOW_VALUE_LINE,
	RETIRE_UNSIGNED_MARGINAL,
	RETIRE_UNSIGNED_VALUE_LINE,
	RETIRE_UNSIGNED_OVER_30,
} from "./constants";
import type { PlayerCareer } from "./types";

/** The generation curve's step from `age` to `age + 1`. */
export const expectedDelta = (key: RawKey, age: number): number => ageDelta(key, age + 1) - ageDelta(key, age);

/** The season's growth for a player, before it is shared out by age class. */
export const growthBoost = (growth: number, age: number): number =>
	GROWTH_GAIN * growth * Math.max(0, GROWTH_END_AGE - age) / (GROWTH_END_AGE - GROWTH_START_AGE);

/** That growth as this attribute receives it: craft moves most, temperament not at all. */
export const growthFor = (key: RawKey, growth: number, age: number): number => growthBoost(growth, age) * GROWTH_BY_CURVE[AGE_CURVE[key]];

const round1 = (x: number): number => Math.round(x * 10) / 10;

/** Mutates `player` (age + 1, ratings) and stamps `career.lastDeveloped`. */
export const developPlayer = (rng: Rng, player: Player, career: PlayerCareer, season: number): void => {
	const age = player.age;
	for (const key of ATTRIBUTE_KEYS) {
		const next = player.raw[key] + expectedDelta(key, age) + growthFor(key, career.growth, age) + rng.gauss(0, DEV_NOISE_SD);
		// The SAME soft ceiling generation applies. Without it a developing player
		// walked past a cap the population he is measured against cannot cross.
		player.raw[key] = round1(Math.max(RATING_FLOOR, Math.min(RATING_CEIL, softCapRating(next))));
	}
	player.age = age + 1;
	career.lastDeveloped = season;
};

export const retirementHazard = (age: number, value: number, unsigned: boolean): number => {
	const first = RETIRE_HAZARD[0]!;
	if (age < first[0]) return unsigned && value < RETIRE_UNSIGNED_VALUE_LINE ? RETIRE_UNSIGNED_MARGINAL : 0;
	let h = RETIRE_HAZARD[RETIRE_HAZARD.length - 1]![1];
	for (let i = 0; i < RETIRE_HAZARD.length - 1; i++) {
		const [a0, h0] = RETIRE_HAZARD[i]!;
		const [a1, h1] = RETIRE_HAZARD[i + 1]!;
		if (age >= a0 && age < a1) {
			h = h0 + ((age - a0) / (a1 - a0)) * (h1 - h0);
			break;
		}
	}
	if (value < RETIRE_LOW_VALUE_LINE) h += RETIRE_LOW_VALUE_BONUS * ((RETIRE_LOW_VALUE_LINE - value) / 10);
	if (unsigned && age > 30) h += RETIRE_UNSIGNED_OVER_30;
	return Math.max(0, Math.min(1, h));
};
