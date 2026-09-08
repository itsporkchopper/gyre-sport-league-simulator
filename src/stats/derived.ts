/**
 * TDD section 12.2 derived statistics. `null` when the denominator is empty so
 * the calibration harness can report PENDING rather than a false FAIL.
 */

import { resolveRuleset } from "../engine/ruleset";
import type { MatchStats, PlayerStatLine, TeamStatLine } from "./types";

const ratio = (num: number, den: number): number | null => (den > 0 ? num / den : null);

/** Points per revolution: team points / Keep revolutions while in possession. */
export const ppr = (t: TeamStatLine): number | null => ratio(t.points, t.possessionRevolutions);
/** Scores / shots taken from inside +-30 deg. */
export const coneConversion = (t: TeamStatLine | PlayerStatLine): number | null => ratio(t.scoresInCone, t.shotsInCone);
/** Shots from the leading half of the cone / shots from the trailing half. */
export const edgeRatio = (t: TeamStatLine | PlayerStatLine): number | null => ratio(t.shotsLeading, t.shotsTrailing);
/** Own Spouts collected / own scores. */
export const spoutRetention = (t: TeamStatLine): number | null => ratio(t.ownSpoutsCollected, t.ownScores);
/** Opponent Spouts collected / opponent scores. */
export const spoutSteal = (t: TeamStatLine): number | null => ratio(t.oppSpoutsCollected, t.oppScores);
/** Shots blocked by the Warden / opponent shots in cone while the Warden was on axis. */
export const wardenBlockRate = (x: TeamStatLine | PlayerStatLine): number | null =>
	ratio(x.wardenOnAxisBlocks, x.wardenOnAxisShotsFaced);
/** Revolutions orbited by the Warden per Turn. */
export const orbitLoad = (t: TeamStatLine): number[] => t.wardenOrbitDegByTurn.map((d) => d / 360);
/** Fouls with in_cone / total fouls. */
export const coneFoulRate = (t: TeamStatLine | PlayerStatLine): number | null => ratio(t.foulsInCone, t.fouls);
export const conversion1 = (t: TeamStatLine | PlayerStatLine): number | null => ratio(t.scores1, t.shots1);
export const conversion2 = (t: TeamStatLine | PlayerStatLine): number | null => ratio(t.scores2, t.shots2);
/**
 * Share of points from two-pointers (section 14 score-value trigger).
 *
 * Points AWARDED, not attempts by nominal value: `points` already carries law
 * 4.4 (a defender's deliberate touch resets a two to one), so everything that
 * is not a one-pointer is a two-pointer's points. The first draft wrote
 * `2 * (scores2 - deflectedScores) / points`, which was wrong three ways --
 * `deflectedScores` counts deflections at ANY radius, so inside-Cinder
 * one-pointers were subtracted from the two-point count; a deflected two still
 * contributes one point, not zero; and the 2 was hard-coded past the ruleset.
 * The result could go negative. `calibrate/measure.ts` always computed it this
 * way, so the two definitions of one normative statistic now agree.
 */
export const twoPointShare = (t: TeamStatLine): number | null => ratio(t.points - t.scores1, t.points);
export const passCompletion = (t: TeamStatLine | PlayerStatLine): number | null => ratio(t.passesComplete, t.passes);
export const wallPassCompletion = (t: TeamStatLine | PlayerStatLine): number | null =>
	ratio(t.wallPassesComplete, t.wallPasses);
/** Share of turnovers given away by the four-and-four (section 14's trigger). */
export const stepsSecondsShare = (t: TeamStatLine): number | null =>
	ratio(t.turnoversBy.steps + t.turnoversBy.seconds, t.turnovers);

// ---------------------------------------------------------------------------
// Per-possession team rates
//
// `possessions`, `possessionSec` and `possessionRevolutions` have been folded
// since the first stat model, but only `possessionRevolutions` was ever read
// (by `ppr`). Everything below is the pace family a league table needs to
// compare clubs that play at different speeds: two clubs on 80 points a match
// are not the same club if one of them takes forty more possessions to get
// there.
// ---------------------------------------------------------------------------

