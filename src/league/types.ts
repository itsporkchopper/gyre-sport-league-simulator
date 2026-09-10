/**
 * The league state model.
 *
 * The engine's `Player` and `Team` are frozen match-time shapes with no room
 * for a contract, an injury or a career, and `MatchResult` is stats-only with
 * nothing to carry between matches. Everything a league needs to remember
 * lives here, as plain JSON: the frozen `Player` records untouched, a
 * parallel `PlayerCareer` per player for the league fields, a `FranchiseState`
 * per club, the active season's fixtures and folded totals, and the ledgers.
 * Optional keys are deleted rather than set to `undefined`, so a state
 * round-trips through JSON unchanged and an absent key is the off state.
 */

import type { GyreCompositeKey } from "../attributes/composites";
import type { MatchEvent, OutcomeMethod, Side } from "../engine/events";
import type { LineupInput, MatchRequest, TurnScore } from "../engine/types";
import type { Player } from "../player/types";
import type { RngState } from "../rng/Rng";
import type { PlayerStatLine, TeamStatLine } from "../stats/types";
import type { CoachIdentity } from "../tactics/coach";
import type { InjurySiteId } from "./constants";
import type { TacticalMemory } from "./memory";
import type { TacticsOverride } from "../tactics/types";
import type { SlotId } from "../team/types";
import type { LeagueConfig } from "./config";
import type { LeaguePhase } from "./phases";
import type { Bracket } from "./playoffs";
import type { Fixture } from "./schedule";
import type { CompletedResult, StandingRow } from "./standings";

export interface PhaseCursor {
	phase: LeaguePhase;
	season: number;
	/** Next matchday to play, during a match phase. */
	matchday?: number;
}

export interface PhaseTransition {
	season: number;
	from: LeaguePhase;
	to: LeaguePhase;
	matchday?: number;
}

/** `endSeason` is the last season the contract covers. */
export interface Contract {
	amount: number;
	startSeason: number;
	endSeason: number;
	rookie?: true;
	/**
	 * Last season whose money the club owes whether or not the player is on the
	 * roster. Absent means only the season being played is owed, which is what
	 * every contract meant before guarantees existed and what a restored save
	 * still means.
	 */
	guaranteedThrough?: number;
}

export type InjuryKind = "knock" | "minor" | "major";

export interface Injury {
	kind: InjuryKind;
	/** Where it happened. Absent on an injury restored from before sites existed. */
	site?: InjurySiteId;
	/** Matches still to miss; a knock has 0 and plays through `knocks`. */
	matchesOut: number;
	/** Multiplicative composite penalties while playing hurt; deleted at full recovery. */
	knocks?: Partial<Record<GyreCompositeKey, number>>;
	season: number;
	fixtureId: string;
}

export interface Suspension {
	matchesOut: number;
	reason: "dismissal" | "accumulation";
}

/** Additive per-player counters; `side`/`started`/`dismissed` become counts. */
export type PlayerTotals = Omit<PlayerStatLine, "side" | "started" | "dismissed"> & {
	gp: number;
	gs: number;
	dismissals: number;
};

export type TeamTotals = Omit<TeamStatLine, "side" | "pointsByTurn" | "wardenOrbitDegByTurn"> & {
	gp: number;
	wins: number;
	losses: number;
};

export interface PlayerSeasonLine {
	season: number;
	teamIds: string[];
	regular: PlayerTotals;
	playoffs?: PlayerTotals;
}

export type AwardId =
	| "mvp"
	| "bestWarden"
	| "rookieOfYear"
	| "finalsMvp"
	| "allLeague"
	| "allLeagueSecond"
	| "allRookie"
	| "defender"
	| "mostImproved"
	| "champion";

export interface AwardRef {
	season: number;
	award: AwardId;
	slot?: SlotId;
}

export interface DraftOrigin {
	season: number;
	round: number;
	pick: number;
	overall: number;
	teamId: string;
}

export interface PlayerCareer {
	playerId: string;
	status: "active" | "retired";
	/** Absent means free agent (or retired). */
	teamId?: string;
	contract?: Contract;
	/** Hidden development scalar drawn once at creation. */
	growth: number;
	/**
	 * 0..1; what the body remembers of past injuries. Rises with every knock
	 * and decays over the summer. Absent is a clean bill of health and
	 * reproduces the hazard from before the model carried anything forward.
	 */
	fragility?: number;
	draft?: DraftOrigin;
	injury?: Injury;
	suspension?: Suspension;
	majorsThisSeason: number;
	/** Season the player was last developed; guards against double development. */
	lastDeveloped?: number;
	seasons: PlayerSeasonLine[];
	awards: AwardRef[];
	retiredSeason?: number;
}

