/**
 * League knobs.
 *
 * The match engine reads TDD numbers from `src/geometry/constants.ts` and
 * `src/engine/ruleset.ts`; nothing above a match had a home for its own
 * numbers, so the first drafts of the league layer scattered roster sizes,
 * cap figures and injury rates through the modules that used them. Every
 * league-level number lives here, banner-organised, with the reason it has
 * the value it has. The TDD is silent on competitions and economy (section 6
 * only fixes seven on the pitch and up to five substitutes), so these are
 * design decisions, not transcriptions, and say so.
 */

import type { GyreCompositeKey } from "../attributes/composites";

// ---------------------------------------------------------------------------
// Squad and matchday (TDD section 6: seven on the pitch, up to five substitutes)
// ---------------------------------------------------------------------------

/** Seven starters plus five substitutes: the seam's roster maximum. */
export const MATCHDAY_SQUAD = 12;
export const ON_PITCH = 7;
export const BENCH_MAX = 5;
/** A full matchday squad must survive two absences without playing anyone hurt. */
export const ROSTER_MIN = 12;
/** Four spare bodies is the depth a 30-matchday season with ~11 absences a club needs. */
export const ROSTER_MAX = 16;
export const INITIAL_ROSTER = 14;
/** Multiplier applied when a club has fewer than seven fit players and must field an injured one. */
export const EMERGENCY_PLAY_HURT_KNOCK = 0.9;
/** Composites a knock or emergency appearance degrades. */
export const KNOCK_KEYS: readonly GyreCompositeKey[] = ["pace", "lateral", "conditioning"];

// ---------------------------------------------------------------------------
// Competition shape (design decisions; the TDD defines no competition)
// ---------------------------------------------------------------------------

export const DEFAULT_TEAMS = 16;
/** Double round robin: every pair meets home and away, 30 matchdays at 16 clubs. */
export const DEFAULT_ROUNDS_PER_OPPONENT = 2;
export const DEFAULT_PLAYOFF_TEAMS = 8;
/** Best-of lengths per round, quarter-finals first. */
export const DEFAULT_BEST_OF: readonly number[] = [3, 5, 7];
/** Share of the regular season after which no trades may be made. */
export const TRADE_DEADLINE_SHARE = 0.7;
/** Matchdays between CPU trade rounds; the market is a trickle, not a daily churn. */
export const TRADE_CADENCE_MATCHDAYS = 5;
export const CPU_TRADES_PER_ROUND_MAX = 2;

// ---------------------------------------------------------------------------
// Economy (abstract currency, soft cap)
// ---------------------------------------------------------------------------

/** A 14-man squad at the population centre costs about 88: room for one star under the cap. */
export const SALARY_CAP = 100;
export const CAP_FLOOR = 70;
/** Re-signing and minimum deals may exceed the soft cap but never this ceiling. */
export const HARD_PAYROLL_MAX = 130;
export const CONTRACT_MIN = 1;
export const CONTRACT_MAX = 25;
export const CONTRACT_YEARS_MAX = 4;
/**
 * Ask curve anchors. Generated values centre near 55.8 (sd 5.9, top decile 63, best 73;
 * measured on seed "c"), so replacement level is 45 and a 75 is a max player. The curve is
 * quadratic between them: a squad of fourteen at the centre costs about 72, inside the floor
 * and the cap, and a star costs a real share of the cap.
 */
export const ASK_VALUE_LO = 45;
export const ASK_VALUE_HI = 75;
export const ASK_CURVE_EXPONENT = 2;
export const ROOKIE_SCALE_TOP = 8;
export const ROOKIE_SCALE_DECAY = 0.9;
export const ROOKIE_SCALE_FLOOR = 2;
export const ROOKIE_YEARS_R1 = 3;
export const ROOKIE_SECOND_ROUND = 1;
export const ROOKIE_YEARS_R2 = 2;
/** A CPU club keeps an expiring player whose noisy value clears replacement level. */
export const RESIGN_KEEP_VALUE = 45;
/** Noise on the club's read of a player's value when deciding to keep him, as a share of value. */
export const RESIGN_NOISE_SD = 0.05;
/** Share of the current season's amount charged to the cap when a player is waived, this season only. */
export const WAIVE_CHARGE_SHARE = 0.5;
export const FA_ROUNDS = 4;
/** An unsigned free agent lowers the ask by this factor each round. */
export const FA_ASK_DECAY = 0.85;
/** A club bidding at its weakest role bids up to this multiple of the ask. */
export const FA_NEED_PREMIUM = 1.15;
/** Currency units of appeal per point of team strength above the league mean. */
export const FA_PREF_TEAM_STRENGTH = 0.15;
export const FA_PREF_NOISE_SD = 0.5;

// ---------------------------------------------------------------------------
// Trades
// ---------------------------------------------------------------------------

