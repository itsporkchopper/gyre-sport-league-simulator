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
import { RESIGN_KEEP_VALUE, RESIGN_NOISE_SD } from "../constants";
import { canSign, makeContract } from "../contracts";
import type { PhaseDefinition } from "../definitions";
import { structuralInvariants } from "../invariants";
import { isHuman, removeFromRoster } from "../roster";
import { playerName, pushNews, pushTransaction, seasonRng, teamAbbrev } from "../support";
import type { Contract, LeagueState } from "../types";
import { askYears, contractAsk, playerValue } from "../value";

export const expiringPlayers = (state: LeagueState, teamId: string): string[] =>
	(state.teams[teamId]?.roster ?? []).filter((pid) => state.careers[pid]?.contract?.endSeason === state.season);

export const resignAsk = (state: LeagueState, playerId: string): Contract => {
	const p = state.players[playerId]!;
	return makeContract(contractAsk(playerValue(p)), askYears(p.age), state.season + 1);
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

const cpuDecide = (state: LeagueState, teamId: string, playerId: string): void => {
	const p = state.players[playerId]!;
	const value = playerValue(p);
	const noisy = seasonRng(state).fork(labels.resign(state.season + 1, playerId)).gauss(value, RESIGN_NOISE_SD * value);
	const ask = resignAsk(state, playerId);
	if (noisy >= RESIGN_KEEP_VALUE && canSign(state, teamId, ask.amount, { resign: true, season: state.season + 1 }).ok) keepPlayer(state, teamId, playerId, ask);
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
