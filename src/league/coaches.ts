/**
 * Coaches in the league: hiring, the hot seat, and the candidate pool.
 *
 * The engine's `CoachIdentity` is a per-match input; this module gives it a
 * career. Every club is hired a coach at creation; after each season a
 * coach is judged on wins against what the roster's strength rank said to
 * expect, with patience set by the owner's ambition. The human club sees the
 * same pool and hires when it chooses. Absent `coaches`, nothing here runs and
 * the personnel profile coaches every match, as before.
 *
 * Three things the first market did not have.
 *
 * Coaches did not age, retire or leave, so the pool only ever grew and a man
 * minted in season one was still forty in season thirty. They have an age, a
 * retirement hazard that rises past `COACH_RETIRE_KNEE`, and a patience: a
 * candidate nobody calls for `COACH_POOL_PATIENCE` offseasons stops waiting.
 *
 * A club chasing a name had nothing to chase: `coachFit` read only what a
 * coach IS, never what he has done. It now carries his record -- wins over
 * expectation per match across his career -- so a reputation is something the
 * results support.
 *
 * And the coach had no say at all. `bestCandidate` ran greedily in dismissal
 * order, so the first club to sack its man took the best in the room whether or
 * not he would rather have gone elsewhere, and no club was ever outbid.
 * `resolveCoachMarket` is a deferred-acceptance match: clubs propose in their
 * own order of preference, a candidate holds the best offer he has and lets go
 * of a worse one, and the result is stable -- no club and candidate would both
 * rather have had each other. It draws no RNG; every tie breaks by id.
 */

import type { Rng } from "../rng/Rng";
import { labels } from "../rng/labels";
import { generateCoach } from "../tactics/coach";
import {
	COACH_AGE_RANGE,
	COACH_FIT_REPUTATION,
	COACH_PATIENCE,
	COACH_POOL_PATIENCE,
	COACH_POOL_SIZE,
	COACH_RETIRE_BASE,
	COACH_RETIRE_GAIN,
	COACH_RETIRE_KNEE,
	COACH_REPUTATION_FULL,
	COACH_UNDERPERFORM_SHARE,
	COACH_WANT_RISK_MATCH,
	COACH_WANT_STRENGTH,
	COACH_WANT_WINDOW,
	EXPECTED_WIN_HI,
	EXPECTED_WIN_LO,
} from "./constants";
import { frontOfficeOf, strengthShares } from "./frontOffice";
import { pushNews, pushTransaction, seasonRng } from "./support";
import type { FrontOffice, LeagueCoach, LeagueState } from "./types";

export const coachOf = (state: LeagueState, teamId: string): LeagueCoach | undefined => {
	const id = state.teams[teamId]?.coachId;
	return id ? state.coaches?.[id] : undefined;
};

export const mintCoach = (state: LeagueState, rng: Rng, id: string, season: number): LeagueCoach => {
	const age = Math.round(rng.fork(labels.coachAge(id)).triangular(COACH_AGE_RANGE[0], COACH_AGE_RANGE[1], 46));
	const coach: LeagueCoach = { ...generateCoach(rng.fork(labels.genCoach(id)), id), hired: season, record: [], age, born: season };
	state.coaches ??= {};
	state.coaches[id] = coach;
	return coach;
};

/**
 * A coach's reputation: wins over expectation per match across his career,
 * scaled so `COACH_REPUTATION_FULL` is as good as it gets and a man with no
 * seasons behind him reads exactly neutral.
 */
export const coachReputation = (coach: LeagueCoach, matchesPerSeason: number): number => {
	if (coach.record.length === 0 || matchesPerSeason <= 0) return 0;
	const over = coach.record.reduce((a, r) => a + (r.wins - r.expected), 0) / coach.record.length / matchesPerSeason;
	return Math.max(-1, Math.min(1, over / COACH_REPUTATION_FULL));
};

