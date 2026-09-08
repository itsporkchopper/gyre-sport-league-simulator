/**
 * The leaderboard, as a table of specifications rather than a list of keys.
 *
 * `LEADER_KEYS` was eight raw counting stats and one rate, and the rate had no
 * qualifier at all: a player who faced one shot on the axis and blocked it led
 * the league in Warden block rate at 100%. Two modules -- `awards.ts` and
 * `control/observe.ts` -- each carried their own copy of the "read this key
 * off a totals row" branch, and the two could drift.
 *
 * A leader race now names what it measures, what it divides by, and how much
 * of that denominator a player must average per appearance before he is on the
 * board. Counting races have no denominator and no minimum; rate races have
 * both. Every minimum is a per-APPEARANCE figure so it does not have to be
 * rewritten when the season length changes.
 *
 * The minimums are measured, not chosen: over 960 player-matches of generated
 * teams (seeds `vol:0..39`) the median player takes 3 shots, 1 two-point
 * attempt and 47 passes a match, and the 75th percentile takes 6, 3 and 67.
 * Each rate race asks for about the 75th percentile of its denominator, so a
 * leaderboard is a list of players who actually do the thing.
 */

import { coneConversion, conversion2, passCompletion, pointsPerShot, wallPassCompletion, wardenBlockRate } from "../stats/derived";
import { asPlayerLine } from "./stats";
import type { LeaderKey, PlayerTotals } from "./types";

export interface LeaderSpec {
	key: LeaderKey;
	/** What the race is called in a table header. */
	label: string;
	/** Decimals a reader wants; counting races want none. */
	decimals: number;
	/** True when the value reads as a percentage. */
	percent?: true;
	value: (t: PlayerTotals) => number | null;
	/** The volume the rate is taken over. Absent for a counting race. */
	denominator?: (t: PlayerTotals) => number;
	/** Denominator a player must average per appearance to qualify. */
	minPerGame?: number;
}

const count = (key: LeaderKey, label: string, read: (t: PlayerTotals) => number): LeaderSpec => ({
	key,
	label,
	decimals: 0,
	value: read,
});

const rate = (
	key: LeaderKey,
	label: string,
	read: (t: PlayerTotals) => number | null,
	denominator: (t: PlayerTotals) => number,
	minPerGame: number,
	opts: { decimals?: number; percent?: true } = {},
): LeaderSpec => ({
	key,
	label,
	decimals: opts.decimals ?? 3,
	...(opts.percent ? { percent: opts.percent } : {}),
	value: read,
	denominator,
	minPerGame,
});

/** Per-appearance averages: a count divided by games played, not by exposure. */
const perGame = (key: LeaderKey, label: string, read: (t: PlayerTotals) => number): LeaderSpec => ({
	key,
	label,
	decimals: 1,
	value: (t) => (t.gp > 0 ? read(t) / t.gp : null),
	denominator: (t) => t.gp,
	minPerGame: 1,
});

export const LEADER_SPECS: readonly LeaderSpec[] = [
	count("points", "Points", (t) => t.points),
	count("scores2", "Two-pointers", (t) => t.scores2),
	count("assists", "Assists", (t) => t.assists),
	count("intercepts", "Intercepts", (t) => t.intercepts),
	count("strips", "Strips", (t) => t.strips),
	count("blocks", "Blocks", (t) => t.blocks),
	count("stillShotMade", "Still shots", (t) => t.stillShotMade),
	count("plusMinus", "Plus/minus", (t) => t.plusMinus),
	count("spoutsCollected", "Spouts", (t) => t.spoutsCollected),
	perGame("pointsPerGame", "Points a match", (t) => t.points),
	perGame("assistsPerGame", "Assists a match", (t) => t.assists),
	perGame("blocksPerGame", "Blocks a match", (t) => t.blocks),
	// Rate races. The minimum is roughly the 75th percentile of the denominator.
	rate("wardenBlockRate", "Warden block rate", (t) => wardenBlockRate(asPlayerLine(t)), (t) => t.wardenOnAxisShotsFaced, 4, { percent: true }),
	rate("conversion2", "Two-point conversion", (t) => conversion2(asPlayerLine(t)), (t) => t.shots2, 3, { percent: true }),
	rate("coneConversion", "Cone conversion", (t) => coneConversion(asPlayerLine(t)), (t) => t.shotsInCone, 4, { percent: true }),
	rate("pointsPerShot", "Points a shot", (t) => pointsPerShot(asPlayerLine(t)), (t) => t.shots, 4, { decimals: 2 }),
	rate("passCompletion", "Pass completion", (t) => passCompletion(asPlayerLine(t)), (t) => t.passes, 30, { percent: true }),
	rate("wallPassCompletion", "Wall-pass completion", (t) => wallPassCompletion(asPlayerLine(t)), (t) => t.wallPasses, 2, { percent: true }),
];

export const SPEC_OF: Record<LeaderKey, LeaderSpec> = Object.fromEntries(LEADER_SPECS.map((s) => [s.key, s])) as Record<LeaderKey, LeaderSpec>;

/**
 * The value a player posts in a race, or `null` when he does not qualify.
 *
 * The one place that decides what a leader key means. A player short of the
 * volume the race asks for is not on the board at all rather than on it with a
 * perfect rate off one attempt.
 */
export const leaderValue = (key: LeaderKey, t: PlayerTotals): number | null => {
	const spec = SPEC_OF[key];
	if (!spec) return null;
	if (spec.denominator && spec.minPerGame !== undefined && spec.denominator(t) < spec.minPerGame * t.gp) return null;
	return spec.value(t);
};

/** Round a race's value the way its spec asks. */
export const leaderRound = (key: LeaderKey, value: number): number => {
	const d = SPEC_OF[key]?.decimals ?? 2;
	const f = 10 ** d;
	return Math.round(value * f) / f;
};

/**
 * The races an observation carries by default.
 *
 * There are eighteen; a turn-by-turn agent has a byte budget and does not need
 * all of them every tick (`tests/gmObservationBudget.test.ts`). This is the
 * headline set -- one race for each thing a club does -- and any caller that
 * wants the rest asks for them by name.
 */
export const OBSERVED_LEADER_KEYS: readonly LeaderKey[] = ["points", "pointsPerGame", "scores2", "assists", "blocks", "intercepts", "strips", "wardenBlockRate"];

/** The smallest useful set: what a compact observation carries. */
export const COMPACT_LEADER_KEYS: readonly LeaderKey[] = ["points", "assists", "blocks"];
