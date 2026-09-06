/**
 * TDD section 12.2 derived statistics. `null` when the denominator is empty so
 * the calibration harness can report PENDING rather than a false FAIL.
 */

import type { PlayerStatLine, TeamStatLine } from "./types";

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
});
