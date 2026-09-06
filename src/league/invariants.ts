/**
 * Structural checks shared by every phase.
 *
 * A phase's own invariants say what that phase must leave true; these are
 * the facts that must hold between any two phases: no player on two
 * rosters, every rostered player active and contracted, every CPU roster
 * inside the band, every roster sorted, and the ledgers pointing at real
 * ids. Returned as messages so a failing season says what broke.
 */

import { isHuman } from "./roster";
import type { LeagueState } from "./types";

export const structuralInvariants = (state: LeagueState, opts: { requireContracts?: boolean; contractSeason?: number; checkBand?: boolean } = {}): string[] => {
	const out: string[] = [];
	const owner = new Map<string, string>();
	for (const teamId of state.teamIds) {
		const team = state.teams[teamId];
		if (!team) {
			out.push(`team ${teamId} missing`);
			continue;
		}
		const sorted = [...team.roster].sort();
		if (sorted.some((id, i) => id !== team.roster[i])) out.push(`${teamId} roster is not sorted`);
		if (new Set(team.roster).size !== team.roster.length) out.push(`${teamId} roster has duplicates`);
		if (opts.checkBand !== false && !isHuman(state, teamId) && (team.roster.length < state.config.rosterMin || team.roster.length > state.config.rosterMax)) {
			out.push(`${teamId} roster size ${team.roster.length} outside ${state.config.rosterMin}..${state.config.rosterMax}`);
		}
		for (const pid of team.roster) {
			const prev = owner.get(pid);
			if (prev) out.push(`${pid} on both ${prev} and ${teamId}`);
			owner.set(pid, teamId);
			const career = state.careers[pid];
			if (!career) out.push(`${pid} on ${teamId} has no career`);
			else {
				if (career.status !== "active") out.push(`${pid} on ${teamId} is ${career.status}`);
				if (career.teamId !== teamId) out.push(`${pid} teamId ${career.teamId} but rostered by ${teamId}`);
				if (opts.requireContracts) {
					const season = opts.contractSeason ?? state.season;
					if (!career.contract) out.push(`${pid} on ${teamId} has no contract`);
					else if (career.contract.endSeason < season) out.push(`${pid} on ${teamId} contract expired ${career.contract.endSeason}`);
				}
			}
			if (!state.players[pid]) out.push(`${pid} on ${teamId} has no player record`);
		}
	}
	for (const career of Object.values(state.careers)) {
		if (career.teamId && owner.get(career.playerId) !== career.teamId) out.push(`${career.playerId} claims ${career.teamId} but is not rostered there`);
	}
	return out;
};
