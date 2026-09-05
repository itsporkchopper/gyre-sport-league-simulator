/**
 * Syllable names. Drawn on their own fork so changing the name generator
 * never shifts a player's ratings.
 */

import type { Rng } from "../rng/Rng";

const ONSETS = ["k", "t", "m", "r", "s", "l", "n", "v", "d", "b", "h", "j", "p", "f", "g", "z", "th", "sh", "br", "kr"];
const NUCLEI = ["a", "e", "i", "o", "u", "ai", "ei", "ou", "ia", "ae"];
const CODAS = ["", "", "n", "r", "l", "s", "t", "k", "m", "d", "sh", "th"];

const syllable = (rng: Rng): string => rng.pick(ONSETS) + rng.pick(NUCLEI) + rng.pick(CODAS);

const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

export const syllableName = (rng: Rng): string => {
	const first = cap(syllable(rng) + (rng.chance(0.5) ? syllable(rng) : ""));
	const last = cap(syllable(rng) + syllable(rng));
	return `${first} ${last}`;
};
