/**
 * The match event stream: the engine's only observational output.
 *
 * TDD section 12.1 names the seven events the scorer's table records (SCORE,
 * SHOT, SPOUT, TURNOVER, FOUL, BAND, SUB) and their fields; those are here
 * verbatim, plus the engine-level events a play-by-play needs. Every event
 * carries the same header. Numbers are rounded at emit time so the stream is
 * JSON-stable and fingerprints do not depend on float printing. Events are
 * pure observation: the emitter draws no randomness and the stats are folded
 * from this array, never kept in parallel.
 */

import type { Zone } from "../geometry/zones";

import type { AttackPlayId, DefencePlayId } from "../tactics/playbook";

export type Side = "home" | "away";
export type PlayerId = string;
/** 1-3 regulation Turns, 4 the Sudden Turn (law 1.4), 5 the Still Shot shootout. */
export type TurnNumber = 1 | 2 | 3 | 4 | 5;
export type RotationDirection = "cw" | "ccw";

export type ShotOutcome = "miss_wide" | "miss_short" | "blocked_warden" | "blocked_other" | "rim";
export const SHOT_OUTCOMES: readonly ShotOutcome[] = ["miss_wide", "miss_short", "blocked_warden", "blocked_other", "rim"];

export type TurnoverCause = "intercept" | "strip" | "steps" | "seconds" | "double_release" | "coping_out" | "spout_lost";
export const TURNOVER_CAUSES: readonly TurnoverCause[] = [
	"intercept",
	"strip",
	"steps",
	"seconds",
	"double_release",
	"coping_out",
	"spout_lost",
];

export type FoulClass = "minor" | "major";
export type FoulType =
	| "steps"
	| "seconds"
	| "doubleRelease"
	| "footLift"
	| "crowding"
	| "holding"
	| "pushing"
	| "wardenContact"
	| "plugging"
	| "deadBallInterference"
	| "highContact"
	| "dissent"
	| "simulation";
export const FOUL_TYPES: readonly FoulType[] = [
	"steps",
	"seconds",
	"doubleRelease",
	"footLift",
	"crowding",
	"holding",
	"pushing",
	"wardenContact",
	"plugging",
	"deadBallInterference",
	"highContact",
	"dissent",
	"simulation",
];
export type Sanction = "freePass" | "stillShot" | "stillShotExclusion" | "dismissal";
export type ClockStopReason = "majorFoul" | "injury" | "copingOut" | "apparatus";
export type StillShotContext = "major" | "shootout";
export type OutcomeMethod = "regulation" | "suddenTurn" | "shootout";

export interface EventBase {
	/** Physical elapsed time including procedures; absent in legacy event recordings. */
	elapsedSec?: number;
	/** Cumulative running-clock seconds since the first Spin; monotone. */
	t: number;
	turn: TurnNumber;
	/** Seconds remaining in the Turn (0 during the shootout). */
	clock: number;
	/** Window heading, deg clockwise from 12 o'clock, [0, 360). */
	heading: number;
	/** Score AFTER this event. */
	score: [home: number, away: number];
}

/** Continuous per-player integrals snapshotted at the end of each Turn. */
export interface TurnLine {
	secondsPlayed: number;
	secondsAsWarden: number;
	distanceM: number;
	wardenOrbitDeg: number;
	zoneSec: Record<Zone, number>;
	/** Shots faced as Warden while on the axis (|bearing - heading| <= 15 deg). */
	wardenOnAxisShotsFaced: number;
	wardenOnAxisBlocks: number;
}

export interface AttemptFields {
	side: Side;
	player: PlayerId;
	/** Nominal value by release position (law 4.2). */
	value: number;
	radiusM: number;
	radiusBin: number;
	/** Signed, positive = leading edge. */
	offsetDeg: number;
	offsetBin: number;
	inCone: boolean;
	kicked: boolean;
	assist?: PlayerId;
	wall?: true;
}

