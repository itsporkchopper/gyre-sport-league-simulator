/**
 * What a club may do in each phase.
 *
 * The reference design encodes legality as one table rather than scattered
 * `if (phase === ...)` checks, so the driver can list legal actions and the
 * mutations can refuse illegal ones with the same source of truth. The trade
 * deadline is the one stateful rule the table cannot express; `can` adds it.
 */

import type { LeaguePhase } from "./phases";
import type { LeagueState, PendingDecision } from "./types";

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

/**
 * The actions that CLEAR each pending decision.
 *
 * The phase table says what a club may do unprompted. When the league stops and
 * demands something, refusing the remedy because of the phase is a deadlock,
 * and it was one: `refreshRosterLimitGate` is called from the playoffs matchday
 * loop as well as from preseason, but `GUARD_MATRIX.playoffs` has neither
 * `waive` nor `sign`. A human over the roster maximum entering the playoffs got
 * a `rosterLimit` decision whose own observation says to clear it with
 * "waive | signFreeAgent", both of which came back `wrongPhase` -- while
 * `advanceMatchday` and `advancePhase` refuse to move with a decision pending.
 * The save could not be played on.
 *
 * A decision therefore unlocks exactly what answers it, for as long as it
 * stands. The other three kinds already sat in phases that permitted their
 * remedy; this makes that a rule rather than a coincidence.
 */
export const PENDING_REMEDY: Readonly<Record<PendingDecision["kind"], readonly LeagueAction[]>> = {
	rosterLimit: ["waive", "sign"],
	draftPick: ["draftPick"],
	resign: ["resign"],
	freeAgency: ["faOffers"],
};

/** Phase table, the remedy for any pending decision, plus the trade deadline. */
export const can = (state: LeagueState, action: LeagueAction): boolean => {
	if (state.pending && PENDING_REMEDY[state.pending.kind].includes(action)) return true;
	if (!isActionLegalInPhase(state.phase.phase, action)) return false;
	if (action === "trade" && state.phase.phase === "regularSeason") {
		const matchday = state.active?.matchday ?? 1;
		return matchday <= state.config.tradeDeadlineMatchday;
	}
	return true;
};

export const legalActions = (state: LeagueState): LeagueAction[] => {
	const base = GUARD_MATRIX[state.phase.phase].filter((a) => can(state, a));
	const remedy = state.pending ? PENDING_REMEDY[state.pending.kind].filter((a) => !base.includes(a)) : [];
	return [...base, ...remedy];
};
