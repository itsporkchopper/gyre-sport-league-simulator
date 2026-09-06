/**
 * What a club may do in each phase.
 *
 * The reference design encodes legality as one table rather than scattered
 * `if (phase === ...)` checks, so the driver can list legal actions and the
 * mutations can refuse illegal ones with the same source of truth. The trade
 * deadline is the one stateful rule the table cannot express; `can` adds it.
 */

import type { LeaguePhase } from "./phases";
import type { LeagueState } from "./types";

export type LeagueAction =
	| "lineup"
	| "tactics"
	| "waive"
	| "sign"
	| "trade"
	| "draftPick"
	| "resign"
	| "faOffers"
	| "hire"
	| "advanceMatchday"
	| "advancePhase";

export const GUARD_MATRIX: Record<LeaguePhase, readonly LeagueAction[]> = {
	preseason: ["lineup", "tactics", "waive", "sign", "trade", "hire", "advancePhase"],
	regularSeason: ["lineup", "tactics", "waive", "sign", "trade", "advanceMatchday", "advancePhase"],
	playoffs: ["lineup", "tactics", "advanceMatchday", "advancePhase"],
	awards: ["advancePhase"],
	draftLottery: ["advancePhase"],
	draft: ["draftPick", "advancePhase"],
	resign: ["resign", "advancePhase"],
	freeAgency: ["faOffers", "waive", "advancePhase"],
	development: ["advancePhase"],
	offseason: ["lineup", "tactics", "waive", "sign", "hire", "advancePhase"],
};

export const isActionLegalInPhase = (phase: LeaguePhase, action: LeagueAction): boolean => GUARD_MATRIX[phase].includes(action);

/** Phase table plus the trade deadline. */
export const can = (state: LeagueState, action: LeagueAction): boolean => {
	if (!isActionLegalInPhase(state.phase.phase, action)) return false;
	if (action === "trade" && state.phase.phase === "regularSeason") {
		const matchday = state.active?.matchday ?? 1;
		return matchday <= state.config.tradeDeadlineMatchday;
	}
	return true;
};

export const legalActions = (state: LeagueState): LeagueAction[] => GUARD_MATRIX[state.phase.phase].filter((a) => can(state, a));