export interface CapCharge {
	season: number;
	amount: number;
	playerId: string;
}

export interface FranchiseSeasonLine {
	season: number;
	wins: number;
	losses: number;
	rank: number;
	seed?: number;
	/** Deepest playoff round reached (1 = first round); absent when not qualified. */
	playoffRound?: number;
	champion: boolean;
	runnerUp: boolean;
}

export type Window = "contend" | "retool" | "rebuild";

/** The club's persistent roster-building identity. Every lean is 0..1 with 0.5 neutral. */
export interface FrontOffice {
	/** Owner impatience: how quickly a poor season costs the coach and how hard the club chases now. */
	ambition: number;
	risk: number;
	/** Preference for youth and upside over readiness. */
	youth: number;
	/** Willingness to pay a little over the odds to keep its own. */
	loyalty: number;
	/** Staff quality: how much of a player's hidden growth the club can see. */
	scouting: number;
	/** Appetite to spend to the cap. */
	spend: number;
	window: Window;
	/** Season the current window was set. */
	windowSince: number;
}

export interface CoachSeasonLine {
	season: number;
	wins: number;
	/** Wins the roster's strength rank said to expect. */
	expected: number;
}

export interface LeagueCoach extends CoachIdentity {
	/** Absent while in the candidate pool. */
	teamId?: string;
	hired: number;
	record: CoachSeasonLine[];
	/**
	 * Age in seasons. Optional: a coach restored from a save written before
	 * coaches had careers never ages out, which is the old behaviour exactly.
	 */
	age?: number;
	/** Season he was minted; with `age` it is how the pool ages out. */
	born?: number;
	/** Set when he has left the game; he is never hired again. */
	retiredSeason?: number;
}

export interface DraftPick {
	season: number;
	round: number;
	/** The club whose finish sets the slot. */
	original: string;
}

/** A CPU club's proposal to the human club; answered by `respondTradeOffer` or left to expire. */
export interface TradeOffer {
	id: string;
	season: number;
	matchday: number;
	from: string;
	/** Players and picks the CPU club sends. */
	give: string[];
	givePicks: DraftPick[];
	/** Players and picks it asks of the human club. */
	receive: string[];
	receivePicks: DraftPick[];
	expiresMatchday: number;
	rationale: string;
}

export interface FranchiseState {
	id: string;
	name: string;
	abbrev: string;
	quality: number;
	/** Always sorted by player id. */
	roster: string[];
	/** Human lineup override; absent means the auto depth chart. */
	lineup?: LineupInput;
	tactics?: TacticsOverride;
	capCharges: CapCharge[];
	history: FranchiseSeasonLine[];
	/** Presence-gated: absent is the neutral front office and the pre-identity policy. */
	frontOffice?: FrontOffice;
	/** Presence-gated: absent means the personnel profile coaches the match. */
	coachId?: string;
}

export type MatchStage = "regular" | "playoff";

export interface MatchBox {
	fixtureId: string;
	season: number;
	matchday: number;
	stage: MatchStage;
	home: string;
	away: string;
	score: { home: number; away: number };
	winner: Side;
	method: OutcomeMethod;
	byTurn: TurnScore[];
	durationSec: number;
	engine: string;
	engineVersion: string;
	rngState: RngState;
	homeLine: TeamStatLine;
	awayLine: TeamStatLine;
	players: PlayerStatLine[];
	/** The seven starters and bench each side fielded, for the renderer's role labels. */
	lineups: { home: LineupInput; away: LineupInput };
	/** Retained only for human fixtures inside the event window. */
	events?: MatchEvent[];
}

export interface ActiveSeason {
	season: number;
	/** Regular-season fixtures from `generateSchedule`. */
	fixtures: Fixture[];
	regularMatchdays: number;
	/** Next matchday to play; playoff matchdays continue the numbering. */
	matchday: number;
	results: CompletedResult[];
	playoffFixtures: Fixture[];
	playoffResults: CompletedResult[];
	bracket?: Bracket;
	boxScores: Record<string, MatchBox>;
	playerTotals: Record<string, PlayerTotals>;
	playerPlayoffTotals: Record<string, PlayerTotals>;
	teamTotals: Record<string, TeamTotals>;
	/** Clubs a player appeared for this season, in order of first appearance. */
	playerTeams: Record<string, string[]>;
	lastCpuTradeMatchday: number;
}

export interface SeasonOutcome {
	season: number;
	champion: string;
	runnerUp: string;
	seeds: string[];
	/** Deepest round reached per playoff club. */
	eliminatedRound: Record<string, number>;
	finalsMvp?: string;
}

export interface DraftSlot {
	round: number;
	pick: number;
	overall: number;
	/** The club on the clock: the owner of the pick. */
	teamId: string;
	/** Present when the pick was acquired in a trade. */
	original?: string;
}

