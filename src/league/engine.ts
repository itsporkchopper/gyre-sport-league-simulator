/**
 * The conductor.
 *
 * Creates a league and moves it through the phase pipeline: one matchday,
 * one phase, to a named phase, or a whole season. It knows every phase only
 * through `PhaseDefinition`, validates each phase's invariants as it leaves
 * it, stops whenever the human club has a decision pending (or resolves it
 * by CPU policy in auto mode), and rolls the season number when the
 * pipeline wraps. Human-facing outcomes are values; only programmer errors
 * throw.
 */

import type { MatchEngine, MatchResult } from "../engine/types";
import { Rng } from "../rng/Rng";
import { labels } from "../rng/labels";
import { generateTeam } from "../team/generate";
import { autoResolvePending } from "./actions";
import { resolveLeagueConfig, type LeagueConfigInput } from "./config";
import type { BegunMatchday, MatchdayAdvance, MatchdayBegin, PhaseContext, PhaseDefinition } from "./definitions";
import { awardsPhase } from "./effects/awards";
import { developmentPhase } from "./effects/development";
import { draftPhase } from "./effects/draft";
import { draftLotteryPhase } from "./effects/draftLottery";
import { freeAgencyPhase } from "./effects/freeAgency";
import { offseasonPhase } from "./effects/offseason";
import { playoffsPhase } from "./effects/playoffs";
import { preseasonPhase } from "./effects/preseason";
import { regularSeasonPhase } from "./effects/regularSeason";
import { resignPhase } from "./effects/resign";
import { clubNameAt } from "./names";
import { isMatchPhase, nextPhase, type LeaguePhase } from "./phases";
import { emptyRecordBook } from "./records";
import { normalizeRoster } from "./roster";
import { makeContract, guaranteedYears } from "./contracts";
import { simulatePrepared } from "./matchday";
import { seasonRng } from "./support";
import type { FranchiseState, LeagueState, PendingDecision, PlayerCareer, SeasonRecord } from "./types";
import { contractAsk, playerValue } from "./value";
import { generateFrontOffice } from "./frontOffice";
import { hireCoach, mintCoach } from "./coaches";
import { LEAGUE_SAVE_VERSION } from "./serialize";
import { GROWTH_CLAMP } from "./constants";

export class LeagueError extends Error {
	constructor(
		message: string,
		readonly code: "wrongPhase" | "invariant" | "stuck" | "config",
	) {
		super(message);
		this.name = "LeagueError";
	}
}

export const PHASE_DEFINITIONS: Record<LeaguePhase, PhaseDefinition> = {
	preseason: preseasonPhase,
	regularSeason: regularSeasonPhase,
	playoffs: playoffsPhase,
	awards: awardsPhase,
	draftLottery: draftLotteryPhase,
	draft: draftPhase,
	resign: resignPhase,
	freeAgency: freeAgencyPhase,
	development: developmentPhase,
	offseason: offseasonPhase,
};

export interface CreateLeagueOptions {
	seed: string;
	config?: LeagueConfigInput;
}

