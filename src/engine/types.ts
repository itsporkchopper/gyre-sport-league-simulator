/**
 * THE FROZEN ENGINE SEAM.
 *
 * Value-only: plain JSON, no classes, no methods, no Rng inside the request.
 * The orchestrator forks `rng.fork(labels.match(matchId))` and passes it in;
 * `replay.rngState` is that generator's state captured before the first
 * draw, so `replayMatch` reproduces the result bit-for-bit. Every optional
 * key is presence-gated: absent means byte-identical to the baseline. No
 * consumer names a concrete engine; they are handed a `MatchEngine`.
 */

import type { GyreComposites } from "../attributes/composites";
import type { Rng, RngState } from "../rng/Rng";
import type { MatchStats, PlayerStatLine, TeamStatLine } from "../stats/types";
import type { CoachIdentity, ScoutingReport } from "../tactics/coach";
import type { IntelPrior } from "../tactics/intel";
import type { TacticsConfig, TacticsOverride } from "../tactics/types";
import type { SlotId } from "../team/types";
import type { MatchEvent, OutcomeMethod, RotationDirection, Side, TurnNumber } from "./events";
import type { GyreRuleset } from "./ruleset";
import type { MatchTelemetry } from "./telemetry";

export type { Side, TurnNumber, OutcomeMethod, RotationDirection } from "./events";

/** Emergent roles, TDD section 10.1: a lineup hint and a renderer label, never a law. */
export type Role = "warden" | "pivot" | "shelf" | "anchor" | "runner";
export type { MatchStats, PlayerStatLine, TeamStatLine } from "../stats/types";

export interface PlayerTraits {
	/** Reserved for the additive traits layer; an empty object is a present, inert layer. */
	[key: string]: unknown;
}

export interface PlayerInput {
	playerId: string;
	name: string;
	number?: number;
	/** By value: the only sanctioned engine input. */
	composites: GyreComposites;
	traits?: PlayerTraits;
}

export interface LineupInput {
	/** Seven starters by slot; the W slot wears the bands at the Spin (laws 5.2, 5.3). */
	slots: Record<SlotId, string>;
	/** Up to five (section 6). */
	bench: string[];
}

export interface TeamInput {
	teamId: string;
	name: string;
	abbrev?: string;
	/** 7..12 players. */
	roster: PlayerInput[];
	lineup: LineupInput;
	tactics?: TacticsOverride;
	tacticsConfig?: TacticsConfig;
	/** Presence-gated: absent is the neutral coach, byte-identical to the personnel profile. */
	coach?: CoachInput;
}

export interface CoachInput {
	identity: CoachIdentity;
	/** A league-level read of the opponent; folded into the adaptive plan when that layer is on. */
	scouting?: ScoutingReport;
	/** What this club remembers of this opponent this season: a prior for the in-match bandits (intel layer only). */
	memory?: IntelPrior;
}

export interface MatchOptions {
	/** Attach `events` to the result (default true). Never changes the simulation. */
	events?: boolean;
}

export interface MatchRequest {
	matchId: string;
	home: TeamInput;
	away: TeamInput;
	ruleset?: GyreRuleset;
	/** Display only; never read by the sim. */
	venue?: { venueId?: string; name?: string };
	options?: MatchOptions;
}

export interface TurnScore {
	turn: TurnNumber;
	direction: RotationDirection;
	home: number;
	away: number;
	/** Running-clock seconds actually played in this Turn. */
	seconds: number;
}

export interface MatchResult extends MatchStats {
	matchId: string;
	engine: string;
	/** Bump when the stream semantics change: the golden fingerprint regenerates. */
	engineVersion: string;
	home: TeamStatLine;
	away: TeamStatLine;
	players: PlayerStatLine[];
	score: { home: number; away: number };
	byTurn: TurnScore[];
	winner: Side;
	method: OutcomeMethod;
	/** Total running-clock seconds simulated (2700 for a regulation finish). */
	durationSec: number;
	events?: MatchEvent[];
	replay: { rngState: RngState };
}

export interface MatchEngine {
	readonly name: string;
	readonly version: string;
	simulate(request: MatchRequest, rng: Rng): MatchResult;
	/** Same result, bit-identical, plus the pure-observation telemetry. */
	simulateDetailed?(request: MatchRequest, rng: Rng): { result: MatchResult; telemetry: MatchTelemetry };
}
