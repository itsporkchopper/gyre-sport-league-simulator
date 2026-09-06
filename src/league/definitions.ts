/**
 * The phase contract.
 *
 * Each phase is a small object: what happens on entry, how (if at all) it
 * advances a matchday, when it is complete, and what must be true when it
 * ends. The conductor knows nothing else about any phase, so a phase can be
 * tested alone and the pipeline order lives in one table.
 */

import type { MatchEngine, MatchResult } from "../engine/types";
import type { LeaguePhase } from "./phases";
import type { SeriesGame } from "./playoffs";
import type { LeagueState, MatchStage, PendingDecision, PreparedMatch } from "./types";

export interface PhaseContext {
	state: LeagueState;
	engine: MatchEngine;
}

export type MatchdayAdvance =
	| { kind: "played"; season: number; matchday: number; stage: "regular" | "playoff"; fixtureIds: string[]; phaseComplete: boolean }
	| { kind: "blocked"; pending: PendingDecision };

/** A matchday whose fixtures are prepared but not yet simulated: the unit a worker pool can take. */
export interface BegunMatchday {
	kind: "begun";
	season: number;
	matchday: number;
	stage: MatchStage;
	prepared: PreparedMatch[];
	/** Playoff bookkeeping: which series each prepared game belongs to, in `prepared` order. */
	games?: SeriesGame[];
}

export type MatchdayBegin = BegunMatchday | { kind: "blocked"; pending: PendingDecision };

/**
 * A match phase splits a matchday in two so the simulation between them can run
 * inline or on worker shards; the conductor composes them for the inline case.
 */
export interface MatchdayPhase {
	begin(ctx: PhaseContext): MatchdayBegin;
	finish(ctx: PhaseContext, begun: BegunMatchday, results: readonly MatchResult[]): MatchdayAdvance;
}

export interface PhaseDefinition {
	phase: LeaguePhase;
	enter(ctx: PhaseContext): void;
	matchday?: MatchdayPhase;
	isComplete(ctx: PhaseContext): boolean;
	invariants(ctx: PhaseContext): string[];
}
