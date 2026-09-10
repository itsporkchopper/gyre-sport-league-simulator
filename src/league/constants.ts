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

import { REGULATION_SEC } from "../stats/derived";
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
/**
 * The composites a knock drags down when the site is unknown -- the shape the
 * model had before injuries had sites at all, kept as the fallback so an
 * `Injury` restored from an older save still plays through correctly.
 */
export const KNOCK_KEYS: readonly GyreCompositeKey[] = ["pace", "lateral", "conditioning"];

/**
 * Where a player gets hurt.
 *
 * Every injury used to drag the same three composites down by the same 0.94,
 * so a hand and a hamstring were the same event with a different name -- and
 * the name was not even recorded. A site carries its own knock-out mix (an
 * ankle is usually a knock; a knee usually is not) and its own set of
 * composites, so a shooter with a bad wrist loses his shot rather than his
 * legs. Weights are the share of injuries at each site.
 */
export interface InjurySite {
	id: InjurySiteId;
	/** How the site reads in a news line: "picked up an ANKLE knock". */
	label: string;
	weight: number;
	/** Multipliers on `INJURY_SEVERITY`; a site that rarely plays through skews long. */
	severity: Readonly<Record<"knock" | "minor" | "major", number>>;
	knocks: readonly GyreCompositeKey[];
}

export type InjurySiteId = "ankle" | "hamstring" | "knee" | "shoulder" | "wrist" | "back" | "head";

export const INJURY_SITES: readonly InjurySite[] = [
	{ id: "ankle", label: "ankle", weight: 0.24, severity: { knock: 1.3, minor: 1, major: 0.5 }, knocks: ["pace", "lateral"] },
	{ id: "hamstring", label: "hamstring", weight: 0.2, severity: { knock: 0.9, minor: 1.3, major: 0.8 }, knocks: ["pace", "conditioning"] },
	{ id: "knee", label: "knee", weight: 0.1, severity: { knock: 0.3, minor: 0.9, major: 3 }, knocks: ["pace", "lateral", "conditioning"] },
	{ id: "shoulder", label: "shoulder", weight: 0.14, severity: { knock: 1, minor: 1.1, major: 1.2 }, knocks: ["shooting", "range", "passing"] },
	{ id: "wrist", label: "wrist", weight: 0.14, severity: { knock: 1.4, minor: 1, major: 0.6 }, knocks: ["handling", "shooting"] },
	{ id: "back", label: "back", weight: 0.12, severity: { knock: 1.1, minor: 1.1, major: 0.9 }, knocks: ["conditioning", "frame"] },
	{ id: "head", label: "head", weight: 0.06, severity: { knock: 0.4, minor: 1.6, major: 0.7 }, knocks: ["timing", "poise"] },
];

// ---------------------------------------------------------------------------
// Competition shape (design decisions; the TDD defines no competition)
// ---------------------------------------------------------------------------

export const DEFAULT_TEAMS = 16;
/** Double round robin: every pair meets home and away, 30 matchdays at 16 clubs. */
export const DEFAULT_ROUNDS_PER_OPPONENT = 2;
export const DEFAULT_PLAYOFF_TEAMS = 8;
/** Best-of lengths per round, quarter-finals first. */
export const DEFAULT_BEST_OF: readonly number[] = [3, 5, 5];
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
/**
 * The rookie scale, as a SHARE of the salary cap.
 *
 * It used to be absolute currency -- 8 at the top, floor 2 -- so a league
 * configured with a cap of 200 paid its first pick the same 8 it paid at 100,
 * and the whole scale quietly became a minimum deal. At the default cap of
 * 100 these shares reproduce the old numbers exactly.
 *
 * The second round stays flat at the contract minimum on purpose. Sliding it
 * by pick would be more realistic and would also make a second-round deal stop
 * being a minimum deal -- and `canSign` lets a capped club sign a minimum and
 * nothing else, so a club at the ceiling would be unable to sign the player it
 * had just drafted. That needs a rookie-deal exemption in the cap rules before
 * the scale can move, not a bigger number here.
 */
export const ROOKIE_SCALE_TOP_SHARE = 0.08;
export const ROOKIE_SCALE_DECAY = 0.9;
export const ROOKIE_SCALE_FLOOR_SHARE = 0.02;
export const ROOKIE_YEARS_R1 = 3;
export const ROOKIE_SECOND_ROUND_SHARE = 0.01;
export const ROOKIE_YEARS_R2 = 2;

