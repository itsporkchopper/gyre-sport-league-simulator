/**
 * Night form: a per-match execution offset drawn once on its own fork and
 * re-centred against the minutes-weighted team mean, so a team's night sums
 * to zero. It buys within-team spread (who is on tonight) without adding
 * margin variance that would otherwise land straight on the scoreboard.
 * Presence-gated: absent, `nightFormOf` returns 0 for everyone.
 */

import type { GyreAttributes } from "../attributes/derive";
import type { Rng } from "../rng/Rng";

export const NF_SD_HI = 0.045;
export const NF_SD_LO = 0.012;
export const NF_MAX = 0.09;

export type NightForm = Map<string, number>;

export const rollNightForm = (
	rng: Rng,
	players: ReadonlyArray<{ id: string; attrs: GyreAttributes; minutesTarget: number }>,
): NightForm => {
	const raw = new Map<string, number>();
	for (const p of players) {
		const t = Math.max(0, Math.min(1, (p.attrs.consistency - 30) / 50));
		const sd = NF_SD_HI + (NF_SD_LO - NF_SD_HI) * t;
		raw.set(p.id, Math.max(-NF_MAX, Math.min(NF_MAX, rng.gauss(0, sd))));
	}
	let wsum = 0;
	let sum = 0;
	for (const p of players) {
		wsum += p.minutesTarget;
		sum += (raw.get(p.id) ?? 0) * p.minutesTarget;
	}
	const meanForm = wsum > 0 ? sum / wsum : 0;
	const out: NightForm = new Map();
	for (const p of players) out.set(p.id, (raw.get(p.id) ?? 0) - meanForm);
	return out;
};

export const nightFormOf = (form: NightForm | undefined, playerId: string): number => form?.get(playerId) ?? 0;
