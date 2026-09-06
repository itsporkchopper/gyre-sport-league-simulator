/**
 * Free agency as a phase.
 *
 * Opens the market; a CPU-only league runs every round and settles; a
 * human club gets a pending decision per round (offers or skip) and the
 * phase completes when the market is settled.
 */

import { FA_ROUNDS } from "../constants";
import type { PhaseDefinition } from "../definitions";
import { finalizeMarket, openMarket, runCpuFreeAgency } from "../freeAgency";
import { structuralInvariants } from "../invariants";
import type { LeagueState } from "../types";

export const setFaPending = (state: LeagueState): void => {
	const progress = state.faProgress;
	const human = state.config.humanTeamId;
	if (!progress || !human) return;
	if (progress.round > FA_ROUNDS) {
		finalizeMarket(state, progress);
		delete state.faProgress;
		if (state.pending?.kind === "freeAgency") delete state.pending;
		return;
	}
	state.pending = { kind: "freeAgency", teamId: human, season: progress.season, round: progress.round, rounds: FA_ROUNDS };
};

export const freeAgencyPhase: PhaseDefinition = {
	phase: "freeAgency",
	enter({ state }) {
		const progress = openMarket(state);
		state.faProgress = progress;
		if (state.config.humanTeamId && !state.autoMode) {
			setFaPending(state);
			return;
		}
		runCpuFreeAgency(state, progress, state.autoMode === true);
		delete state.faProgress;
	},
	isComplete({ state }) {
		return state.faProgress === undefined;
	},
	invariants({ state }) {
		return structuralInvariants(state, { requireContracts: true, contractSeason: state.season + 1, checkBand: false });
	},
};
