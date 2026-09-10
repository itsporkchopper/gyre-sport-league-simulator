/**
 * The control surface an agent drives.
 *
 * `GameAction` is the complete set of moves a manager can make, one variant
 * per league mutation; `Observation` is the lean, decision-oriented read
 * model the controller emits, sized to be read every turn rather than the
 * whole state. No action carries a team id except `setHumanTeam`: the acting
 * club is always the human club, which is what makes it impossible to
 * transact as somebody else.
 */

import type { LineupInput } from "../../engine/types";
import type { Contingency, PressPolicy } from "../../tactics/gamePlan";
import type { AttackPlayId, DefencePlayId } from "../../tactics/playbook";
import type { FormationId, TacticsOverride } from "../../tactics/types";
import type { Role, SlotId } from "../../team/types";
import type { LeaguePhase } from "../phases";
import type { TradeEvaluation } from "../trades";
import type { FaOfferOutcome, FaRoundResult, HumanOffer } from "../freeAgency";
import type { ActionError, Contract, DraftPickRecord, LeaderKey, NewsItem, PendingDecision, DraftPick, TradeOffer, Window } from "../types";

export interface TradeInput {
	partnerTeamId: string;
	/** Players leaving your club. */
	send: string[];
	/** Players arriving from the partner. */
	receive: string[];
	/** Draft picks leaving your club and arriving from the partner. */
	sendPicks?: DraftPick[];
	receivePicks?: DraftPick[];
}

export type GameAction =
	| { type: "setHumanTeam"; teamId: string | null }
	| { type: "setLineup"; slots: Record<SlotId, string>; bench?: string[] }
	| { type: "clearLineup" }
	| { type: "setTactics"; tactics: TacticsOverride }
	| { type: "waive"; playerId: string }
	| { type: "signFreeAgent"; playerId: string; years?: number }
	| { type: "resignDecision"; playerId: string; keep: boolean }
	| { type: "submitFaOffers"; offers: HumanOffer[] }
	| { type: "skipFreeAgency" }
	| { type: "draftPick"; playerId: string }
	| { type: "evalTrade"; trade: TradeInput }
	| { type: "executeTrade"; trade: TradeInput }
	| { type: "respondTradeOffer"; offerId: string; accept: boolean }
	| { type: "hireCoach"; coachId: string }
	| { type: "setAutoMode"; on: boolean }
	/**
	 * The league's physics. Each field is a tri-state: a number sets it, `null`
	 * clears it back to the specified sport, and an absent key leaves it alone --
	 * so the two knobs can be changed independently without one carrying the
	 * other's current value along in the payload.
	 */
	| { type: "setMatchPhysics"; gravityMps2?: number | null; spoutElevationDeg?: number | null; spoutSpeedMps?: number | null; rotationRpm?: number | null };

export type GameActionType = GameAction["type"];

export interface ObsLegalAction {
	type: GameActionType;
	hint: string;
	example: GameAction;
}

export interface ActionResult {
	ok: boolean;
	error?: ActionError;
	/** evalTrade / executeTrade / respondTradeOffer */
	trade?: TradeEvaluation;
	/** respondTradeOffer */
	offer?: TradeOffer;
	/** hireCoach */
	coach?: ObsCoach;
	/** submitFaOffers / skipFreeAgency */
	faOutcomes?: FaOfferOutcome[];
	faRounds?: FaRoundResult[];
	/** draftPick */
	pick?: DraftPickRecord;
	/** signFreeAgent / resignDecision keep */
	contract?: Contract;
	/** Where you landed. */
	pending: ObsPending | null;
	legalActions: ObsLegalAction[];
}

export type AdvanceMode = "matchday" | "week" | "toDecision" | "toPlayoffs" | "season" | "nextPhase";
export const ADVANCE_MODES: readonly AdvanceMode[] = ["matchday", "week", "toDecision", "toPlayoffs", "season", "nextPhase"];

export type StopReason = "done" | "pending" | "noHumanTeam";

export interface AdvanceReport {
	mode: AdvanceMode;
	matchdaysPlayed: number;
	phaseBefore: LeaguePhase;
	phaseAfter: LeaguePhase;
	seasonAfter: number;
	stoppedBecause: StopReason;
	pending: ObsPending | null;
	/** Your club's fixtures played during this advance. */
	yourResults: ObsResult[];
	clock: ObsClock;
	legalActions: ObsLegalAction[];
}

export type ObsSection = "clock" | "you" | "pending" | "standings" | "upcoming" | "recent" | "leaders" | "freeAgents" | "news" | "legal" | "offers" | "coaches" | "plan";
export const OBS_SECTIONS: readonly ObsSection[] = ["clock", "you", "pending", "standings", "upcoming", "recent", "leaders", "freeAgents", "news", "legal", "offers", "coaches", "plan"];

