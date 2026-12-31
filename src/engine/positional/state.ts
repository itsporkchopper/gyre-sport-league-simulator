/**
 * Live match state for the positional engine.
 *
 * Every mutable field has exactly one writing module (see scheduler.ts).
 * Positions are Cartesian for the integrator (12 o'clock is +y, 3 o'clock is
 * +x) and polarised on demand; the Keep heading is a scalar advanced only by
 * the clock integrator in loop.ts. Attributes are frozen at match start;
 * fatigue reaches the resolvers only through multipliers.
 */

import type { Run } from "./runs";
import type { GyreAttributes } from "../../attributes/derive";
import { hypot, toPolar, toVec, type Polar, type RotationDir, type Vec2 } from "../../geometry/angles";
import { emptyZoneSeconds } from "../../geometry/zones";
import type { CoachProfile } from "../../tactics/coachProfile";
import type { MatchIntel } from "../../tactics/intel";
import type { NightForm } from "../../tactics/nightForm";
import type { MatchPlan } from "../../tactics/adjust";
import type { PlayCall, PlayId } from "../../tactics/playbook";
import type { SlotId } from "../../team/types";
import type { ClockStopReason, Side, TurnLine, TurnNumber } from "../events";
import type { ResolvedRuleset } from "../ruleset";

export type { Vec2, Polar };

export type PlayerMode = "formation" | "ball" | "carry" | "gate" | "procedure" | "off";

export interface PlayerLive {
	id: string;
	name: string;
	side: Side;
	slot: SlotId | null;
	onPitch: boolean;
	pos: Vec2;
	vel: Vec2;
	target: Vec2 | null;
	mode: PlayerMode;
	/** Physical gate travel is independent of eligibility to play the ball. */
	transition?: "entering" | "leaving";
	/** A leap in progress (6.5): when the athlete left the floor, from where, how
	 * high the arc goes and how long it lasts. Absent is an athlete on the floor,
	 * which is every athlete on almost every tick, and every term keyed on it is an
	 * exact no-op there. Peak and duration are one number under gravity; both are
	 * carried so nothing has to re-derive the other. */
	air?: { fromT: number; from: Vec2; peakM: number; durationSec: number };
	/** An athlete who has just landed cannot drive off the floor again until this
	 * instant. The price of a leap is the ground given up coming down from it. */
	rootedUntilT?: number;
	attrs: GyreAttributes;
	fatigue: number;
	orbitLoadRevs: number;
	orbitLoadTotalRevs: number;
	isWarden: boolean;
	excludedUntilT: number | null;
	foulsMinor: number;
	foulsMajor: number;
	dissent: number;
	dismissed: boolean;
	line: TurnLine;
	/** The carrier may not decide before this instant (reaction after a catch). */
	reactUntilT: number;
	/** Heading and own bearing at the previous tick, for orbit integration while Warden. */
	lastHeading: number;
	lastBearing: number;
	/** Seconds since this player last touched the ball; drives sub priority noise-free. */
	secsPlayedMatch: number;
	/** A defending Warden reacquiring after the attack switched bands (10.3) blocks worse until this instant. */
	reacquireUntilT: number;
	/** The point along his arc an attacker is running, as a signed offset from his formation target, and when it was last re-evaluated: a marked shooter's cut on the rush, everyone else's spacing. */
	cut: { deg: number; evalT: number } | null;
	/** What this defender is doing off the ball this tick and to whom, as `assignTargets`
	 * resolved it: shadowing a mark, closing the carrier, helping onto him, or the Warden
	 * on the axis. Null for an attacker, a chaser, a carrier and anyone the tick gave no
	 * duty. Read by the presentation alone (`live.ts`), so that a marker holding a stance
	 * and an attacker standing on a formation point stop looking like the same athlete;
	 * nothing in the engine decides on it. */
	duty: PlayerDuty | null;
	/** When this athlete last took the ball off a carrier by a strip, running seconds.
	 * The engine rules a strip in one tick; the body that made it is drawn over the
	 * window after. Minus infinity until it happens. */
	stripT: number;
}

/** A defender's off-ball duty: what, and the id of the man it is on. */
export interface PlayerDuty {
	kind: "mark" | "close" | "help" | "warden";
	on: string;
}

export interface SubProcedure {
	out: string;
	in: string;
	slot: SlotId;
	phase: "walking" | "entering";
	startedT: number;
}

export interface BandProcedure {
	out: string;
	in: string;
	phase: "waiting" | "stepOut" | "handoff" | "stepIn";
	startedT: number;
	phaseT: number;
	reason: "load" | "fatigue" | "tactical" | "exclusion";
}