/**
 * Guarantees, and what a club owes a player it cuts.
 *
 * `waiveCharge` charged half of ONE season whatever was left on the deal, so
 * cutting a four-year contract cost exactly what cutting a one-year contract
 * cost and a bad long signing was free to walk away from. A contract now
 * carries the last season whose money is owed regardless, and waiving pays
 * `WAIVE_CHARGE_SHARE` of the season being played plus every guaranteed season
 * after it, booked against those seasons -- dead money that follows the club
 * forward instead of vanishing.
 *
 * How much of a deal is guaranteed scales with what it pays. A minimum deal is
 * guaranteed for its first season only; a deal at or above
 * `GUARANTEE_FULL_SHARE` of the cap is guaranteed to the end. That is the
 * leverage a player has: the bigger the number the club agreed to, the more of
 * it it is stuck with.
 */
export const GUARANTEE_FULL_SHARE = 0.15;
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
/**
 * Base per-appearance injury chance for a league-average body.
 *
 * Was a flat 0.03 when exposure and robustness were the whole hazard. Age and
 * fragility multiply it, and both are one-sided -- neither ever makes a player
 * safer than the base -- so leaving 0.03 alone raised the league-wide rate by
 * 8%. There is no TDD section on injuries to anchor a rate against, so the
 * discipline is to hold the league where it was calibrated and let the new
 * terms decide WHO gets hurt rather than how many: 0.0277 restores 4.6
 * injuries per club-season, measured over 96 club-seasons at 12 clubs
 * (`inj:0..7`, quick engine).
 */
export const INJURY_BASE_PER_MATCH = 0.0277;
/** Log-rate swing per unit of (robustness - 50) / 50; 50 is the composite identity, not an engine centre. */
export const INJURY_ROBUSTNESS_GAIN = 1.2;
export const INJURY_SEVERITY: Readonly<Record<"knock" | "minor" | "major", number>> = { knock: 0.6, minor: 0.3, major: 0.1 };
export const INJURY_MINOR_MATCHES: readonly [number, number] = [1, 3];
export const INJURY_MAJOR_MATCHES: readonly [number, number] = [4, 12];
export const KNOCK_MULT = 0.94;
export const KNOCK_RECOVERY_PER_MATCH = 0.02;

/**
 * Age and the injury rate.
 *
 * The hazard was exposure and robustness alone, so a 35-year-old and a
 * 22-year-old with the same composite were equally likely to pull up. The knee
 * is 28 because that is where `player/age.ts` already starts taking athletic
 * attributes away -- the two models now agree about when a body stops being
 * young rather than each choosing its own age.
 */
export const INJURY_AGE_KNEE = 28;
/** Log-rate rise per year past the knee. */
export const INJURY_AGE_GAIN = 0.09;

/**
 * Fragility: what a body remembers.
 *
 * A player who has broken down before breaks down again, and nothing in the
 * old model carried anything from one injury to the next. `career.fragility`
 * rises when a player is hurt, in proportion to how badly, and decays over the
 * summer. It is optional on the career: absent is zero and reproduces the old
 * hazard exactly.
 */
export const INJURY_FRAGILITY_GAIN: Readonly<Record<"knock" | "minor" | "major", number>> = { knock: 0.03, minor: 0.1, major: 0.3 };
export const INJURY_FRAGILITY_CAP = 1;
/** Share of accumulated fragility that survives an offseason. */
export const INJURY_FRAGILITY_CARRY = 0.55;
/** Rate multiplier at full fragility. */
export const INJURY_FRAGILITY_RISK = 0.9;
/** Matches of recovery the off-season is worth. */
export const OFFSEASON_RECOVERY_MATCHES = 10;
/**
 * Regulation running-clock seconds; a full match of exposure. Taken from the
 * ruleset (`turns * turnSeconds`) rather than restated as 2700, so a variant
 * that shortens the Turn shortens what the league calls a full match too.
 */
export const FULL_MATCH_SEC = REGULATION_SEC;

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

/**
 * A draft class is not a bell curve.
 *
 * Every prospect used to draw `gaussTruncated(1, 0.1, 0.75, 1.25)` from the
 * same distribution, so no class was ever stronger than another, there was no
 * top of the board worth tanking for, and the difference between the first
 * pick and the twentieth was a run of luck rather than a tier. The tiers below
 * are shaped so the class MEAN is still 1.0 and the overall spread is still
 * about 0.10 -- the same population, redistributed -- so nothing about league
 * balance moves; what moves is that a class now has a top of it.
 *
 * Shares must sum to 1 and the share-weighted centre must be 1.0
 * (`draft.test.ts` holds both).
 */