/** The coach's intended plan for the next fixture (gamePlan.ts), read without the match-time noise. */
export interface ObsPlan {
	fixtureId: string;
	opponent: string;
	formation: FormationId;
	pace: number;
	shotMix: number;
	exploit: { slot: SlotId; reason: string } | null;
	protect: { slot: SlotId; reason: string } | null;
	marks: Partial<Record<SlotId, SlotId>>;
	press: PressPolicy;
	contingencies: Contingency[];
	notes: string[];
}

/** One side's tactical line of a box: what was called, what it produced, and the bench's notes when events were kept. */
export interface TacticalLine {
	plays: Record<AttackPlayId, number>;
	pointsByPlay: Record<AttackPlayId, number>;
	sets: Record<DefencePlayId, number>;
	pointsConcededBySet: Record<DefencePlayId, number>;
	recalls: number;
	notes: string[];
}

export interface ObsCoach {
	id: string;
	name: string;
	/** A few words on how the coach plays. */
	style: string;
	/** Dials; dropped in compact observations. */
	adaptability?: number;
	scouting?: number;
	imprint?: number;
	favoured?: string;
	/** Seasons coached here and the win record against expectation. */
	tenure?: number;
	record?: { season: number; wins: number; expected: number }[];
	/** How old he is, and how many seasons he has coached anywhere. */
	age?: number;
	seasons?: number;
	/**
	 * -1..1: career wins over expectation per match. A GM hiring from the pool
	 * could see a candidate's dials but not whether he had ever won anything.
	 */
	reputation?: number;
}

export interface ObsFrontOffice {
	window: Window;
	windowSince: number;
	posture: string;
	/** Leans 0..1; dropped in compact observations. */
	leans?: { ambition: number; risk: number; youth: number; loyalty: number; scouting: number; spend: number };
}

export interface ObsOffer {
	id: string;
	from: string;
	fromName: string;
	give: { id: string; name: string }[];
	givePicks: DraftPick[];
	receive: { id: string; name: string }[];
	receivePicks: DraftPick[];
	expiresMatchday: number;
	rationale: string;
	/** How a neutral club would price your side of it. */
	yourDelta: number;
}

export interface ObsTop {
	roster?: number;
	leaders?: number;
	freeAgents?: number;
	prospects?: number;
	recent?: number;
	upcoming?: number;
	news?: number;
}

export interface ObserveOptions {
	/** View another club read-only; actions still bind to the human club. */
	teamId?: string;
	sections?: ObsSection[];
	/** Restrict the keys of each roster member / standing row / free agent entry. */
	fields?: Partial<Record<"roster" | "standings" | "freeAgents" | "prospects", string[]>>;
	top?: ObsTop;
	/** Drop fits, attribute detail and per-member season lines. */
	compact?: boolean;
	/** Leader races to carry; the default is the headline set, not all eighteen. */
	leaderKeys?: readonly LeaderKey[];
}

export interface ObsClock {
	season: number;
	phase: LeaguePhase;
	phaseLabel: string;
	matchday?: number;
	regularMatchdays?: number;
	regularSeasonComplete: boolean;
	humanTeamId?: string;
	autoMode: boolean;
	pendingKind?: PendingDecision["kind"];
}

export interface ObsSeasonLine {
	gp: number;
	minutes: number;
	points: number;
	scores1: number;
	scores2: number;
	assists: number;
	intercepts: number;
	strips: number;
	blocks: number;
	turnovers: number;
	foulsMajor: number;
	plusMinus: number;
}

export interface ObsRosterMember {
	id: string;
	name: string;
	age: number;
	role: Role;
	slot: SlotId | "bench" | "reserve";
	/** Best role fit, rounded: a rating, never production. */
	ovr: number;
	fits?: Record<Role, number>;
	contract: { amount: number; yearsLeft: number } | null;
	/** Presence-gated: only when the player cannot play. */
	unavailable?: string;
	/** Realized: folded from the boxes; null before any appearance. */
	season?: ObsSeasonLine | null;
}

export interface ObsYou {
	teamId: string;
	name: string;
	abbrev: string;
	record: { wins: number; losses: number; rank: number };
	payroll: { payroll: number; cap: number; space: number; floor: number };
	rosterBand: { min: number; max: number; size: number };
	roster: ObsRosterMember[];
	/** Slots are empty while an offseason roster has fewer than seven players. */
	lineup: { slots: Partial<Record<SlotId, string>>; bench: string[]; pinned: boolean };
	tactics?: TacticsOverride;
	coach?: ObsCoach;
	frontOffice?: ObsFrontOffice;
	/** Draft picks the club holds for the tradeable seasons. */
	picks?: DraftPick[];
}

export interface ObsProspect {
	id: string;
	name: string;
	age: number;
	role: Role;
	value: number;
	archetype: string;
}

export interface ObsFreeAgent {
	id: string;
	name: string;
	age: number;
	role: Role;
	value: number;
	ask: number;
}