export type DraftPickRecord = DraftSlot & { playerId: string };

export interface LotteryResult {
	season: number;
	entrants: { teamId: string; weight: number }[];
	/** Clubs drawn into the top picks, in order. */
	winners: string[];
}

export interface PendingDraft {
	season: number;
	lottery: LotteryResult;
	order: DraftSlot[];
	prospects: string[];
}

export interface DraftProgress {
	season: number;
	/** Index into `pendingDraft.order` of the next pick. */
	cursor: number;
	taken: string[];
	picks: DraftPickRecord[];
}

export interface ResignProgress {
	season: number;
	remaining: string[];
}

export interface FaSigning {
	playerId: string;
	teamId: string;
	contract: Contract;
	round: number;
}

export interface FaProgress {
	season: number;
	round: number;
	asks: Record<string, number>;
	pool: string[];
	signings: FaSigning[];
}

export type PendingDecision =
	| { kind: "draftPick"; teamId: string; season: number; round: number; pick: number; overall: number }
	| { kind: "resign"; teamId: string; season: number; playerId: string; ask: Contract; remaining: number }
	| { kind: "freeAgency"; teamId: string; season: number; round: number; rounds: number }
	| { kind: "rosterLimit"; teamId: string; size: number; breach: number };

export type SignMechanism = "market" | "minimum" | "backfill" | "human" | "initial";

export type Transaction =
	| { kind: "draft"; season: number; teamId: string; playerId: string; round: number; pick: number; overall: number; contract: Contract }
	| { kind: "sign"; season: number; teamId: string; playerId: string; contract: Contract; mechanism: SignMechanism }
	| { kind: "resign"; season: number; teamId: string; playerId: string; contract: Contract }
	| { kind: "release"; season: number; teamId: string; playerId: string }
	| { kind: "waive"; season: number; teamId: string; playerId: string; charge: number }
	| { kind: "trade"; season: number; matchday: number; from: string; to: string; give: string[]; receive: string[]; givePicks?: DraftPick[]; receivePicks?: DraftPick[] }
	| { kind: "retire"; season: number; teamId?: string; playerId: string; age: number }
	| { kind: "injury"; season: number; fixtureId: string; teamId: string; playerId: string; injury: Injury }
	| { kind: "suspension"; season: number; fixtureId: string; teamId: string; playerId: string; suspension: Suspension }
	| { kind: "coach"; season: number; teamId: string; coachId: string; action: "hired" | "dismissed" };

export type NewsImportance = "low" | "medium" | "high" | "headline";
export type NewsCategory = "transaction" | "match" | "award" | "milestone" | "injury" | "discipline" | "standings" | "season" | "staff";

export interface NewsItem {
	season: number;
	phase: LeaguePhase;
	matchday?: number;
	importance: NewsImportance;
	category: NewsCategory;
	text: string;
	teamIds: string[];
	playerIds: string[];
}

/**
 * The leader races. `leaders.ts` carries what each one measures, divides by
 * and demands as a minimum; this list is only the names, kept here because
 * `SeasonAwards` and the observation are both keyed by it.
 */
export const LEADER_KEYS = [
	"points",
	"scores2",
	"assists",
	"intercepts",
	"strips",
	"blocks",
	"stillShotMade",
	"plusMinus",
	"spoutsCollected",
	"pointsPerGame",
	"assistsPerGame",
	"blocksPerGame",
	"wardenBlockRate",
	"conversion2",
	"coneConversion",
	"pointsPerShot",
	"passCompletion",
	"wallPassCompletion",
] as const;
export type LeaderKey = (typeof LEADER_KEYS)[number];

export interface LeaderEntry {
	playerId: string;
	teamId: string;
	value: number;
	gp: number;
}

/** One name on a ballot: the score it posted and its share of the race. */
export interface AwardVote {
	playerId: string;
	teamId: string;
	score: number;
	/** Softmax share of the field at one standard deviation; sums to 1 over the ballot. */
	share: number;
}

/** The races a ballot is published for. */
export type BallotId = "mvp" | "bestWarden" | "rookieOfYear" | "defender" | "mostImproved";

export interface CoachAward {
	coachId: string;
	teamId: string;
	wins: number;
	/** Wins the roster's strength said to expect. */
	expected: number;
}

export interface SeasonAwards {
	season: number;
	mvp: string;
	bestWarden: string;
	rookieOfYear?: string;
	finalsMvp?: string;
	/** The best open-play defender; Best Warden already honours the bands. */
	defender?: string;
	/** Biggest gain in points-a-match-equivalent over last season. */
	mostImproved?: string;
	allLeague: Record<SlotId, string>;
	allLeagueSecond?: Record<SlotId, string>;
	allRookie?: Record<SlotId, string>;
	coachOfYear?: CoachAward;
	/** Top finishers in each race, so a reader can see how close it was. */
	ballots?: Partial<Record<BallotId, AwardVote[]>>;
	leaders: Record<LeaderKey, LeaderEntry[]>;
}