export const DRAFT_TIERS: readonly { share: number; center: number; sd: number }[] = [
	{ share: 0.05, center: 1.24, sd: 0.04 },
	{ share: 0.15, center: 1.12, sd: 0.04 },
	{ share: 0.35, center: 1.02, sd: 0.05 },
	{ share: 0.45, center: 0.92, sd: 0.06 },
];
export const DRAFT_QUALITY_RANGE: readonly [number, number] = [0.72, 1.38];

/** How much whole classes differ from one another; drawn once per draft. */
export const DRAFT_CLASS_STRENGTH_SD = 0.05;
export const DRAFT_CLASS_STRENGTH_CLAMP = 0.12;

/**
 * Every class is short of one role and long on another, so the scarcity term
 * in `cpuPick` measures a shortage that exists rather than one the draw
 * happened not to produce. Multipliers on the mold weights of the two roles.
 */
export const DRAFT_ROLE_SCARCE_MULT = 0.45;
export const DRAFT_ROLE_GLUT_MULT = 1.8;

/**
 * A club's view of a prospect.
 *
 * `cpuPick` drew its scouting noise from the pick's own stream once per
 * prospect per call, in list order -- so as prospects came off the board the
 * noise on everyone left was re-rolled, and a club's opinion of a player
 * changed with every pick made anywhere in the room. A board is now drawn once
 * per (club, prospect) and holds for the whole draft, which is what makes a
 * reach a reach and a bust a bust: a club that over-rates a man over-rates him
 * when his turn comes.
 */
export const DRAFT_BOARD_NOISE_SD = 1.0;
/**
 * Lottery odds, generated for however many clubs missed the playoffs.
 *
 * The weights were a hard-coded list of eight with "clubs beyond the list
 * weigh 1", so in a 32-club league every non-playoff club past the eighth
 * worst had identical odds and there was nothing to separate a bad season from
 * a catastrophic one. The shape is the same anti-tanking design the list
 * encoded -- the worst few share the top odds so there is no prize for
 * finishing last rather than third-last -- expressed as parameters instead.
 *
 * At eight entrants this reproduces the old list to within half a point:
 * 14, 14, 14, 12.0, 10.4, 8.9, 7.7, 6.6 against 14, 14, 14, 12.5, 10.5, 9,
 * 7.5, 6.
 */
export const LOTTERY_FLAT_TOP = 3;
export const LOTTERY_TOP_WEIGHT = 14;
export const LOTTERY_DECAY = 0.86;
export const LOTTERY_MIN_WEIGHT = 1;

/** Picks drawn by lottery, as a share of the entrants; three at the usual eight. */
export const LOTTERY_PICKS_SHARE = 0.375;
export const LOTTERY_PICKS_MAX = 4;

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

/**
 * Best Warden. The weights were inline in `wardenScore` beside an `mvpScore`
 * that reads its own named block, so the one award nobody could tune was the
 * one about the position the sport is built around.
 *
 * `blocksAsWarden` is the volume, `wardenOnAxisBlocks` the hard half of it
 * (5.5: on the axis he is the last man), `blockRate` the efficiency behind
 * both, and `plusMinus` a small nod to the Keep staying shut while he wore the
 * bands. The rate is scaled by `AWARD_RATE_POINTS` because it is a fraction
 * and everything beside it is a count.
 */
export const WARDEN_WEIGHTS = {
	blocksAsWarden: 1,
	onAxisBlocks: 0.5,
	blockRate: 20,
	plusMinus: 0.1,
} as const;

/**
 * Defender of the Year: the defensive work that is NOT the Warden's.
 *
 * Best Warden already honours the bands, so a block made while wearing them
 * counts here at a discount and the award goes to the man who takes the ball
 * off people in open play. Fouling is how a poor defender fakes the numbers,
 * so it is charged.
 */
export const DEFENSIVE_WEIGHTS = {
	intercepts: 1.4,
	strips: 1.4,
	blocksOpenPlay: 1.2,
	blocksAsWarden: 0.4,
	spoutsCollectedOpp: 0.6,
	fouls: -0.4,
} as const;

/** Share of the season a player must have played the PREVIOUS year to be judged improved. */
export const IMPROVED_MIN_PRIOR_GP_SHARE = 0.25;
/** Points a match of improvement below which the race is not worth holding. */
export const IMPROVED_MIN_GAIN = 0.5;

/**
 * Ballot shares are a softmax over the candidates' scores at a temperature of
 * one standard deviation of that field. It is not a simulated electorate --
 * awards are RNG-free and there is nobody to poll -- it is a scale-invariant
 * reading of how close the race was, which is the thing a reader wants and the
 * raw scores do not give.
 */