/**
 * What a coach wants from a job.
 *
 * The mirror of `coachFit`, on the same scale, so the two sides of the market
 * are comparable. A strong roster first -- he is judged on wins -- then a front
 * office whose appetite for risk matches his own, then not being handed a
 * rebuild when he would rather contend. A club with no front office is read as
 * neutral rather than as a bad job.
 */
export const coachPreference = (coach: LeagueCoach, fo: FrontOffice | undefined, strengthShare: number): number => {
	let want = COACH_WANT_STRENGTH * strengthShare;
	if (!fo) return want;
	want += COACH_WANT_RISK_MATCH * (1 - Math.abs(coach.risk - fo.risk));
	// A patient coach does not mind a rebuild; an impatient one does.
	if (fo.window === "rebuild") want += COACH_WANT_WINDOW * coach.rotation;
	if (fo.window === "contend") want += COACH_WANT_WINDOW * coach.imprint;
	return want;
};

/**
 * How well a coach suits a front office's window: contenders want readers,
 * rebuilders want teachers who rotate. `matchesPerSeason` brings his record
 * into it; pass 0 and the reputation term is off, which is what every caller
 * did before a record counted for anything.
 */
export const coachFit = (coach: LeagueCoach, fo: FrontOffice, matchesPerSeason = 0): number => {
	const base = coach.adaptability / 100 + coach.scouting + COACH_FIT_REPUTATION * coachReputation(coach, matchesPerSeason);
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

/** Chance a coach of this age walks away this offseason. */
export const retireChance = (age: number | undefined): number =>
	age === undefined ? 0 : Math.max(0, Math.min(1, COACH_RETIRE_BASE + COACH_RETIRE_GAIN * (age - COACH_RETIRE_KNEE)));

/**
 * A year passes for everyone in the game: ages tick, the old retire, and
 * candidates nobody has called for `COACH_POOL_PATIENCE` offseasons stop
 * waiting. Without this the pool only ever grew and a man minted in season one
 * was still forty in season thirty. A coach with no `age` -- a save from before
 * coaches had careers -- never ages out.
 */
export const ageCoaches = (state: LeagueState): string[] => {
	if (!state.coaches) return [];
	const root = seasonRng(state);
	const season = state.season;
	const retired: string[] = [];
	for (const id of Object.keys(state.coaches).sort()) {
		const c = state.coaches[id]!;
		if (c.retiredSeason !== undefined) continue;
		if (c.age !== undefined) c.age += 1;
		if (root.fork(labels.coachRetire(season, id)).chance(retireChance(c.age))) {
			c.retiredSeason = season + 1;
			retired.push(id);
		}
	}
	// A club whose coach retires has a vacancy like any other.
	for (const id of retired) {
		const c = state.coaches[id]!;
		if (c.teamId) delete state.teams[c.teamId]!.coachId;
		delete c.teamId;
	}
	state.coachPool = (state.coachPool ?? []).filter((id) => {
		const c = state.coaches![id];
		if (!c || c.retiredSeason !== undefined) return false;
		return c.born === undefined || season + 1 - c.born < COACH_POOL_PATIENCE;
	});
	return retired;
};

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
	const matches = state.active?.regularMatchdays ?? 0;
	let best: { id: string; fit: number } | undefined;
	for (const id of [...pool].sort()) {
		if (id === exclude) continue;
		const c = state.coaches?.[id];
		if (!c || c.teamId || c.retiredSeason !== undefined) continue;
		const fit = coachFit(c, fo, matches);
		if (!best || fit > best.fit + 1e-9) best = { id, fit };
	}
	return best?.id;
};

/** A club with a vacancy and the coach it may not re-appoint. */
export interface CoachOpening {
	teamId: string;
	exclude?: string;
}

