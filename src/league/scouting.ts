/**
 * League-level scouting: an opponent's tendencies read from its box scores.
 *
 * The engine's adaptive plan reads the opponent's attributes through noise;
 * it never knew what the opponent had actually been doing. This folds the
 * last few box scores of a club into a `ScoutingReport` (two-point share,
 * press rate, shelf and leading-edge shares, pace) that travels through the
 * seam as `coach.scouting`. RNG-free; a club with no matches yet reports
 * nothing and the plan falls back to the attribute read alone.
 */

import type { ScoutingReport } from "../tactics/coach";
import type { TeamStatLine } from "../stats/types";
import { boxScore, recentFor } from "./queries";
import type { LeagueState } from "./types";

export const SCOUT_MATCHES = 6;

const lineOf = (state: LeagueState, fixtureId: string, teamId: string): TeamStatLine | undefined => {
	const box = boxScore(state, fixtureId);
	if (!box) return undefined;
	return box.home === teamId ? box.homeLine : box.away === teamId ? box.awayLine : undefined;
};

/** Mean possessions per team per match across every box this season, or the prior. */
const leaguePace = (state: LeagueState): number => {
	const boxes = Object.values(state.active?.boxScores ?? {});
	if (boxes.length === 0) return 0;
	let sum = 0;
	for (const b of boxes) sum += (b.homeLine.possessions + b.awayLine.possessions) / 2;
	return sum / boxes.length;
};

export const scoutingReportOf = (state: LeagueState, teamId: string, matches = SCOUT_MATCHES): ScoutingReport | undefined => {
	const recent = recentFor(state, teamId, matches);
	const lines = recent.map((b) => lineOf(state, b.fixtureId, teamId)).filter((l): l is TeamStatLine => !!l);
	if (lines.length === 0) return undefined;
	let shots = 0;
	let shots2 = 0;
	let leading = 0;
	let contested = 0;
	let oppScores = 0;
	let possessions = 0;
	for (const l of lines) {
		shots += l.shots;
		shots2 += l.shots2;
		leading += l.shotsLeading;
		contested += l.spoutsContested;
		oppScores += l.oppScores;
		possessions += l.possessions;
	}
	const pace = leaguePace(state);
	const r2 = (x: number): number => Math.round(x * 100) / 100;
	return {
		matches: lines.length,
		twoShare: r2(shots > 0 ? shots2 / shots : 0.5),
		pressRate: r2(oppScores > 0 ? Math.min(1, contested / oppScores) : 0),
		shelfShare: r2(shots > 0 ? shots2 / shots : 0.5),
		leadingShare: r2(shots > 0 ? leading / shots : 0.5),
		pace: r2(pace > 0 ? possessions / lines.length / pace : 1),
	};
};