export type ObsPending =
	| { kind: "draftPick"; round: number; pick: number; overall: number; board: ObsProspect[]; boardSize: number; clear: "draftPick" }
	| { kind: "resign"; playerId: string; name: string; age: number; role: Role; value: number; ask: { amount: number; years: number }; remaining: number; clear: "resignDecision" }
	| { kind: "freeAgency"; round: number; rounds: number; capSpace: number; rosterRoom: number; pool: ObsFreeAgent[]; poolSize: number; clear: "submitFaOffers | skipFreeAgency" }
	| { kind: "rosterLimit"; size: number; min: number; max: number; breach: number; clear: "waive | signFreeAgent" };

export interface ObsStandingRow {
	teamId: string;
	abbrev: string;
	wins: number;
	losses: number;
	margin: number;
	streak: number;
	last5: string;
	/** Games behind the leader. */
	gb: number;
	/** Points for and against per match. Off the default view; ask by field name. */
	pf?: number;
	pa?: number;
	/** The win percentage the points deserved, and the mean record of the opponents faced. */
	pythag?: number;
	sos?: number;
}

export interface ObsFixture {
	fixtureId: string;
	matchday: number;
	opponent: string;
	home: boolean;
}

export interface ObsResult extends ObsFixture {
	won: boolean;
	pts: number;
	oppPts: number;
	method: string;
}

export interface ObsLeader {
	playerId: string;
	name: string;
	teamId: string;
	value: number;
	gp: number;
}

export interface Observation {
	clock?: ObsClock;
	you?: ObsYou | null;
	pending?: ObsPending | null;
	standings?: ObsStandingRow[];
	upcoming?: ObsFixture[];
	recent?: ObsResult[];
	leaders?: Partial<Record<LeaderKey, ObsLeader[]>>;
	freeAgents?: ObsFreeAgent[];
	news?: NewsItem[];
	legalActions?: ObsLegalAction[];
	/** Open CPU offers to your club. */
	offers?: ObsOffer[];
	/** Coaches available to hire this offseason. */
	coaches?: ObsCoach[];
	/** The coach's plan for the next fixture; null with no fixture ahead, omitted in compact observations. */
	plan?: ObsPlan | null;
}

export interface PlayerDetail {
	id: string;
	name: string;
	age: number;
	heightCm: number;
	archetype: string;
	teamId: string | null;
	status: "active" | "retired";
	role: Role;
	value: number;
	fits: Record<Role, number>;
	attributes: Record<string, number>;
	raw: Record<string, number>;
	contract: Contract | null;
	ask: number;
	injury?: { kind: string; matchesOut: number; knocks?: Record<string, number> };
	suspension?: { matchesOut: number; reason: string };
	draft?: DraftPickRecord | { season: number; round: number; pick: number; overall: number; teamId: string };
	thisSeason: ObsSeasonLine | null;
	seasons: { season: number; teamIds: string[]; regular: ObsSeasonLine; playoffs?: ObsSeasonLine }[];
	awards: { season: number; award: string; slot?: SlotId }[];
}

export interface BoxLine {
	id: string;
	name: string;
	started: boolean;
	min: number;
	pts: number;
	s1: string;
	s2: string;
	ast: number;
	to: number;
	fl: number;
	blk: number;
	int: number;
	str: number;
	spt: number;
	pm: number;
	dismissed?: true;
}

export interface BoxScoreView {
	fixtureId: string;
	season: number;
	matchday: number;
	stage: string;
	home: { teamId: string; abbrev: string; pts: number; lines: BoxLine[] };
	away: { teamId: string; abbrev: string; pts: number; lines: BoxLine[] };
	byTurn: { turn: number; home: number; away: number }[];
	method: string;
	hasEvents: boolean;
	tactical?: { home: TacticalLine; away: TacticalLine };
}

export interface PlayByPlayView {
	fixtureId: string;
	mode: "highlights" | "full";
	lines: string[];
	truncated: boolean;
	totalLines: number;
}

export interface SaveInfo {
	format: string;
	saveVersion: number;
	engine: string;
	seed: string;
	season: number;
	phase: LeaguePhase;
	matchday?: number;
	humanTeamId?: string;
	teams: number;
	players: number;
	resultsThisSeason: number;
	seasonsPlayed: number;
	pendingKind?: PendingDecision["kind"];
	/** Present only when this league plays under something other than Earth gravity. */
	gravityMps2?: number;
	/** Present only when this league's Spout is angled rather than rolling the ball out. */
	spoutElevationDeg?: number;
	/** Present only when this league ejects at something other than TDD 4.1's 1.5 m/s. */
	spoutSpeedMps?: number;
	/** Present only when this league turns the Keep at something other than TDD 4.1's 1 rev/min. */
	rotationRpm?: number;
}

export type { LineupInput, TacticsOverride, HumanOffer, FaOfferOutcome, FaRoundResult, TradeEvaluation };