/** Points scored per possession: efficiency with pace divided out. */
export const pointsPerPossession = (t: TeamStatLine): number | null => ratio(t.points, t.possessions);
/** Mean seconds a possession lasts. TDD 12.2 calls one revolution its natural length. */
export const secondsPerPossession = (t: TeamStatLine): number | null => ratio(t.possessionSec, t.possessions);
/** Possessions per Turn: the club's pace, comparable across matches of different length. */
export const possessionsPerTurn = (t: TeamStatLine): number | null => ratio(t.possessions, t.pointsByTurn.length);
/** Share of possessions given away without a shot going up. */
export const turnoverRate = (t: TeamStatLine): number | null => ratio(t.turnovers, t.possessions);
/** Shots taken per possession. */
export const shotsPerPossession = (t: TeamStatLine): number | null => ratio(t.shots, t.possessions);
/** Share of scores that came off a pass. */
export const assistRate = (t: TeamStatLine | PlayerStatLine): number | null => ratio(t.assists, t.scores);
/** Points per shot: the one number that pays a two-pointer what it is worth. */
export const pointsPerShot = (t: TeamStatLine | PlayerStatLine): number | null => ratio(t.points, t.shots);

export interface DerivedTeamStats {
	ppr: number | null;
	coneConversion: number | null;
	edgeRatio: number | null;
	spoutRetention: number | null;
	spoutSteal: number | null;
	wardenBlockRate: number | null;
	orbitLoad: number[];
	coneFoulRate: number | null;
	conversion1: number | null;
	conversion2: number | null;
	twoPointShare: number | null;
	passCompletion: number | null;
	wallPassCompletion: number | null;
	stepsSecondsShare: number | null;
	pointsPerPossession: number | null;
	secondsPerPossession: number | null;
	possessionsPerTurn: number | null;
	turnoverRate: number | null;
	shotsPerPossession: number | null;
	assistRate: number | null;
	pointsPerShot: number | null;
}

export const deriveTeam = (t: TeamStatLine): DerivedTeamStats => ({
	ppr: ppr(t),
	coneConversion: coneConversion(t),
	edgeRatio: edgeRatio(t),
	spoutRetention: spoutRetention(t),
	spoutSteal: spoutSteal(t),
	wardenBlockRate: wardenBlockRate(t),
	orbitLoad: orbitLoad(t),
	coneFoulRate: coneFoulRate(t),
	conversion1: conversion1(t),
	conversion2: conversion2(t),
	twoPointShare: twoPointShare(t),
	passCompletion: passCompletion(t),
	wallPassCompletion: wallPassCompletion(t),
	stepsSecondsShare: stepsSecondsShare(t),
	pointsPerPossession: pointsPerPossession(t),
	secondsPerPossession: secondsPerPossession(t),
	possessionsPerTurn: possessionsPerTurn(t),
	turnoverRate: turnoverRate(t),
	shotsPerPossession: shotsPerPossession(t),
	assistRate: assistRate(t),
	pointsPerShot: pointsPerShot(t),
});

// ---------------------------------------------------------------------------
// Player rates
//
// Every player number in the box score was a raw count, so a reserve who
// played six minutes and a starter who played forty-five were compared with
// the same yardstick. Nothing here is new information: it is the counts the
// fold already produces, divided by the exposure that earned them.
//
// The rate basis is regulation, read off the ruleset rather than restated, so
// a variant that changes the Turn length changes the basis with it.
// ---------------------------------------------------------------------------

const REGULATION = resolveRuleset();
/** Regulation running-clock seconds (TDD 1.1: `turns * turnSeconds`). The per-match rate basis. */
export const REGULATION_SEC = REGULATION.turns * REGULATION.turnSeconds;

/**
 * The most a per-match rate is allowed to extrapolate.
 *
 * A player with eleven seconds and one score does not lead the league at 245
 * points a match; he has no rate yet. Rather than pick a minutes floor by
 * feel, the rule is stated where it bites: no count is multiplied by more than
 * ten. A season leaderboard wants a far stricter qualifier than that and
 * applies its own (`AWARD_MIN_GP_SHARE`, and the per-key minimums in
 * `LEADER_KEYS`); this floor only stops a box score printing a fiction.
 */
export const RATE_EXTRAPOLATION_MAX = 10;

/** Seconds of exposure below which a per-match rate is not reported. */
export const RATE_FLOOR_SEC = REGULATION_SEC / RATE_EXTRAPOLATION_MAX;