export const createLeague = (opts: CreateLeagueOptions): LeagueState => {
	const config = resolveLeagueConfig(opts.config);
	const root = new Rng(opts.seed).fork(labels.leagueGen(opts.seed));
	const state: LeagueState = {
		version: LEAGUE_SAVE_VERSION,
		config,
		seed: opts.seed,
		season: 1,
		phase: { phase: "preseason", season: 1 },
		phaseLog: [],
		teamIds: [],
		teams: {},
		players: {},
		careers: {},
		history: { champions: [], awards: [], drafts: [], seasons: [], records: emptyRecordBook(), boxScores: {} },
		transactions: [],
		news: [],
		nextProspectSeq: 1,
		rngState: new Rng(opts.seed).getState(),
	};
	const contractRng = seasonRng(state);
	for (let i = 0; i < config.teams; i++) {
		const id = `t${String(i + 1).padStart(2, "0")}`;
		const trng = root.fork(labels.genTeam(id));
		const quality = trng.fork("quality").gaussTruncated(1, 0.08, 0.75, 1.25);
		const club = clubNameAt(i);
		const team = generateTeam(trng, { id, quality, size: config.initialRoster, name: club.name, abbrev: club.abbrev });
		const franchise: FranchiseState = { id, name: club.name, abbrev: club.abbrev, quality, roster: team.players.map((p) => p.id), capCharges: [], history: [] };
		normalizeRoster(franchise);
		state.teamIds.push(id);
		state.teams[id] = franchise;
		for (const p of team.players) {
			state.players[p.id] = p;
			const years = contractRng.fork(labels.initialContract(p.id)).int(1, 3);
			const career: PlayerCareer = {
				playerId: p.id,
				status: "active",
				teamId: id,
				contract: (() => {
				const amount = contractAsk(playerValue(p), config.contractMin, config.contractMax);
				return makeContract(amount, years, 1, guaranteedYears(amount, years, config.salaryCap, config.contractMin));
			})(),
				growth: root.fork(labels.growth(p.id)).gaussClamped(0, 1, -GROWTH_CLAMP, GROWTH_CLAMP),
				majorsThisSeason: 0,
				seasons: [],
				awards: [],
			};
			state.careers[p.id] = career;
			state.transactions.push({ kind: "sign", season: 1, teamId: id, playerId: p.id, contract: career.contract!, mechanism: "initial" });
		}
	}
	state.teamIds.sort();
	// Identities: a front office and a coach per club, each on its own fork.
	state.coaches = {};
	for (const id of state.teamIds) {
		const trng = root.fork(labels.genTeam(id));
		state.teams[id]!.frontOffice = generateFrontOffice(trng.fork(labels.genFrontOffice(id)), 1);
		const coach = mintCoach(state, trng, `c1-${id}`, 1);
		coach.teamId = id;
		state.teams[id]!.coachId = coach.id;
	}
	state.coachPool = [];
	if (config.humanTeamId !== undefined && !state.teams[config.humanTeamId]) {
		throw new LeagueError(`humanTeamId ${config.humanTeamId} is not a club (ids are ${state.teamIds[0]}..${state.teamIds[state.teamIds.length - 1]})`, "config");
	}
	PHASE_DEFINITIONS.preseason.enter({ state, engine: nullEngine });
	return state;
};

/** Phase entry never simulates; this placeholder satisfies the context type. */
const nullEngine: MatchEngine = {
	name: "none",
	version: "0",
	simulate() {
		throw new LeagueError("no engine bound", "config");
	},
};

export const pendingOf = (state: LeagueState): PendingDecision | undefined => state.pending;

const ctxOf = (state: LeagueState, engine: MatchEngine): PhaseContext => ({ state, engine });

const validate = (state: LeagueState, engine: MatchEngine): void => {
	if (!state.config.validateInvariants) return;
	const problems = PHASE_DEFINITIONS[state.phase.phase].invariants(ctxOf(state, engine));
	if (problems.length > 0) throw new LeagueError(`Phase "${state.phase.phase}" of season ${state.season} left invariants violated: ${problems.slice(0, 5).join("; ")}`, "invariant");
};

const transitionTo = (state: LeagueState, engine: MatchEngine, to: LeaguePhase): void => {
	const from = state.phase.phase;
	const entry = { season: state.season, from, to, ...(state.phase.matchday !== undefined ? { matchday: state.phase.matchday } : {}) };
	state.phaseLog.push(entry);
	if (from === "offseason" && to === "preseason") state.season += 1;
	state.phase = { phase: to, season: state.season };
	PHASE_DEFINITIONS[to].enter(ctxOf(state, engine));
};

/** Resolve the human's pending decision by CPU policy when auto mode is on. */
const tryAuto = (state: LeagueState): boolean => {
	if (!state.pending || !state.autoMode) return false;
	autoResolvePending(state);
	return !state.pending;
};

/** Prepare the next matchday's fixtures without simulating them. */
export const beginMatchday = (state: LeagueState, engine: MatchEngine): MatchdayBegin => {
	const def = PHASE_DEFINITIONS[state.phase.phase];
	if (!def.matchday || !isMatchPhase(state.phase.phase)) throw new LeagueError(`advanceMatchday: phase ${state.phase.phase} plays no matches`, "wrongPhase");
	if (state.pending && !tryAuto(state)) return { kind: "blocked", pending: state.pending };
	if (def.isComplete(ctxOf(state, engine))) throw new LeagueError(`advanceMatchday: ${state.phase.phase} is complete; advance the phase`, "wrongPhase");
	return def.matchday.begin(ctxOf(state, engine));
};