export interface TeamLive {
	side: Side;
	teamId: string;
	name: string;
	profile: CoachProfile;
	roster: string[];
	onPitch: string[];
	bench: string[];
	slots: Record<SlotId, string | null>;
	bandHolder: string | null;
	attackCall: PlayCall;
	defenceCall: PlayCall;
	/** True once the formation has started to move to meet the cone this possession. */
	rushing: boolean;
	/** Heading at possession start: hold-mode targets are anchored to it. */
	holdHeading: number;
	possessionIndex: number;
	/** Defence sets called by this side; keys the defence fork (labels.defence). */
	defenceCallIndex: number;
	currentPlay: PlayId;
	pointsThisPossession: number;
	intel?: MatchIntel;
	nightForm?: NightForm;
	plan?: MatchPlan;
	attrs: Record<string, GyreAttributes>;
	sub: SubProcedure | null;
	band: BandProcedure | null;
	nextSubCheckT: number;
	subsMade: number;
	bandsMade: number;
	occupancySuspendedUntilT: number;
	/** Set after a free pass until the first pass: the taker may not shoot (9.1). */
	freePassPending: boolean;
	gateBearing: number;
	stillShotOrder: string[];
	closingSeven: string[] | null;
	closingLeading: string[] | null;
	closingTrailing: string[] | null;
	/** Opponent points since this team last scored: the run the coach may settle against. */
	unansweredAgainst: number;
	sharpenedUntilPossession: number;
	lastEntryT: Record<string, number>;
	lastBandT: number;
	/** Defensive slot -> the opposing player it marks (marks.ts); slot for slot until assigned. */
	marks: Partial<Record<SlotId, string>>;
	/** When the carrier's man was first seen beaten this possession, or -1: help fires after a beat. */
	helpSinceT: number;
	/** Who is on the move off the ball and why (runs.ts), and when the side next looks. */
	runs: Run[];
	runNextT: number;
	/** The Pivot closing the carrier last tick, or null: the other takes it over only when clearly nearer (CLOSE_SWAP_M). */
	closerId: string | null;
	/** The opponent's slot the coach wants attacked through (the game plan's exploit), if any. */
	exploitSlot: SlotId | null;
	/** Where the possession stands against the accordion spot: setting up, in its window, or past it. */
	phase: "setup" | "window";
	/** The coach's mark assignments (own slot -> opponent slot); override the matchup assignment where set. */
	planMarks: Partial<Record<SlotId, SlotId>>;
	/** Possessions before this index pay the impose cost of a mid-Turn formation change. */
	reorganisingUntilPossession: number;
	/** This Turn's possessions and their seconds: the pace the bench reads at the interval. */
	turnPossessions: number;
	turnPossessionSec: number;
}

export type BallState =
	| { kind: "held"; by: string; heldSinceT: number; steps: number; releaseUsed: boolean; actionEndT: number | null; action: HeldAction | null; gather?: Gather }
	| FlightState
	| { kind: "ground"; pos: Vec2; vel: Vec2; lastTouch: string; lastTouchSide: Side; sinceT: number; fromSpout: Side | null; decel: number; origin: GroundOrigin;
		/** When the ball cleared the Spout's lip, if it did. Absent means `sinceT` is
		 * the lip -- true of every ground-level ejection, which becomes a ground ball
		 * at the lip and never leaves the floor. An angled ejection flies first, so
		 * the two instants come apart and `sinceT` alone would under-report the gap
		 * by the whole airtime. Everything else about a ground ball still dates from
		 * `sinceT`, including the stalled-ball re-spin. */
		lipT?: number }
	| { kind: "transit"; enteredT: number; exitT: number; entryHeading: number; scoredBy: Side }
	| { kind: "dead"; reason: ClockStopReason };

/**
 * The ball coming into the hands after a contact: from where, over how long, and --
 * when it was a catch -- what the catch was. `catch` is read by the gather's own
 * sampler (a bobble pops) and by the presentation; absent, the gather is the
 * quarter-second line it always was (a ground pickup, a strip, a Spout collection).
 */
export interface Gather {
	from: Vec2;
	height: number;
	startedT: number;
	durationSec: number;
	catch?: CatchRecord;
}

/** What a catch was, as the resolver ruled it: the grade and the posture it was taken in (`physics/catch.ts`). */
export interface CatchRecord {
	grade: "clean" | "bobble";
	extension: number;
	side: number;
	blind: number;
	hands: 1 | 2;
	relSpeed: number;
	/** A ball nobody threw to him, taken in the air. */
	loose?: true;
}

