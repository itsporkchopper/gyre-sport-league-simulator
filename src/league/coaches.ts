/**
 * Coaches in the league: hiring, the hot seat, and the candidate pool.
 *
 * The engine's `CoachIdentity` is a per-match input; this module gives it a
 * career. Every club is hired a coach at creation; after each season a
 * coach is judged on wins against what the roster's strength rank said to
 * expect, with patience set by the owner's ambition. A dismissed CPU club
 * hires the best fit for its window from a pool minted each offseason on
 * the season's fork; the human club sees the same pool and hires when it
 * chooses. Absent `coaches`, nothing here runs and the personnel profile
 * coaches every match, as before.
 */

import type { Rng } from "../rng/Rng";
import { labels } from "../rng/labels";
import { generateCoach } from "../tactics/coach";
import { COACH_PATIENCE, COACH_POOL_SIZE, COACH_UNDERPERFORM_SHARE, EXPECTED_WIN_HI, EXPECTED_WIN_LO } from "./constants";
import { frontOfficeOf, strengthShares } from "./frontOffice";
import { pushNews, pushTransaction, seasonRng } from "./support";
import type { FrontOffice, LeagueCoach, LeagueState } from "./types";

export const coachOf = (state: LeagueState, teamId: string): LeagueCoach | undefined => {
	const id = state.teams[teamId]?.coachId;
	return id ? state.coaches?.[id] : undefined;
};

export const mintCoach = (state: LeagueState, rng: Rng, id: string, season: number): LeagueCoach => {
	const coach: LeagueCoach = { ...generateCoach(rng.fork(labels.genCoach(id)), id), hired: season, record: [] };
	state.coaches ??= {};
	state.coaches[id] = coach;
	return coach;
};

/** How well a coach suits a front office's window: contenders want readers, rebuilders want teachers who rotate. */
export const coachFit = (coach: LeagueCoach, fo: FrontOffice): number => {
	const base = coach.adaptability / 100 + coach.scouting;
	switch (fo.window) {
		case "contend":
			return base + 0.6 * coach.imprint + 0.4 * (1 - Math.abs(coach.risk - fo.risk));
		case "rebuild":
			return base + 0.6 * coach.rotation + 0.3 * coach.discipline;
		default:
			return base + 0.3 * coach.rotation + 0.3 * coach.imprint;
	}
};

export const hireCoach = (state: LeagueState, teamId: string, coachId: string, season: number): void => {
	const coach = state.coaches?.[coachId];
	if (!coach) throw new Error(`hireCoach: unknown coach ${coachId}`);
	const team = state.teams[teamId]!;
	if (team.coachId) {
		const old = state.coaches![team.coachId]!;
		delete old.teamId;
	}
	coach.teamId = teamId;
	coach.hired = season;
	team.coachId = coachId;
	if (state.coachPool) state.coachPool = state.coachPool.filter((id) => id !== coachId);
	pushTransaction(state, { kind: "coach", season, teamId, coachId, action: "hired" });
	pushNews(state, { importance: "medium", category: "staff", text: `${team.abbrev} appoint ${coach.name} as head coach.`, teamIds: [teamId], playerIds: [] });
};

export const dismissCoach = (state: LeagueState, teamId: string, season: number): void => {
	const team = state.teams[teamId]!;
	const coach = coachOf(state, teamId);
	if (!coach) return;
	delete coach.teamId;
	delete team.coachId;
	state.coachPool = [...(state.coachPool ?? []), coach.id];
	pushTransaction(state, { kind: "coach", season, teamId, coachId: coach.id, action: "dismissed" });
	pushNews(state, { importance: "high", category: "staff", text: `${team.abbrev} part ways with head coach ${coach.name}.`, teamIds: [teamId], playerIds: [] });
};

/** Wins the roster's strength rank said to expect over `matches`. */
export const expectedWins = (share: number, matches: number): number => Math.round(matches * (EXPECTED_WIN_LO + (EXPECTED_WIN_HI - EXPECTED_WIN_LO) * share) * 10) / 10;

/** Mint this offseason's candidate pool on the season fork. */
export const refreshCoachPool = (state: LeagueState): void => {
	if (!state.coaches) return;
	const root = seasonRng(state);
	const pool = [...(state.coachPool ?? [])];
	for (let i = 0; i < COACH_POOL_SIZE; i++) {
		const id = `c${state.season + 1}-${String(i + 1).padStart(2, "0")}`;
		if (state.coaches[id]) continue;
		mintCoach(state, root, id, state.season + 1);
		pool.push(id);
	}
	state.coachPool = pool.sort();
};

/**
 * The best available candidate for a club's window; ties by id.
 *
 * `exclude` is not decoration: a dismissal drops the coach straight into the
 * pool, so without it the club that has just sacked a man is free to hire him
 * back on the next line, and did -- "part ways with X" followed by "appoint X"
 * in the same phase. A club may not re-appoint the coach it has just sacked;
 * another club may.
 */
export const bestCandidate = (state: LeagueState, teamId: string, exclude?: string): string | undefined => {
	const pool = state.coachPool ?? [];
	const fo = frontOfficeOf(state, teamId);
	let best: { id: string; fit: number } | undefined;
	for (const id of [...pool].sort()) {
		if (id === exclude) continue;
		const c = state.coaches?.[id];
		if (!c || c.teamId) continue;
		const fit = coachFit(c, fo);
		if (!best || fit > best.fit + 1e-9) best = { id, fit };
	}
	return best?.id;
};

/**
 * After the season: record every coach's line, dismiss CPU coaches whose
 * shortfall has outrun the owner's patience, and rehire from the pool.
 * The human club's coach is never dismissed here.
 */
export const reviewCoaches = (state: LeagueState): void => {
	if (!state.coaches) return;
	const shares = strengthShares(state);
	const matches = state.active?.regularMatchdays ?? 0;
	const human = state.config.humanTeamId;
	const dismissed: string[] = [];
	for (const teamId of state.teamIds) {
		const coach = coachOf(state, teamId);
		if (!coach) continue;
		const line = state.teams[teamId]!.history.at(-1);
		if (!line || line.season !== state.season) continue;
		const expected = expectedWins(shares.get(teamId) ?? 0.5, matches);
		coach.record.push({ season: state.season, wins: line.wins, expected });
		if (teamId === human) continue;
		const fo = frontOfficeOf(state, teamId);
		const patience = COACH_PATIENCE + (fo.ambition >= 0.65 ? -1 : fo.ambition <= 0.35 ? 1 : 0);
		const recent = coach.record.slice(-patience);
		const bad = recent.filter((r) => r.expected - r.wins > COACH_UNDERPERFORM_SHARE * matches).length;
		if (recent.length >= patience && bad >= patience) dismissed.push(teamId);
	}
	refreshCoachPool(state);
	for (const teamId of dismissed) {
		const outgoing = coachOf(state, teamId)?.id;
		dismissCoach(state, teamId, state.season + 1);
		const next = bestCandidate(state, teamId, outgoing);
		if (next) hireCoach(state, teamId, next, state.season + 1);
	}
};
