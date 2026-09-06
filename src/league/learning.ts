/**
 * Coaches who grow into a club and learn from a season.
 *
 * Before this module a coach's imprint was the same on his first day as in
 * his fifth year and his playbook never moved: what out-produced the anchor
 * all season was forgotten with the box scores. Familiarity scales the
 * imprint by tenure (a system takes two seasons to install); at the awards
 * phase, before the offseason clears the boxes, every coach moves his
 * play-book emphasis toward the plays that scored above the anchor and the
 * sets that conceded below it, at a rate set by his adaptability, with a
 * little noise on `learn:<season>:<coach>`. Bounded by the same clamps the
 * generator uses, so a coach never learns his way out of the population.
 */

import { PPR_ANCHOR } from "../engine/positional/constants";
import { clamp } from "../attributes/scale";
import { labels } from "../rng/labels";
import { ATTACK_PLAYS, DEFENCE_PLAYS, type PlayId } from "../tactics/playbook";
import { coachOf } from "./coaches";
import { seasonRng } from "./support";
import type { LeagueState } from "./types";

/** Imprint share a coach carries on his first day, and the seasons until it is fully installed. */
export const FAMILIARITY_FLOOR = 0.6;
export const FAMILIARITY_SEASONS = 2;
/** Possessions a play needs in a season before the coach learns from it. */
export const LEARN_MIN_POSS = 40;
/** Log-emphasis moved per point per possession above the anchor at full adaptability, and the noise on it. */
export const LEARN_RATE = 0.5;
export const LEARN_NOISE = 0.04;
export const PLAYBOOK_MIN = 0.6;
export const PLAYBOOK_MAX = 1.6;

/** How much of a coach's system is installed after `tenure` seasons at the club. */
export const familiarity = (tenure: number): number => FAMILIARITY_FLOOR + (1 - FAMILIARITY_FLOOR) * Math.max(0, Math.min(1, tenure / FAMILIARITY_SEASONS));

interface Tally {
	pts: number;
	poss: number;
}

/** Season tallies per club: points by play called and conceded by set, from this season's boxes. */
const seasonTallies = (state: LeagueState): Map<string, Partial<Record<PlayId, Tally>>> => {
	const out = new Map<string, Partial<Record<PlayId, Tally>>>();
	const bump = (teamId: string, id: PlayId, pts: number, poss: number): void => {
		if (poss <= 0) return;
		const tallies = out.get(teamId) ?? {};
		const t = tallies[id] ?? { pts: 0, poss: 0 };
		t.pts += pts;
		t.poss += poss;
		tallies[id] = t;
		out.set(teamId, tallies);
	};
	for (const box of Object.values(state.active?.boxScores ?? {})) {
		for (const [teamId, line] of [
			[box.home, box.homeLine],
			[box.away, box.awayLine],
		] as const) {
			for (const play of ATTACK_PLAYS) bump(teamId, play, line.pointsByPlay[play], line.playsCalled[play]);
			for (const set of DEFENCE_PLAYS) bump(teamId, set, line.pointsConcededBySet[set], line.setsCalled[set]);
		}
	}
	return out;
};

/** Every employed coach learns from the season just played. Call in the awards phase, while the boxes are still active. */
export const learnPlaybooks = (state: LeagueState): void => {
	if (!state.coaches) return;
	const tallies = seasonTallies(state);
	const root = seasonRng(state);
	for (const teamId of state.teamIds) {
		const coach = coachOf(state, teamId);
		const mine = tallies.get(teamId);
		if (!coach || !mine) continue;
		const rng = root.fork(labels.learn(state.season, coach.id));
		const playbook = { ...coach.playbook };
		let changed = false;
		for (const id of [...ATTACK_PLAYS, ...DEFENCE_PLAYS] as PlayId[]) {
			const t = mine[id];
			if (!t || t.poss < LEARN_MIN_POSS) continue;
			const ppr = t.pts / t.poss;
			// Attack plays want points above the anchor; defence sets want points conceded below it.
			const sign = (ATTACK_PLAYS as readonly PlayId[]).includes(id) ? 1 : -1;
			const step = LEARN_RATE * (coach.adaptability / 100) * sign * (ppr - PPR_ANCHOR) + rng.fork(id).gauss(0, LEARN_NOISE);
			const next = Math.round(clamp((playbook[id] ?? 1) * Math.exp(step), PLAYBOOK_MIN, PLAYBOOK_MAX) * 100) / 100;
			if (next !== (playbook[id] ?? 1)) {
				playbook[id] = next;
				changed = true;
			}
		}
		if (changed) coach.playbook = playbook;
	}
};
