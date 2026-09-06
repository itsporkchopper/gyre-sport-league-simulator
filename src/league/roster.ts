/**
 * Roster mutation primitives and the club-as-Team view.
 *
 * The engine's `Team` is a match-time derivation (attributes plus a depth
 * chart) and the league keeps only player ids per club, so every consumer
 * that needed a `Team` rebuilt it a different way. `teamOf` is the one
 * rebuild, and the add/remove primitives are the only writers of a club's
 * roster and a player's `teamId`, keeping both in step and the roster
 * sorted: the engine iterates the roster in order, so an unsorted roster
 * would make a save's replay depend on transaction history.
 */

import type { Player } from "../player/types";
import { buildTeam } from "../team/generate";
import type { Team } from "../team/types";
import { WAIVE_CHARGE_SHARE } from "./constants";
import { isActiveContract } from "./contracts";
import type { FranchiseState, LeagueState } from "./types";

export const sortIds = (ids: string[]): string[] => ids.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

export const normalizeRoster = (team: FranchiseState): void => {
	sortIds(team.roster);
};

export const rosterPlayers = (state: LeagueState, teamId: string): Player[] => {
	const team = state.teams[teamId];
	if (!team) return [];
	const out: Player[] = [];
	for (const pid of team.roster) {
		const p = state.players[pid];
		if (p) out.push(p);
	}
	return out;
};

/** The club as the engine's `Team`, over its whole roster. */
export const teamOf = (state: LeagueState, teamId: string): Team => {
	const team = state.teams[teamId];
	if (!team) throw new Error(`teamOf: unknown team ${teamId}`);
	return buildTeam(team.id, team.name, team.abbrev, rosterPlayers(state, teamId), team.quality);
};

export const addToRoster = (state: LeagueState, teamId: string, playerId: string): void => {
	const team = state.teams[teamId];
	const career = state.careers[playerId];
	if (!team || !career) throw new Error(`addToRoster: unknown ${team ? "player " + playerId : "team " + teamId}`);
	if (career.teamId && career.teamId !== teamId) removeFromRoster(state, career.teamId, playerId);
	if (!team.roster.includes(playerId)) team.roster.push(playerId);
	normalizeRoster(team);
	career.teamId = teamId;
};

export const removeFromRoster = (state: LeagueState, teamId: string, playerId: string): void => {
	const team = state.teams[teamId];
	const career = state.careers[playerId];
	if (!team || !career) return;
	team.roster = team.roster.filter((id) => id !== playerId);
	if (career.teamId === teamId) delete career.teamId;
	// A departed player cannot stay in a pinned lineup.
	if (team.lineup) {
		const named = new Set([...Object.values(team.lineup.slots), ...team.lineup.bench]);
		if (named.has(playerId)) delete team.lineup;
	}
};

/** Positive when over the maximum, negative when under the minimum, zero inside the band. */
export const rosterBandBreach = (state: LeagueState, teamId: string): number => {
	const size = state.teams[teamId]?.roster.length ?? 0;
	if (size > state.config.rosterMax) return size - state.config.rosterMax;
	if (size < state.config.rosterMin) return size - state.config.rosterMin;
	return 0;
};

export const humanTeamId = (state: LeagueState): string | undefined => state.config.humanTeamId;

export const isHuman = (state: LeagueState, teamId: string): boolean => state.config.humanTeamId === teamId;

export const freeAgentIds = (state: LeagueState): string[] =>
	sortIds(Object.values(state.careers).filter((c) => c.status === "active" && !c.teamId).map((c) => c.playerId));

/** Waive: off the roster, contract gone, half this season's amount charged to the cap. Returns the charge. */
export const waiveFromRoster = (state: LeagueState, teamId: string, playerId: string, chargeSeason: number): number => {
	const career = state.careers[playerId];
	const team = state.teams[teamId];
	if (!career || !team) return 0;
	const contract = career.contract;
	// `isActiveContract`, not `endSeason >= chargeSeason`: a deal that has not
	// started yet is not on that season's books, so waiving out of it charges
	// nothing there. Same boundary `payroll` gets wrong if it is written by hand.
	const charge = contract && isActiveContract(contract, chargeSeason) ? Math.round(contract.amount * WAIVE_CHARGE_SHARE * 100) / 100 : 0;
	removeFromRoster(state, teamId, playerId);
	delete career.contract;
	if (charge > 0) team.capCharges.push({ season: chargeSeason, amount: charge, playerId });
	state.transactions.push({ kind: "waive", season: chargeSeason, teamId, playerId, charge });
	state.news.push({
		season: state.season,
		phase: state.phase.phase,
		importance: "low",
		category: "transaction",
		text: `${team.abbrev} waive ${state.players[playerId]?.name ?? playerId}${charge > 0 ? ` (${charge} charged to the cap)` : ""}.`,
		teamIds: [teamId],
		playerIds: [playerId],
	});
	return charge;
};
