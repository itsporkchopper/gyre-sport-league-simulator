/**
 * Re-signing.
 *
 * Contracts that end this season are decided before the market opens. A CPU
 * club keeps a player whose noisy read of value clears replacement level and
 * whose new deal fits under the hard ceiling; the human club decides one
 * player at a time through a pending decision. Anyone not kept becomes a
 * free agent.
 */

import { labels } from "../../rng/labels";
import { CONTRACT_YEARS_MAX, LOYALTY_PREMIUM, REBUILD_VETERAN_AGE, RESIGN_CAP_HEADROOM, RESIGN_KEEP_VALUE, RESIGN_NOISE_SD, RESIGN_STARTER_PREMIUM, ROTATION_SIZE } from "../constants";
import { payroll, signContract } from "../contracts";
import { frontOfficeOf } from "../frontOffice";
import { teamOf } from "../roster";
import { SLOT_IDS } from "../../team/types";
import { roleFits } from "../../team/roles";
import { canSign, makeContract } from "../contracts";
import type { PhaseDefinition } from "../definitions";
import { structuralInvariants } from "../invariants";
import { isHuman, removeFromRoster } from "../roster";
import { playerName, pushNews, pushTransaction, seasonRng, teamAbbrev } from "../support";
import type { Contract, LeagueState } from "../types";
import { askYears, contractAsk, horizonValue, playerValue } from "../value";

/**
 * Everyone on the roster whose deal does not cover next season.
 *
 * `<=`, not `===`: a contract that had somehow already lapsed was invisible to
 * this phase, so the club never made a decision about him and `development`'s
 * `requireContracts` invariant turned it into a LeagueError one phase later,
 * pointing at the wrong place. Anyone unsigned for next season belongs here.
 */
export const expiringPlayers = (state: LeagueState, teamId: string): string[] =>
	(state.teams[teamId]?.roster ?? []).filter((pid) => {
		const c = state.careers[pid]?.contract;
		return c !== undefined && c.endSeason <= state.season;
	});

export const resignAsk = (state: LeagueState, playerId: string): Contract => {
	const p = state.players[playerId]!;
	return signContract(state, contractAsk(playerValue(p)), askYears(p.age), state.season + 1);
};

export const keepPlayer = (state: LeagueState, teamId: string, playerId: string, contract: Contract): void => {
	state.careers[playerId]!.contract = contract;
	pushTransaction(state, { kind: "resign", season: contract.startSeason, teamId, playerId, contract });
	pushNews(state, { importance: contract.amount >= 10 ? "medium" : "low", category: "transaction", text: `${teamAbbrev(state, teamId)} re-sign ${playerName(state, playerId)} for ${contract.amount} over ${contract.endSeason - contract.startSeason + 1}.`, teamIds: [teamId], playerIds: [playerId] });
};

export const releasePlayer = (state: LeagueState, teamId: string, playerId: string): void => {
	removeFromRoster(state, teamId, playerId);
	delete state.careers[playerId]!.contract;
	pushTransaction(state, { kind: "release", season: state.season + 1, teamId, playerId });
	pushNews(state, { importance: "low", category: "transaction", text: `${teamAbbrev(state, teamId)} let ${playerName(state, playerId)} go.`, teamIds: [teamId], playerIds: [playerId] });
};

/** Where a player sits in the club's rotation: 0 for the best fit at his role, larger is deeper. */
const rotationRank = (state: LeagueState, teamId: string, playerId: string): number => {
	if (state.teams[teamId]!.roster.length < 7) return 0;
	const t = teamOf(state, teamId);
	if (SLOT_IDS.some((s) => t.depthChart.starters.slots[s] === playerId)) return 0;
	const fits = roleFits(t.attrs[playerId]!);
	let best = Number.POSITIVE_INFINITY;
	for (const role of Object.keys(fits) as (keyof typeof fits)[]) best = Math.min(best, t.depthChart.byRole[role].indexOf(playerId));
	return Math.max(1, best);
};

export interface ResignVerdict {
	keep: boolean;
	contract: Contract;
	reason: string;
}

/**
 * The CPU re-signing policy, shared by CPU clubs and the human club on
 * autopilot. A club keeps a player when he is in its rotation, his age
 * suits its window, the ask is inside what he is worth at the club's
 * horizon (plus a loyalty premium), and next season's payroll leaves the
 * headroom the club wants. Years follow the window. The neutral front
 * office reproduces the old threshold-and-noise decision.
 */