/**
 * A ball in the air. The trajectory is authoritative and analytic (gravity
 * only); it ends where the venue stops it (`contactSurface`) or on the
 * floor. Nothing about the outcome is decided at release: `hands` lists who
 * may get a hand on it and from when, `contacts` who has, and `resolution`
 * carries the sporting context (what the throw was for) that the outcome is
 * read against when the ball meets a hand, the Window or a surface.
 */
export interface FlightState {
	kind: "flight";
	by: string;
	side: Side;
	purpose: "pass" | "wallPass" | "shot" | "rebound" | "recover";
	trajectory?: BallTrajectorySegment[];
	/** The last hand on the ball, for the renderer's contact pose. `kind` is what that
	 * hand did: a loose flight launched by a fumble or a knock carries the touch that
	 * spilled it, so the picture knows the ball left those hands against their will. */
	touch?: { by: string; atT: number; resolved: boolean; kind?: FlightContactKind };
	contactSurface?: "drum" | "coping" | "roof";
	/** The coping contact is above the wall: the ball is dead when it gets there (3.8). */
	overCoping?: boolean;
	timeBase?: "elapsed";
	from: Vec2;
	to: Vec2;
	releaseT: number;
	arriveT: number;
	intended: string | null;
	copingBearing: number | null;
	/** Player id -> the instant from which that player's hand can move toward the ball. */
	hands?: Record<string, number>;
	/** The play the carrier was in when he let go (`play.ts`): read by the presentation
	 * alone, so a throw starts from the pose the carry was in rather than from the chest. */
	releasePlay?: { set: number; shield: number };
	contacts?: FlightContact[];
	resolution: FlightResolution;
}

export type GroundOrigin = "spin" | "spout" | "drop" | "miss" | "block" | "stillMiss" | "loose";

/**
 * A ball still owed to the Spout.
 *
 * A ground-level ejection never needed this: the ground ball carried `fromSpout`
 * and `sinceT`, and the pickup read both off it. An angled Spout puts the ball in
 * the AIR, where a ground ball's fields do not exist, and a flight that landed
 * used to come down as `fromSpout: null` -- which would have quietly cost the
 * `spout` event, the `spout_lost` turnover, the arrival-gap telemetry and every
 * meaning `spoutPress` has. So the two facts the collection needs travel with the
 * ball whatever state it is in: which side put it through the Keep, and when it
 * cleared the lip.
 */
export interface SpoutBall {
	afterScoreBy: Side;
	/** When the ball left the lip: `secondsLipToFirstTouch` is measured from here (12). */
	lipT: number;
}

export interface BallTrajectorySegment {
	from: Vec2;
	to: Vec2;
	startT: number;
	endT: number;
	startHeight: number;
	endHeight: number;
	gravity: number;
}

export type HeldAction =
	/** `sinceT` is when the hold was decided: the presentation draws the carrier setting himself over it. */
	| { kind: "hold"; untilT: number; sinceT: number }
	/** `sinceT` is when the carry was decided and `fromSet` how set the carrier was then: the presentation brings the ball down from the shoulder over the first steps. */
	| { kind: "carry"; target: Vec2; stepsBudget: number; startPos: Vec2; sinceT: number; fromSet: number }
	| { kind: "releaseRecover"; recoverT: number };

/** How a shot that did not score ended. */
export type ShotOutcomeKind = "blocked_warden" | "blocked_other" | "miss_wide" | "miss_short" | "rim";

/** What a shot was when it left the hand: everything the `shot` and `score` events need besides the outcome. */
export interface ShotAttempt {
	shooter: string;
	side: Side;
	releaseRadiusM: number;
	offsetDeg: number;
	value: number;
	assist: string | null;
	wall: boolean;
}

export type FlightContactKind = "palm" | "tip" | "catch" | "fumble" | "intercept" | "knock" | "miss";

export interface FlightContact {
	by: string;
	atT: number;
	kind: FlightContactKind;
}

export type FlightResolution =
	/** A shot in the air; `blocker`, `deflected` and `tipped` are written by contacts. */
	| { kind: "shot"; attempt: ShotAttempt; blocker: string | null; deflected: boolean; tipped: boolean }
	| { kind: "pass"; receiver: string; distanceM: number }
	/**
	 * A ball nobody owns: a rebound, a fumble, a knock-down or a blocked shot.
	 * A blocked shot keeps its attempt so that a rebound through the Window is
	 * the defender's point conceded (4.4) and the `shot` event waits for its fate.
	 */
	| { kind: "loose"; origin: GroundOrigin; shot?: { attempt: ShotAttempt; outcome: ShotOutcomeKind; blocker: string | null }; spout?: SpoutBall }
	| { kind: "recover"; player: string }
	| { kind: "stillShot"; side: Side; shooter: string; context: "major" | "shootout"; bearing: number };

