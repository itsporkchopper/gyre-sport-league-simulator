/**
 * Development and the off-season roster tidy.
 *
 * Every active player ages a year on his own fork; injuries heal over the
 * break; then CPU clubs are brought back inside the roster band (waiving the
 * lowest trade value over the maximum, signing the best free agent at the
 * minimum under it) so the next preseason opens legal. The human club is
 * left alone: the preseason gate is its deadline.
 */

import { labels } from "../../rng/labels";
import { makeContract } from "../contracts";
import type { PhaseDefinition } from "../definitions";
import { developPlayer } from "../development";
import { offseasonRecovery } from "../injuries";
import { structuralInvariants } from "../invariants";
import { addToRoster, freeAgentIds, isHuman, waiveFromRoster } from "../roster";
import { playerName, pushNews, pushTransaction, seasonRng, teamAbbrev } from "../support";
import type { LeagueState } from "../types";
import { askYears, playerValue, tradeValue } from "../value";

const idOrder = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

export const enforceCpuRosterBand = (state: LeagueState, contractSeason: number): void => {
	for (const teamId of state.teamIds) {
		if (isHuman(state, teamId)) continue;
		const team = state.teams[teamId]!;
		let guard = 0;
		while (team.roster.length > state.config.rosterMax && guard++ < 16) {
			const worst = [...team.roster].sort((a, b) => tradeValue(state.players[a]!, state.careers[a]?.contract, contractSeason) - tradeValue(state.players[b]!, state.careers[b]?.contract, contractSeason) || idOrder(a, b))[0]!;
			waiveFromRoster(state, teamId, worst, contractSeason);
		}
		guard = 0;
		while (team.roster.length < state.config.rosterMin && guard++ < 16) {
			const pool = freeAgentIds(state).sort((a, b) => playerValue(state.players[b]!) - playerValue(state.players[a]!) || idOrder(a, b));
			const pid = pool[0];
			if (!pid) break;
			const contract = makeContract(state.config.contractMin, askYears(state.players[pid]!.age), contractSeason);
			addToRoster(state, teamId, pid);
			state.careers[pid]!.contract = contract;
			pushTransaction(state, { kind: "sign", season: contractSeason, teamId, playerId: pid, contract, mechanism: "backfill" });
			pushNews(state, { importance: "low", category: "transaction", text: `${teamAbbrev(state, teamId)} fill out the squad with ${playerName(state, pid)}.`, teamIds: [teamId], playerIds: [pid] });
		}
	}
};

export const developmentPhase: PhaseDefinition = {
	phase: "development",
	enter({ state }) {
		const root = seasonRng(state);
		const next = state.season + 1;
		for (const pid of Object.keys(state.careers).sort(idOrder)) {
			const career = state.careers[pid]!;
			const player = state.players[pid];
			if (!player || career.status !== "active") continue;
			if (career.lastDeveloped === next) continue;
			developPlayer(root.fork(labels.develop(next, pid)), player, career, next);
			offseasonRecovery(career);
		}
		enforceCpuRosterBand(state, next);
	},
	isComplete() {
		return true;
	},
	invariants({ state }) {
		const out = structuralInvariants(state, { requireContracts: true, contractSeason: state.season + 1 });
		for (const career of Object.values(state.careers)) {
			if (career.status === "active" && career.lastDeveloped !== state.season + 1) out.push(`${career.playerId} not developed`);
		}
		return out;
	},
};