export const VOTES_PER_AWARD = 5;

// ---------------------------------------------------------------------------
// Persistence
// ---------------------------------------------------------------------------

/** Human fixtures whose full event stream is kept for play-by-play. */
export const EVENT_WINDOW_DEFAULT = 5;
/** Seasons of per-match box scores retained; totals and records persist forever. */
export const BOX_SCORE_SEASONS_KEPT = 3;

// ---------------------------------------------------------------------------
// Front office and coaches. Windows and horizons are club identity; every
// number here is a design choice recorded in docs/design/06-ai.md.
// ---------------------------------------------------------------------------

/** Seasons ahead a club values a player by window; the neutral (absent) front office looks at today only. */
export const HORIZON_BY_WINDOW: Readonly<Record<"contend" | "retool" | "rebuild", number>> = { contend: 1, retool: 2, rebuild: 4 };
/** Window score thresholds (0..1 composite of strength rank, recent finish, ambition and core age). */
export const WINDOW_CONTEND_AT = 0.6;
export const WINDOW_REBUILD_AT = 0.35;
/** A window younger than this many seasons only flips on an unambiguous reading. */
export const WINDOW_MIN_SEASONS = 2;
export const WINDOW_UNAMBIGUOUS = 0.12;
/** Core age at which the window score starts to fall, and the full penalty. */
export const CORE_AGE_START = 29;
export const CORE_AGE_PENALTY = 0.3;
/** Fraction of hidden growth a neutral front office reads; scouting scales it. */
export const GROWTH_READ_BASE = 0.4;
export const GROWTH_READ_GAIN = 1.2;
/** Rotation size a re-signing club protects: the top nine by fit. */
export const ROTATION_SIZE = 9;
/** Age past which a rebuilding club pays only the minimum, and a contender discounts a trade target. */
export const REBUILD_VETERAN_AGE = 30;
export const CONTEND_AGE_DISCOUNT_START = 30;
export const CONTEND_AGE_DISCOUNT = 0.8;
/** Loyalty premium over willingness at full loyalty. */
export const LOYALTY_PREMIUM = 0.3;
/** Willingness swing from the spend lean: 0.85x at frugal, 1.15x at aggressive. */
export const SPEND_SWING = 0.3;
/** Starting chance a free agent weighs when choosing a club, in value units. */
export const FA_PREF_OPPORTUNITY = 1.5;

/**
 * What a free agent weighs besides the cheque.
 *
 * The old appeal was money, a pull toward stronger clubs, a starting job, and
 * taste. Nothing about the club he had just left, nothing about whether it
 * had ever won anything, nothing about the man who would coach him -- so a
 * ten-year one-club player walked for half a unit and a perennial champion
 * recruited no better than the club that finished last.
 *
 * All three are priced against `FA_PREF_OPPORTUNITY`, which is the anchor this
 * scale already had: a starting job is worth 1.5 salary units, so staying
 * where you are wanted is worth a little less than that, joining a winner a
 * little less again, and the coach less still. Each is centred on the LEAGUE
 * -- prestige and coaching are read as deviations from the league mean, the
 * way club strength already was -- so none of them inflates every offer at
 * once, and a league with no history yet reproduces the old market exactly.
 */
export const FA_PREF_LOYALTY = 1.2;
export const FA_PREF_WINNING = 1;
export const FA_PREF_COACH = 0.6;

/** Seasons at a club after which a player is as attached as he is going to get. */
export const FA_LOYALTY_FULL_SEASONS = 4;
/** Seasons of club history a free agent looks back over. */
export const FA_HISTORY_SEASONS = 3;
/** Season scores behind club prestige: what finishing where is worth to a recruit. */
export const PRESTIGE_CHAMPION = 1;
export const PRESTIGE_RUNNER_UP = 0.8;
export const PRESTIGE_PLAYOFF_BASE = 0.35;
export const PRESTIGE_PLAYOFF_PER_ROUND = 0.12;
/** Wins over expectation, per match, at which a coach is as attractive as he gets. */
export const COACH_DRAW_FULL = 0.15;
/** Age ceiling a rebuilding club bids on in the open market. */
export const REBUILD_FA_MAX_AGE = 27;
/** Matchdays a CPU trade offer to the human club stays open. */
export const TRADE_OFFER_TTL = 4;
/** Trade-surplus fit floor: a third-deep player below this is not worth shopping. */
export const TRADE_SURPLUS_FIT_MIN = 55;
/** Seasons ahead a draft pick may be traded. */
export const PICK_TRADE_SEASONS = 2;
/** Pick trade value: a first-round pick from the worst club, the swing to the best club, and the second-round base. */
export const PICK_VALUE_R1_TOP = 56;
export const PICK_VALUE_R1_SWING = 10;
export const PICK_VALUE_R2 = 44;
/** Discount per season of distance on a pick. */
export const PICK_FUTURE_DISCOUNT = 0.9;
/**
 * A retooling club reads the TABLE, not its roster: matchdays it wants played
 * before it believes the table at all, and the share of the remaining matchdays
 * it will treat as a closable gap to the playoff cut. At 30 matchdays a club
 * eight back with ten left (0.8 of them) is done; four back with ten left is
 * still chasing.
 */