export type MatchEventBody =
	| { kind: "turnStart"; direction: RotationDirection; durationSec: number }
	| { kind: "turnEnd"; lines: Record<PlayerId, TurnLine> }
	| { kind: "spin"; spoutHeading: number; contested?: true }
	| { kind: "spout"; side: Side; player: PlayerId; contested: boolean; secondsLipToFirstTouch: number; afterScoreBy: Side }
	/** `brokenBy` is the defender who knocked an incomplete pass down; absent, nobody touched it or the receiver dropped it. */
	| { kind: "pass"; side: Side; from: PlayerId; to: PlayerId; distanceM: number; complete: boolean; brokenBy?: PlayerId }
	| { kind: "wallPass"; side: Side; from: PlayerId; to: PlayerId; distanceM: number; complete: boolean; copingBearing: number; brokenBy?: PlayerId }
	/** `grade` absent is a clean catch; `hands` absent is two of them. `loose` is a ball nobody threw to him, off the floor or out of the air. */
	| { kind: "catch"; side: Side; player: PlayerId; radiusM: number; bearing: number; loose?: true; air?: true; grade?: "bobble"; hands?: 1 }
	| { kind: "drop"; side: Side; player: PlayerId }
	| { kind: "release"; side: Side; player: PlayerId }
	| { kind: "recover"; side: Side; player: PlayerId }
	| { kind: "carry"; side: Side; player: PlayerId; steps: number; seconds: number; fromRadiusM: number; toRadiusM: number }
	| ({ kind: "shot"; outcome: ShotOutcome; blocker?: PlayerId } & AttemptFields)
	| ({ kind: "score"; points: number; headingAtEntry: number; deflected: boolean; tipped?: true } & AttemptFields)
	| { kind: "turnover"; side: Side; player: PlayerId; cause: TurnoverCause; by?: PlayerId }
	| {
			kind: "foul";
			side: Side;
			offender: PlayerId;
			victim?: PlayerId;
			class: FoulClass;
			type: FoulType;
			inCone: boolean;
			sanction: Sanction;
			advantage?: true;
	  }
	| { kind: "advantage"; side: Side; lapsed?: true }
	| { kind: "freePass"; side: Side; taker: PlayerId; radiusM: number; bearing: number }
	| { kind: "stillShot"; side: Side; shooter: PlayerId; made: boolean; context: StillShotContext; bearing: number }
	| { kind: "spoutRestart"; contested: boolean }
	| { kind: "clockStop"; reason: ClockStopReason }
	| { kind: "clockStart" }
	| { kind: "band"; side: Side; outgoing: PlayerId; incoming: PlayerId; botched?: true }
	| { kind: "sub"; side: Side; out: PlayerId; in: PlayerId }
	/** A possession opens: what the attack called and what the defence set against it. */
	| { kind: "play"; side: Side; attack: AttackPlayId; defence: DefencePlayId; phase?: "reset" }
	/** The adaptive coach's notes for the Turn just played, emitted at the interval (adaptive layer only). */
	| { kind: "plan"; side: Side; turn: TurnNumber; notes: string[] }
	| { kind: "exclusionStart"; side: Side; player: PlayerId; untilT: number }
	| { kind: "exclusionEnd"; side: Side; player: PlayerId }
	| { kind: "dismissal"; side: Side; player: PlayerId }
	| { kind: "injury"; side: Side; player: PlayerId; severity: "knock" | "out" }
	| { kind: "matchEnd"; winner: Side; method: OutcomeMethod };

export type MatchEvent = EventBase & MatchEventBody;
export type MatchEventKind = MatchEventBody["kind"];

export const MATCH_EVENT_KINDS: readonly MatchEventKind[] = [
	"turnStart",
	"turnEnd",
	"spin",
	"spout",
	"pass",
	"wallPass",
	"catch",
	"drop",
	"release",
	"recover",
	"carry",
	"shot",
	"score",
	"turnover",
	"foul",
	"advantage",
	"freePass",
	"stillShot",
	"spoutRestart",
	"clockStop",
	"clockStart",
	"band",
	"play",
	"plan",
	"sub",
	"exclusionStart",
	"exclusionEnd",
	"dismissal",
	"injury",
	"matchEnd",
];