export interface Stoppage {
	kind: "freePass" | "stillShot" | "interval";
	stage: "setup" | "ready";
	startedSec: number;
	readySec: number | null;
	minSeconds: number;
	stoppedClock: boolean;
	heading: number | null;
	targets: Record<string, Vec2>;
	side: Side | null;
	taker: string | null;
	context: "major" | "shootout" | null;
	ballFrom: Vec2 | null;
	ballFromHeight?: number;
	ballTo: Vec2 | null;
}

export interface Advantage {
	side: Side;
	sinceT: number;
	offender: string;
	victim: string;
	type: "holding" | "pushing" | "crowding";
	inCone: boolean;
}

export interface MatchState {
	rs: ResolvedRuleset;
	t: number;
	/** Physical elapsed time, including setup, intervals and stopped-clock throws. */
	elapsedSec: number;
	phase: "play" | "restart" | "interval" | "shootout" | "finished";
	turn: TurnNumber;
	clock: number;
	turnLength: number;
	turnStartT: number;
	dir: RotationDir;
	heading: number;
	omega: number;
	keepStopped: boolean;
	ball: BallState;
	players: Map<string, PlayerLive>;
	teams: Record<Side, TeamLive>;
	possession: { side: Side | null; startT: number; startHeading: number; index: number; shots: number; passes: number; openSec: number; windowsSeen: number };
	stoppage: Stoppage | null;
	advantage: Advantage | null;
	score: [number, number];
	ticksThisTurn: number;
	ticks: number;
	/** Seconds the clock has been stopped (wall time of procedures), for telemetry. */
	stoppedSec: number;
	lastPasser: { id: string; t: number; wall: boolean } | null;
	sudden: boolean;
	matchSeconds: number;
}

export const polarOf = (v: Vec2): Polar => toPolar(v);
export const vecOf = (p: Polar): Vec2 => toVec(p);
export const radiusOf = (v: Vec2): number => hypot(v.x, v.y);
export const dist = (a: Vec2, b: Vec2): number => hypot(a.x - b.x, a.y - b.y);

export const emptyTurnLine = (): TurnLine => ({
	secondsPlayed: 0,
	secondsAsWarden: 0,
	distanceM: 0,
	wardenOrbitDeg: 0,
	zoneSec: emptyZoneSeconds(),
	wardenOnAxisShotsFaced: 0,
	wardenOnAxisBlocks: 0,
});

export const otherSide = (s: Side): Side => (s === "home" ? "away" : "home");

export const player = (state: MatchState, id: string): PlayerLive => {
	const p = state.players.get(id);
	if (!p) throw new Error(`unknown player ${id}`);
	return p;
};

export const onPitchPlayers = (state: MatchState, side: Side): PlayerLive[] =>
	state.teams[side].onPitch.map((id) => player(state, id));

export const wardenOf = (state: MatchState, side: Side): PlayerLive | null => {
	const id = state.teams[side].bandHolder;
	if (!id) return null;
	const p = player(state, id);
	return p.onPitch && p.isWarden ? p : null;
};

export const carrier = (state: MatchState): PlayerLive | null => (state.ball.kind === "held" ? player(state, state.ball.by) : null);

export const secondsLeftMatch = (state: MatchState): number => {
	const regulation = state.rs.turns * state.rs.turnSeconds;
	if (state.turn <= state.rs.turns) return regulation - state.t;
	return Math.max(0, state.clock);
};

export const isClutch = (state: MatchState, clutchSec: number, clutchMargin: number): boolean =>
	state.sudden || (state.turn === state.rs.turns && state.clock <= clutchSec && Math.abs(state.score[0] - state.score[1]) <= clutchMargin);

/**
 * How far off the floor this athlete is at `t`, m. Zero for anyone on it.
 *
 * The arc is the real parabola for the height the leap was taken at, so the hands
 * are at the top for an instant and the athlete is on the way down for half of it.
 * A leap whose top could be held would be a lift, and would beat every ball in the
 * air rather than the one it was timed at.
 */
export const leapHeightAt = (p: PlayerLive, t: number): number => {
	const air = p.air;
	if (!air) return 0;
	const u = (t - air.fromT) / air.durationSec;
	return u <= 0 || u >= 1 ? 0 : 4 * air.peakM * u * (1 - u);
};