export const cpuResignVerdict = (state: LeagueState, teamId: string, playerId: string): ResignVerdict => {
	const p = state.players[playerId]!;
	const season = state.season + 1;
	const ask = resignAsk(state, playerId);
	const fo = state.teams[teamId]?.frontOffice;
	const value = playerValue(p);
	const noisy = seasonRng(state).fork(labels.resign(season, playerId)).gauss(value, RESIGN_NOISE_SD * value);
	const fits = canSign(state, teamId, ask.amount, { resign: true, season }).ok;
	if (!fo) {
		const keep = noisy >= RESIGN_KEEP_VALUE && fits;
		return { keep, contract: ask, reason: keep ? "worth a roster place" : fits ? "below replacement level" : "no room under the ceiling" };
	}
	if (!fits) return { keep: false, contract: ask, reason: "no room under the ceiling" };
	if (noisy < RESIGN_KEEP_VALUE) return { keep: false, contract: ask, reason: "below replacement level" };
	const rank = rotationRank(state, teamId, playerId);
	const minimum = ask.amount <= state.config.contractMin + 1e-9;
	if (rank >= ROTATION_SIZE && !minimum) return { keep: false, contract: ask, reason: "outside the rotation" };
	if (fo.window === "rebuild" && p.age >= REBUILD_VETERAN_AGE && !minimum) return { keep: false, contract: ask, reason: `${p.age} is outside a rebuilding window` };
	// Willingness: what he is worth to us at our horizon, as an ask, plus a starter premium and loyalty.
	const worth = contractAsk(horizonValue(state, teamId, playerId)) * (1 + (rank === 0 ? RESIGN_STARTER_PREMIUM : 0)) * (1 + LOYALTY_PREMIUM * (fo.loyalty - 0.5) * 2 * 0.5);
	if (ask.amount > worth + 0.5) return { keep: false, contract: ask, reason: "asks more than he is worth to us" };
	// Cap plan: next season's committed payroll plus the ask must leave headroom, unless he is a contender's core.
	const committed = payroll(state, teamId, season) + ask.amount;
	const core = fo.window === "contend" && rank === 0;
	if (!core && committed > state.config.salaryCap * (1 - RESIGN_CAP_HEADROOM * (1 - fo.spend) * 2)) return { keep: false, contract: ask, reason: "next season's payroll would leave no room" };
	// Years: a rebuilder locks in youth, a contender keeps deals short past thirty.
	let years = ask.endSeason - ask.startSeason + 1;
	if (fo.window === "rebuild" && p.age <= 25) years = Math.min(CONTRACT_YEARS_MAX, years + 1);
	if (fo.window === "contend" && p.age >= 30) years = Math.max(1, years - 1);
	return { keep: true, contract: signContract(state, ask.amount, years, season), reason: rank === 0 ? "a starter we want to keep" : "rotation depth at a fair price" };
};

const cpuDecide = (state: LeagueState, teamId: string, playerId: string): void => {
	const v = cpuResignVerdict(state, teamId, playerId);
	if (v.keep) keepPlayer(state, teamId, playerId, v.contract);
	else releasePlayer(state, teamId, playerId);
};

/** Sets the human's next re-sign decision or clears progress when done. */
export const nextResignPending = (state: LeagueState): void => {
	const progress = state.resignProgress;
	const human = state.config.humanTeamId;
	if (!progress || !human) return;
	progress.remaining = progress.remaining.filter((pid) => state.teams[human]!.roster.includes(pid));
	const next = progress.remaining[0];
	if (!next) {
		delete state.resignProgress;
		if (state.pending?.kind === "resign") delete state.pending;
		return;
	}
	state.pending = { kind: "resign", teamId: human, season: state.season + 1, playerId: next, ask: resignAsk(state, next), remaining: progress.remaining.length };
};

export const resignPhase: PhaseDefinition = {
	phase: "resign",
	enter({ state }) {
		for (const teamId of state.teamIds) {
			const expiring = expiringPlayers(state, teamId);
			if (isHuman(state, teamId) && !state.autoMode) {
				state.resignProgress = { season: state.season + 1, remaining: expiring };
				nextResignPending(state);
				continue;
			}
			for (const pid of expiring) cpuDecide(state, teamId, pid);
		}
	},
	isComplete({ state }) {
		return state.resignProgress === undefined;
	},
	invariants({ state }) {
		return structuralInvariants(state, { requireContracts: true, contractSeason: state.season + 1, checkBand: false });
	},
};