/** A CPU club accepts only if its own value delta clears this margin: the no-fleecing rule. */
export const TRADE_ACCEPT_MARGIN = 2.0;
/** Over-cap clubs may take back at most outgoing * match + slack. */
export const TRADE_SALARY_MATCH = 1.25;
export const TRADE_SALARY_SLACK = 1;
export const TRADE_YOUTH_PREMIUM = 0.8;
export const TRADE_YOUTH_AGE = 26;
export const TRADE_AGE_DISCOUNT = 1.2;
export const TRADE_AGE_START = 30;
/** Contract surplus (ask minus amount) counts this share per remaining year. */
export const TRADE_SURPLUS_WEIGHT = 0.5;
/** Value a club adds for an incoming player per point he improves its weakest starting role. */
export const TRADE_NEED_GAIN = 0.6;
/** Share of value a club puts on a player who is third or deeper at his best role. */
export const TRADE_SURPLUS_DISCOUNT = 0.75;
/** A CPU club will not send a player out for longer than this many matches. */
export const TRADE_MAX_INJURED_MATCHES = 6;
/** CPU pick noise, in value units. */
export const DRAFT_PICK_NOISE_SD = 1.0;

// ---------------------------------------------------------------------------
// Injuries (league-level; the engine emits no injury events)
// ---------------------------------------------------------------------------

/** Per full match played: about eleven absences a club a season, so depth matters. */
export const INJURY_BASE_PER_MATCH = 0.03;
/** Log-rate swing per unit of (robustness - 50) / 50; 50 is the composite identity, not an engine centre. */
export const INJURY_ROBUSTNESS_GAIN = 1.2;
export const INJURY_SEVERITY: Readonly<Record<"knock" | "minor" | "major", number>> = { knock: 0.6, minor: 0.3, major: 0.1 };
export const INJURY_MINOR_MATCHES: readonly [number, number] = [1, 3];
export const INJURY_MAJOR_MATCHES: readonly [number, number] = [4, 12];
export const KNOCK_MULT = 0.94;
export const KNOCK_RECOVERY_PER_MATCH = 0.02;
/** Matches of recovery the off-season is worth. */
export const OFFSEASON_RECOVERY_MATCHES = 10;
/** Regulation running-clock seconds; a full match of exposure. */
export const FULL_MATCH_SEC = 2700;

// ---------------------------------------------------------------------------
// Discipline (TDD 7.8 defines the dismissal; the ban is a league rule)
// ---------------------------------------------------------------------------

export const DISMISSAL_BAN_MATCHES = 1;
export const MAJORS_ACCUMULATION_THRESHOLD = 8;
export const ACCUMULATION_BAN_MATCHES = 1;

// ---------------------------------------------------------------------------
// Development and retirement (mirrors the generation curve in src/player/age.ts)
// ---------------------------------------------------------------------------

export const DEV_NOISE_SD = 1.5;
/** Extra points per year per unit of the hidden growth scalar, tapering to zero at GROWTH_END_AGE. */
export const GROWTH_GAIN = 0.6;
export const GROWTH_START_AGE = 18;
export const GROWTH_END_AGE = 27;
export const GROWTH_CLAMP = 2;
export const RATING_FLOOR = 10;
export const RATING_CEIL = 100;
/** Piecewise-linear retirement hazard by age; 1.0 means certain. */
export const RETIRE_HAZARD: readonly (readonly [number, number])[] = [
	[30, 0.05],
	[32, 0.12],
	[34, 0.3],
	[36, 0.6],
	[38, 1.0],
];
export const RETIRE_LOW_VALUE_LINE = 45;
/** Added hazard per ten value points under the line. */
export const RETIRE_LOW_VALUE_BONUS = 0.1;
/** Added hazard for an unsigned player over thirty. */
export const RETIRE_UNSIGNED_OVER_30 = 0.5;
/** Hazard for an unsigned player below this value at any age: he leaves the game rather than wait. */
export const RETIRE_UNSIGNED_MARGINAL = 0.5;
export const RETIRE_UNSIGNED_VALUE_LINE = 50;

// ---------------------------------------------------------------------------
// Draft
// ---------------------------------------------------------------------------

export const DRAFT_AGE_RANGE: readonly [number, number] = [18, 21];
/** Three per club against two rounds: one undrafted prospect per club feeds the market every year. */
export const DRAFT_CLASS_PER_TEAM = 3;
export const DRAFT_ROUNDS = 2;
export const DRAFT_QUALITY_SD = 0.1;
/** Lottery weights for the non-playoff clubs, worst record first; clubs beyond the list weigh 1. */
export const LOTTERY_WEIGHTS: readonly number[] = [14, 14, 14, 12.5, 10.5, 9, 7.5, 6];
export const LOTTERY_PICKS = 3;

// ---------------------------------------------------------------------------
// Awards and records (RNG-free)
// ---------------------------------------------------------------------------

/** Share of regular-season matchdays a player must appear in to qualify. */
export const AWARD_MIN_GP_SHARE = 0.6;
/** Share of a full match a Warden must average in the Ring to qualify for Best Warden. */
export const AWARD_WARDEN_MIN_SECONDS_SHARE = 0.4;
export const MVP_WEIGHTS = {
	points: 1,
	assists: 1.5,
	intercepts: 1.2,
	strips: 1.2,
	blocks: 1.0,
	turnovers: -1.0,
	plusMinus: 0.5,
	teamWins: 0.3,
} as const;
export const LEADERS_PER_KEY = 5;

// ---------------------------------------------------------------------------
// Persistence
// ---------------------------------------------------------------------------

/** Human fixtures whose full event stream is kept for play-by-play. */
export const EVENT_WINDOW_DEFAULT = 5;
/** Seasons of per-match box scores retained; totals and records persist forever. */
export const BOX_SCORE_SEASONS_KEPT = 3;
