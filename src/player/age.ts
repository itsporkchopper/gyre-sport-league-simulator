/**
 * Age curves for generation.
 *
 * Athletic attributes peak in the early-to-mid twenties and decline after 28;
 * craft matures later and holds. Applied as additive deltas at generation so
 * the population centre stays at 50 for a prime-age player.
 */

import { ATHLETIC_KEYS, CRAFT_KEYS, type RawKey } from "../attributes/keys";

export const AGE_MIN = 18;
export const AGE_MAX = 36;
export const AGE_MODE = 26;

export const ageDelta = (key: RawKey, age: number): number => {
	if (ATHLETIC_KEYS.includes(key)) {
		if (age < 22) return -0.8 * (22 - age);
		if (age > 28) return -1.2 * (age - 28);
		return 0;
	}
	if (CRAFT_KEYS.includes(key)) {
		if (age < 26) return -1.0 * (26 - age);
		if (age > 32) return -0.7 * (age - 32);
		return 0;
	}
	return 0;
};
