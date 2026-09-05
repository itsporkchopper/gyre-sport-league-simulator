/**
 * Fixture list generation.
 *
 * Nothing above a single match existed before this module: the calibration
 * harness drew random pairings and the demo played one night. A season needs
 * every club to meet every other a fixed number of times, once at each venue
 * per pair of meetings, with each club playing at most once per matchday and
 * home and away alternating as evenly as the circle method allows. The
 * generator is RNG-free except for the matchday shuffle, which draws on the
 * fork it is handed so two leagues with the same seed get the same calendar.
 */

import type { Rng } from "../rng/Rng";

export interface Fixture {
	/** `s<season>:m<matchday>:<home>-<away>`; also the fork label of the match. */
	id: string;
	season: number;
	/** 1-based matchday index; every club plays at most once per matchday. */
	matchday: number;
	home: string;
	away: string;
}

export interface ScheduleOptions {
	season: number;
	teamIds: readonly string[];
	/** Meetings per pair of clubs; even numbers split home and away exactly. Default 2. */
	roundsPerOpponent?: number;
}

/**
 * Circle-method single round robin over n (even) teams: n - 1 rounds, each a
 * perfect matching. Home advantage in round r alternates by seat so a club is
 * home roughly half the time; the second leg swaps venues.
 */
const singleRoundRobin = (ids: readonly string[]): [string, string][][] => {
	const n = ids.length;
	const seats = [...ids];
	const rounds: [string, string][][] = [];
	for (let r = 0; r < n - 1; r++) {
		const round: [string, string][] = [];
		for (let i = 0; i < n / 2; i++) {
			const a = seats[i]!;
			const b = seats[n - 1 - i]!;
			// The fixed seat (i = 0) would otherwise always be home: alternate it by round.
			const aHome = i === 0 ? r % 2 === 0 : i % 2 === 0;
			round.push(aHome ? [a, b] : [b, a]);
		}
		rounds.push(round);
		// Rotate every seat but the first.
		const last = seats.pop()!;
		seats.splice(1, 0, last);
	}
	return rounds;
};

export const generateSchedule = (rng: Rng, opts: ScheduleOptions): Fixture[] => {
	const ids = [...opts.teamIds].sort();
	if (ids.length < 2) throw new Error("generateSchedule needs at least two teams");
	const withBye = ids.length % 2 === 1 ? [...ids, ""] : ids;
	const legs = opts.roundsPerOpponent ?? 2;
	const base = singleRoundRobin(withBye);
	const allRounds: [string, string][][] = [];
	for (let leg = 0; leg < legs; leg++) {
		// Shuffle round order within each leg so the calendar differs by seed
		// while every leg remains a complete round robin.
		const order = rng.shuffle(base.map((_, i) => i));
		for (const i of order) {
			const round = base[i]!;
			allRounds.push(leg % 2 === 0 ? round : round.map(([h, a]) => [a, h] as [string, string]));
		}
	}
	const out: Fixture[] = [];
	allRounds.forEach((round, mi) => {
		const matchday = mi + 1;
		for (const [home, away] of round) {
			if (home === "" || away === "") continue;
			out.push({ id: `s${opts.season}:m${matchday}:${home}-${away}`, season: opts.season, matchday, home, away });
		}
	});
	return out;
};

export const matchdayCount = (fixtures: readonly Fixture[]): number => fixtures.reduce((m, f) => Math.max(m, f.matchday), 0);

export const fixturesOn = (fixtures: readonly Fixture[], matchday: number): Fixture[] => fixtures.filter((f) => f.matchday === matchday);
