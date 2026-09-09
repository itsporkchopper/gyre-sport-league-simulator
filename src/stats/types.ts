import type { AttackPlayId, DefencePlayId } from "../tactics/playbook";
/**
 * Stat lines.
 *
 * Every counter needed to compute the TDD section 12.2 derived statistics is
 * here as a raw count; `derived.ts` computes the ratios. Lines are produced
 * ONLY by `foldEvents` so the event stream stays the single source of truth.
 */

import type { FoulType, ShotOutcome, TurnoverCause } from "../engine/events";
import type { Zone } from "../geometry/zones";

export type Side = "home" | "away";

export interface PlayerStatLine {
	playerId: string;
	side: Side;
	started: boolean;
	secondsPlayed: number;
	minutes: number;
	secondsAsWarden: number;
	distanceM: number;
	points: number;
	scores: number;
	/** Makes by the NOMINAL value of the attempt; `points` carries what was awarded (4.4). */
	scores1: number;
	scores2: number;
	shots: number;
	shots1: number;
	shots2: number;
	shotsInCone: number;
	scoresInCone: number;
	shotsLeading: number;
	shotsTrailing: number;
	missesBy: Record<ShotOutcome, number>;
	kickedScores: number;
	deflectedScores: number;
	stillShotAttempts: number;
	stillShotMade: number;
	assists: number;
	passes: number;
	passesComplete: number;
	wallPasses: number;
	wallPassesComplete: number;
	drops: number;
	/** Catches held after a juggle: the ball stayed, the beat before the next decision did not. */
	bobbles: number;
	/** Passes this player (this side) knocked down as a defender. */
	breakups: number;
	turnovers: number;
	turnoversBy: Record<TurnoverCause, number>;
	fouls: number;
	foulsMinor: number;
	foulsMajor: number;
	foulsInCone: number;
	foulsBy: Record<FoulType, number>;
	blocks: number;
	blocksAsWarden: number;
	intercepts: number;
	strips: number;
	spoutsCollected: number;
	spoutsCollectedOwn: number;
	spoutsCollectedOpp: number;
	bandsIn: number;
	bandsOut: number;
	wardenOrbitDeg: number;
	wardenOnAxisShotsFaced: number;
	wardenOnAxisBlocks: number;
	exclusions: number;
	dismissed: boolean;
	zoneSec: Record<Zone, number>;
	plusMinus: number;
}

export interface TeamStatLine {
	side: Side;
	teamId: string;
	points: number;
	pointsByTurn: number[];
	scores: number;
	scores1: number;
	scores2: number;
	shots: number;
	shots1: number;
	shots2: number;
	shotsInCone: number;
	scoresInCone: number;
	shotsLeading: number;
	shotsTrailing: number;
	missesBy: Record<ShotOutcome, number>;
	kickedScores: number;
	deflectedScores: number;
	stillShotAttempts: number;
	stillShotMade: number;
	assists: number;
	passes: number;
	passesComplete: number;
	wallPasses: number;
	wallPassesComplete: number;
	drops: number;
	/** Catches held after a juggle: the ball stayed, the beat before the next decision did not. */
	bobbles: number;
	/** Passes this player (this side) knocked down as a defender. */
	breakups: number;
	turnovers: number;
	turnoversBy: Record<TurnoverCause, number>;
	fouls: number;
	foulsMinor: number;
	foulsMajor: number;
	foulsInCone: number;
	foulsBy: Record<FoulType, number>;
	blocks: number;
	blocksAsWarden: number;
	intercepts: number;
	strips: number;
	ownScores: number;
	ownSpoutsCollected: number;
	oppScores: number;
	oppSpoutsCollected: number;
	spoutsCollected: number;
	spoutsContested: number;
	spoutLipToTouchSec: number;
	possessions: number;
	possessionSec: number;
	possessionRevolutions: number;
	wardenOrbitDegByTurn: number[];
	wardenOnAxisShotsFaced: number;
	wardenOnAxisBlocks: number;
	bandSwitches: number;
	subs: number;
	/** Possessions opened with each attack play and the points they produced (from `play` events). */
	playsCalled: Record<AttackPlayId, number>;
	pointsByPlay: Record<AttackPlayId, number>;
	/** Plays re-called after the Window passed the formation without a shot; opening calls live in `playsCalled`. */
	recalls: number;
	/** Possessions defended with each set and the points conceded during them. */
	setsCalled: Record<DefencePlayId, number>;
	pointsConcededBySet: Record<DefencePlayId, number>;
	exclusions: number;
	dismissals: number;
	ballsOverCoping: number;
	biggestLead: number;
	leadChanges: number;
}

export interface MatchStats {
	home: TeamStatLine;
	away: TeamStatLine;
	players: PlayerStatLine[];
}