/** Ingest a begun matchday's results, in `prepared` order. */
export const finishMatchday = (state: LeagueState, engine: MatchEngine, begun: BegunMatchday, results: readonly MatchResult[]): MatchdayAdvance => {
	const def = PHASE_DEFINITIONS[state.phase.phase];
	if (!def.matchday) throw new LeagueError(`finishMatchday: phase ${state.phase.phase} plays no matches`, "wrongPhase");
	if (begun.season !== state.season || begun.matchday !== state.active?.matchday) throw new LeagueError("finishMatchday: begun matchday does not match the state", "stuck");
	return def.matchday.finish(ctxOf(state, engine), begun, results);
};

export const advanceMatchday = (state: LeagueState, engine: MatchEngine): MatchdayAdvance => {
	const begun = beginMatchday(state, engine);
	if (begun.kind === "blocked") return begun;
	return finishMatchday(state, engine, begun, begun.prepared.map((job) => simulatePrepared(engine, job)));
};

export type PhaseAdvance = { kind: "advanced"; season: number; from: LeaguePhase; to: LeaguePhase } | { kind: "blocked"; pending: PendingDecision };

const MAX_MATCHDAYS = 10_000;

export const advancePhase = (state: LeagueState, engine: MatchEngine): PhaseAdvance => {
	const def = PHASE_DEFINITIONS[state.phase.phase];
	const ctx = ctxOf(state, engine);
	let guard = 0;
	while (!def.isComplete(ctx)) {
		if (state.pending) {
			if (!tryAuto(state)) return { kind: "blocked", pending: state.pending };
			// Auto-resolution may have completed the phase; re-check before doing anything else.
			if (++guard > MAX_MATCHDAYS) throw new LeagueError("advancePhase did not terminate", "stuck");
			continue;
		}
		if (def.matchday) {
			const r = advanceMatchday(state, engine);
			if (r.kind === "blocked") return r;
		} else if (state.pending) {
			return { kind: "blocked", pending: state.pending };
		} else {
			throw new LeagueError(`Phase ${state.phase.phase} is incomplete with nothing pending`, "stuck");
		}
		if (++guard > MAX_MATCHDAYS) throw new LeagueError("advancePhase did not terminate", "stuck");
	}
	if (state.pending && !tryAuto(state)) return { kind: "blocked", pending: state.pending };
	validate(state, engine);
	const from = state.phase.phase;
	const to = nextPhase(from);
	transitionTo(state, engine, to);
	return { kind: "advanced", season: state.season, from, to };
};

const MAX_PHASES = 64 * 16;

export const advanceToPhase = (state: LeagueState, engine: MatchEngine, target: LeaguePhase): PhaseAdvance => {
	let guard = 0;
	let last: PhaseAdvance | undefined;
	while (state.phase.phase !== target || last === undefined) {
		last = advancePhase(state, engine);
		if (last.kind === "blocked") return last;
		if (state.phase.phase === target) return last;
		if (++guard > MAX_PHASES) throw new LeagueError("advanceToPhase did not terminate", "stuck");
	}
	return last;
};

export type SeasonAdvance = { kind: "completed"; record: SeasonRecord } | { kind: "blocked"; pending: PendingDecision };

/** Run until the next preseason: the season in progress (or about to start) is played to its close. */
export const advanceSeason = (state: LeagueState, engine: MatchEngine): SeasonAdvance => {
	const startSeason = state.season;
	let guard = 0;
	while (!(state.season === startSeason + 1 && state.phase.phase === "preseason")) {
		const r = advancePhase(state, engine);
		if (r.kind === "blocked") return r;
		if (++guard > MAX_PHASES) throw new LeagueError("advanceSeason did not terminate", "stuck");
	}
	return { kind: "completed", record: state.history.seasons.at(-1)! };
};

export const advanceSeasons = (state: LeagueState, engine: MatchEngine, n: number): SeasonAdvance => {
	let last: SeasonAdvance = { kind: "completed", record: state.history.seasons.at(-1)! };
	for (let i = 0; i < n; i++) {
		last = advanceSeason(state, engine);
		if (last.kind === "blocked") return last;
	}
	return last;
};