/** A count scaled to a full regulation match of exposure. `null` under a floor of playing time. */
export const perFullMatch = (count: number, secondsPlayed: number, floorSec = RATE_FLOOR_SEC): number | null =>
	secondsPlayed >= floorSec ? (count * REGULATION_SEC) / secondsPlayed : null;

/**
 * What a player's rates need from the rest of his side: how many possessions
 * the club had, and how many player-seconds it spread over the seven shirts.
 * Built once per side rather than recomputed per player.
 */
export interface SideContext {
	possessions: number;
	sideSecondsPlayed: number;
}

export const sideContext = (t: TeamStatLine, side: readonly PlayerStatLine[]): SideContext => ({
	possessions: t.possessions,
	sideSecondsPlayed: side.reduce((a, x) => a + x.secondsPlayed, 0),
});

/**
 * Share of his side's possessions a player ended -- with a shot or a turnover.
 * Basketball's usage rate, taken over possessions rather than minutes because
 * Gyre's clock does not stop and minutes are a poor proxy for touches. The
 * player's share of the side's playing time scales the denominator, so a
 * reserve is measured against the possessions he was actually on for.
 */
export const usageRate = (p: PlayerStatLine, ctx: SideContext): number | null => {
	if (ctx.possessions <= 0 || ctx.sideSecondsPlayed <= 0 || p.secondsPlayed <= 0) return null;
	return ratio(p.shots + p.turnovers, ctx.possessions * (p.secondsPlayed / ctx.sideSecondsPlayed));
};

export interface DerivedPlayerStats {
	/** Counts per regulation match of exposure; `null` below `RATE_FLOOR_SEC`. */
	pointsPer: number | null;
	shotsPer: number | null;
	assistsPer: number | null;
	turnoversPer: number | null;
	blocksPer: number | null;
	interceptsPer: number | null;
	stripsPer: number | null;
	spoutsPer: number | null;
	foulsPer: number | null;
	distancePerMatchM: number | null;
	/** Efficiency, not volume. */
	pointsPerShot: number | null;
	conversion1: number | null;
	conversion2: number | null;
	coneConversion: number | null;
	passCompletion: number | null;
	wallPassCompletion: number | null;
	assistRate: number | null;
	wardenBlockRate: number | null;
	/** Turnovers per shot: how dearly a player pays for his touches. */
	turnoverPerShot: number | null;
	/** Share of the side's possessions the player ended. Needs the side context. */
	usageRate: number | null;
	/** Share of the match spent wearing the bands. */
	wardenShare: number | null;
}

export const derivePlayer = (p: PlayerStatLine, ctx?: SideContext): DerivedPlayerStats => {
	const per = (n: number): number | null => perFullMatch(n, p.secondsPlayed);
	return {
		pointsPer: per(p.points),
		shotsPer: per(p.shots),
		assistsPer: per(p.assists),
		turnoversPer: per(p.turnovers),
		blocksPer: per(p.blocks),
		interceptsPer: per(p.intercepts),
		stripsPer: per(p.strips),
		spoutsPer: per(p.spoutsCollected),
		foulsPer: per(p.fouls),
		distancePerMatchM: per(p.distanceM),
		pointsPerShot: pointsPerShot(p),
		conversion1: conversion1(p),
		conversion2: conversion2(p),
		coneConversion: coneConversion(p),
		passCompletion: passCompletion(p),
		wallPassCompletion: wallPassCompletion(p),
		assistRate: assistRate(p),
		wardenBlockRate: wardenBlockRate(p),
		turnoverPerShot: ratio(p.turnovers, p.shots),
		usageRate: ctx ? usageRate(p, ctx) : null,
		wardenShare: ratio(p.secondsAsWarden, p.secondsPlayed),
	};
};

/** Every player line in a match, keyed by player id, with each side's context applied. */
export const derivePlayers = (stats: MatchStats): Record<string, DerivedPlayerStats> => {
	const home = stats.players.filter((p) => p.side === "home");
	const away = stats.players.filter((p) => p.side === "away");
	const ctx = { home: sideContext(stats.home, home), away: sideContext(stats.away, away) };
	const out: Record<string, DerivedPlayerStats> = {};
	for (const p of stats.players) out[p.playerId] = derivePlayer(p, ctx[p.side]);
	return out;
};