export const RETOOL_MIN_MATCHES = 6;
export const RETOOL_CHASE_SHARE = 0.5;

/** Coach review: the shortfall of wins against expectation (as a share of matches) that counts as a bad season. */
export const COACH_UNDERPERFORM_SHARE = 0.1;
/** Bad seasons before dismissal at neutral ambition; an ambitious owner allows one fewer, a patient one one more. */
export const COACH_PATIENCE = 2;
export const COACH_POOL_SIZE = 4;

/**
 * Coaches have careers now, not just records.
 *
 * The market was four freshly minted candidates a year who never aged, never
 * retired, never left, and had no opinion about where they went: `bestCandidate`
 * ran greedily in dismissal order and the first club to sack its coach took the
 * best man in the room whether or not he would have preferred another job.
 *
 * The age range is the coaching span a club would actually consider, and the
 * retirement hazard rises past `COACH_RETIRE_KNEE` so the pool turns over on its
 * own instead of accumulating forever. `age` is optional on `LeagueCoach`: a
 * coach restored from a save without one never ages out, which is exactly the
 * old behaviour.
 */
export const COACH_AGE_RANGE: readonly [number, number] = [38, 62];
export const COACH_RETIRE_KNEE = 60;
/** Retirement chance per season at the knee, and the rise per year past it. */
export const COACH_RETIRE_BASE = 0.08;
export const COACH_RETIRE_GAIN = 0.09;
/** Offseasons a candidate goes unhired before he stops waiting for a call. */
export const COACH_POOL_PATIENCE = 3;

/**
 * A coach's reputation: wins over expectation per match across his career,
 * where `COACH_REPUTATION_FULL` is as good as it gets. Weighted into `coachFit`
 * so a club chasing a name is chasing something the record supports.
 */
export const COACH_REPUTATION_FULL = 0.15;
export const COACH_FIT_REPUTATION = 0.8;

/**
 * What a coach wants from a job, against `coachFit`'s scale (roughly 1 to 3).
 *
 * A strong roster is the biggest draw -- a coach is judged on wins -- then a
 * front office whose appetite for risk matches his own, then not being asked to
 * rebuild when he would rather contend. Staying put is worth something too: a
 * coach with a job does not walk for a marginally better one.
 */
export const COACH_WANT_STRENGTH = 1;
export const COACH_WANT_RISK_MATCH = 0.5;
export const COACH_WANT_WINDOW = 0.4;
/** Expected win share by strength rank: worst club to best club. */
export const EXPECTED_WIN_LO = 0.3;
export const EXPECTED_WIN_HI = 0.7;
/** Even a contender drafts for two seasons out; a prospect is not a starter tomorrow. */
export const DRAFT_HORIZON_MIN = 2;
/** Need-role prospects left in the class at which scarcity is nil, and the extra need weight at full scarcity. */
export const DRAFT_SCARCITY_POOL = 6;
export const DRAFT_SCARCITY_GAIN = 0.35;
/** Re-signing: the willingness a club pays over the ask for a starter, and the share of the cap it keeps free next season. */
export const RESIGN_STARTER_PREMIUM = 0.1;
export const RESIGN_CAP_HEADROOM = 0.05;
/** Free agency: the starter premium a contender pays at its weakest slot. */
export const FA_CONTEND_STARTER_PREMIUM = 1.25;

/**
 * Fastest a league may set the Spout to eject at, m/s. TDD 4.1 is 1.5 and section
 * 14 suggests 2.5; this is not a rule, it is a guard rail. A Spout firing faster
 * than a shot leaves the pitch (18 m) before anybody has reacted, which is not a
 * different sport so much as no sport, and every value up to it is playable.
 */
export const SPOUT_SPEED_MAX = 30;