/**
 * Fill every vacancy at once by deferred acceptance.
 *
 * Hiring used to be greedy in dismissal order, so the first club to sack its
 * coach took the best man in the room and nobody else was ever in the running.
 * Here every club proposes down its own preference list, a candidate holds the
 * best offer he has seen and releases a worse one when a better arrives, and
 * the pass repeats until nothing moves. The result is stable: there is no club
 * and candidate who would both rather have had each other.
 *
 * Clubs propose, so where the two sides disagree the clubs' order wins -- which
 * is the right way round for a labour market where the club makes the offer.
 * RNG-free; every tie breaks by id.
 */
export const resolveCoachMarket = (state: LeagueState, openings: readonly CoachOpening[]): Map<string, string> => {
	const matches = state.active?.regularMatchdays ?? 0;
	const shares = strengthShares(state);
	const pool = [...(state.coachPool ?? [])].sort().filter((id) => {
		const c = state.coaches?.[id];
		return c !== undefined && !c.teamId && c.retiredSeason === undefined;
	});
	// Each club's ranking of the candidates it may hire, best first.
	const ranked = new Map<string, string[]>();
	for (const o of openings) {
		const fo = frontOfficeOf(state, o.teamId);
		const list = pool
			.filter((id) => id !== o.exclude)
			.map((id) => ({ id, fit: coachFit(state.coaches![id]!, fo, matches) }))
			.sort((a, b) => b.fit - a.fit || (a.id < b.id ? -1 : 1))
			.map((x) => x.id);
		ranked.set(o.teamId, list);
	}
	const wants = (coachId: string, teamId: string): number => coachPreference(state.coaches![coachId]!, state.teams[teamId]?.frontOffice, shares.get(teamId) ?? 0.5);
	const held = new Map<string, string>(); // coachId -> teamId holding him
	const next = new Map<string, number>(); // teamId -> index into its list
	const free = [...openings].map((o) => o.teamId).sort();
	let guard = 0;
	while (free.length > 0 && guard++ < openings.length * Math.max(1, pool.length) + 8) {
		const teamId = free.shift()!;
		const list = ranked.get(teamId) ?? [];
		const i = next.get(teamId) ?? 0;
		if (i >= list.length) continue; // Nobody left to ask.
		next.set(teamId, i + 1);
		const coachId = list[i]!;
		const holder = held.get(coachId);
		if (holder === undefined) {
			held.set(coachId, teamId);
		} else if (wants(coachId, teamId) > wants(coachId, holder) + 1e-9) {
			held.set(coachId, teamId);
			free.push(holder);
			free.sort();
		} else {
			free.push(teamId);
			free.sort();
		}
	}
	const out = new Map<string, string>();
	for (const [coachId, teamId] of held) out.set(teamId, coachId);
	return out;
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
	// Age everyone before the pool is refreshed, so this offseason's candidates
	// are the ones who are still in the game.
	const retired = ageCoaches(state);
	for (const id of retired) {
		const c = state.coaches![id]!;
		pushNews(state, { importance: "medium", category: "staff", text: `${c.name} retires from coaching${c.age !== undefined ? ` at ${c.age}` : ""}.`, teamIds: [], playerIds: [] });
	}
	refreshCoachPool(state);

	const openings: CoachOpening[] = [];
	for (const teamId of dismissed) {
		const outgoing = coachOf(state, teamId)?.id;
		dismissCoach(state, teamId, state.season + 1);
		openings.push(outgoing ? { teamId, exclude: outgoing } : { teamId });
	}
	// A retirement leaves a vacancy too, and the human club fills its own.
	for (const teamId of state.teamIds) {
		if (teamId === human) continue;
		if (state.teams[teamId]!.coachId) continue;
		if (openings.some((o) => o.teamId === teamId)) continue;
		openings.push({ teamId });
	}
	// Every vacancy is filled at once: clubs propose, candidates hold the best
	// offer, and nobody is hired simply for having sacked their man first.
	for (const [teamId, coachId] of [...resolveCoachMarket(state, openings.sort((a, b) => (a.teamId < b.teamId ? -1 : 1)))].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
		hireCoach(state, teamId, coachId, state.season + 1);
	}
};