export const RECORD_KEYS = ["points", "scores2", "assists", "intercepts", "strips", "blocks", "blocksAsWarden", "stillShotMade"] as const;
export type RecordKey = (typeof RECORD_KEYS)[number];

export interface RecordEntry {
	value: number;
	playerId: string;
	teamId: string;
	season: number;
	fixtureId?: string;
}

export interface TeamRecordEntry {
	value: number;
	teamId: string;
	season: number;
	fixtureId?: string;
}

export interface RecordBook {
	singleMatch: Partial<Record<RecordKey, RecordEntry>>;
	season: Partial<Record<RecordKey, RecordEntry>>;
	teamSingleMatchPoints?: TeamRecordEntry;
	teamSeasonWins?: TeamRecordEntry;
}

export interface SeasonRecord {
	season: number;
	champion: string;
	runnerUp: string;
	bestRecord: { teamId: string; wins: number; losses: number };
	mvp: string;
	table: StandingRow[];
}

export interface DraftRecord {
	season: number;
	lottery: LotteryResult;
	picks: DraftPickRecord[];
}

export interface LeagueHistory {
	champions: { season: number; teamId: string; runnerUp: string }[];
	awards: SeasonAwards[];
	drafts: DraftRecord[];
	seasons: SeasonRecord[];
	records: RecordBook;
	/** Box scores of closed seasons inside the retention window, keyed by fixture id. */
	boxScores: Record<string, MatchBox>;
}

export interface LeagueState {
	version: number;
	config: LeagueConfig;
	seed: string;
	/** 1-based. */
	season: number;
	phase: PhaseCursor;
	phaseLog: PhaseTransition[];
	/** Sorted. */
	teamIds: string[];
	teams: Record<string, FranchiseState>;
	/** The frozen persisted shape, every player ever minted. */
	players: Record<string, Player>;
	careers: Record<string, PlayerCareer>;
	active?: ActiveSeason;
	pendingOutcome?: SeasonOutcome;
	pendingDraft?: PendingDraft;
	draftProgress?: DraftProgress;
	resignProgress?: ResignProgress;
	faProgress?: FaProgress;
	pending?: PendingDecision;
	/** The human club's decisions are resolved by CPU policy when present. */
	autoMode?: true;
	/** Every coach ever minted, employed or in the pool. */
	coaches?: Record<string, LeagueCoach>;
	/** Candidate coaches available to hire this offseason. */
	coachPool?: string[];
	/** Open CPU proposals to the human club. */
	tradeOffers?: TradeOffer[];
	/** `season:round:original` to owner, for picks that have changed hands. */
	pickOwnership?: Record<string, string>;
	/** What each club has learned against each opponent this season (memory.ts); absent is no memory. */
	tacticalMemory?: Record<string, Record<string, TacticalMemory>>;
	nextOfferSeq?: number;
	history: LeagueHistory;
	transactions: Transaction[];
	news: NewsItem[];
	nextProspectSeq: number;
	/** The master stream; never advanced, only forked. */
	rngState: RngState;
}

/** One fixture ready to simulate on any thread: the request and the exact stream it must draw from. */
export interface PreparedMatch {
	/** An explicitly selected broadcast keeps its events even in observer mode. */
	retainEvents?: true;
	fixtureId: string;
	stage: MatchStage;
	matchday: number;
	request: MatchRequest;
	rngState: RngState;
	lineups: { home: LineupInput; away: LineupInput };
}

export type ActionErrorCode =
	| "noHumanTeam"
	| "notHumanTeam"
	| "wrongPhase"
	| "unknownPlayer"
	| "unknownTeam"
	| "notOnRoster"
	| "notFreeAgent"
	| "unavailable"
	| "capExceeded"
	| "rosterBand"
	| "contractInvalid"
	| "lineupInvalid"
	| "tacticsInvalid"
	| "physicsInvalid"
	| "tradeIllegal"
	| "tradeRejected"
	| "tradeDeadline"
	| "notPending"
	| "notOnTheClock"
	| "alreadyTaken";

export interface ActionError {
	code: ActionErrorCode;
	message: string;
}

export type ActionResult<T = void> = { ok: true; value: T } | { ok: false; error: ActionError };

export const fail = <T = void>(code: ActionErrorCode, message: string): ActionResult<T> => ({ ok: false, error: { code, message } });
export const succeed = <T>(value: T): ActionResult<T> => ({ ok: true, value });