const noNegZero = (v: number): number => (v === 0 ? 0 : v);
export const round2 = (v: number): number => noNegZero(Math.round(v * 100) / 100);
export const round1 = (v: number): number => noNegZero(Math.round(v * 10) / 10);

/** TDD 12.1 bins: shooter radius in 0.5 m bins, angular offset in signed 5 deg bins. */
export const radiusBin = (r: number): number => noNegZero(Math.floor(r / 0.5) * 0.5);
export const offsetBin = (deg: number): number => noNegZero(Math.round(deg / 5) * 5);

/**
 * The emitter. The loop keeps the cursor fields current; `emit` stamps the
 * header and rounds. It never draws randomness.
 */
export interface EventSink {
	elapsedSec: number;
	readonly events: MatchEvent[];
	t: number;
	turn: TurnNumber;
	clock: number;
	heading: number;
	score: [number, number];
	emit(body: MatchEventBody): void;
}

export const createEventSink = (): EventSink => {
	const sink: EventSink = {
		elapsedSec: 0,
		events: [],
		t: 0,
		turn: 1,
		clock: 0,
		heading: 0,
		score: [0, 0],
		emit(body) {
			const rounded = roundBody(body);
			sink.events.push({
				elapsedSec: round2(sink.elapsedSec),
				t: round2(sink.t),
				turn: sink.turn,
				clock: round2(Math.max(0, sink.clock)),
				heading: round1(sink.heading),
				score: [sink.score[0], sink.score[1]],
				...rounded,
			});
		},
	};
	return sink;
};

const roundBody = (body: MatchEventBody): MatchEventBody => {
	switch (body.kind) {
		case "shot":
		case "score":
			return {
				...body,
				radiusM: round2(body.radiusM),
				offsetDeg: round1(body.offsetDeg),
				...(body.kind === "score" ? { headingAtEntry: round1(body.headingAtEntry) } : {}),
			};
		case "pass":
		case "wallPass":
			return { ...body, distanceM: round2(body.distanceM), ...(body.kind === "wallPass" ? { copingBearing: round1(body.copingBearing) } : {}) };
		case "catch":
			return { ...body, radiusM: round2(body.radiusM), bearing: round1(body.bearing) };
		case "carry":
			return { ...body, seconds: round2(body.seconds), fromRadiusM: round2(body.fromRadiusM), toRadiusM: round2(body.toRadiusM) };
		case "spout":
			return { ...body, secondsLipToFirstTouch: round2(body.secondsLipToFirstTouch) };
		case "freePass":
			return { ...body, radiusM: round2(body.radiusM), bearing: round1(body.bearing) };
		case "stillShot":
			return { ...body, bearing: round1(body.bearing) };
		case "spin":
			return { ...body, spoutHeading: round1(body.spoutHeading) };
		case "exclusionStart":
			return { ...body, untilT: round2(body.untilT) };
		case "turnEnd": {
			const lines: Record<PlayerId, TurnLine> = {};
			for (const [pid, l] of Object.entries(body.lines)) {
				lines[pid] = {
					secondsPlayed: round2(l.secondsPlayed),
					secondsAsWarden: round2(l.secondsAsWarden),
					distanceM: round2(l.distanceM),
					wardenOrbitDeg: round1(l.wardenOrbitDeg),
					zoneSec: {
						collar: round2(l.zoneSec.collar),
						ring: round2(l.zoneSec.ring),
						cinder: round2(l.zoneSec.cinder),
						field: round2(l.zoneSec.field),
						verge: round2(l.zoneSec.verge),
					},
					wardenOnAxisShotsFaced: l.wardenOnAxisShotsFaced,
					wardenOnAxisBlocks: l.wardenOnAxisBlocks,
				};
			}
			return { kind: "turnEnd", lines };
		}
		default:
			return body;
	}
};
