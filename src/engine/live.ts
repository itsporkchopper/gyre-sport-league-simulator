/** Detached physical state shared by incremental matches and recorded playback. */
import type { MatchEvent, Side, TurnNumber } from "./events";
import type { MatchResult } from "./types";
import type { BallState, MatchState, PlayerLive, PlayerMode, Vec2 } from "./positional/state";
import { leapHeightAt, player } from "./positional/state";
import { signedDelta, toPolar, wrapDeg } from "../geometry/angles";
import { sampleBall } from "./positional/ballMotion";

type FlightState = Extract<BallState, { kind: "flight" }>;

export type PlayerAction = "idle" | "run" | "carry" | "hold" | "releaseRecover" | "pass" | "wallPass" | "shot" | "block" | "chase" | "procedure" | "off";

export interface MatchSnapshot {
	/** Running match seconds at the latest resolved engine tick; frozen during stoppages. */
	t: number;
	/** Presentation seconds, including stopped-clock procedures. */
	elapsedSec: number;
	phase: MatchState["phase"];
	turn: TurnNumber;
	clock: number;
	heading: number;
	direction: "cw" | "ccw";
	score: { home: number; away: number };
	ball: {
		kind: BallState["kind"];
		pos: Vec2 | null;
		height: number;
		velocity: { x: number; y: number; z: number };
		visible: boolean;
		carrier: string | null;
		gather: Extract<BallState, { kind: "held" }>["gather"] | null;
		flight: Pick<FlightState, "purpose" | "by" | "intended" | "releaseT" | "arriveT" | "timeBase" | "trajectory" | "touch" | "hands"> | null;
	};
	players: { id: string; side: Side; pos: Vec2; vel: Vec2; onPitch: boolean; visible: boolean; isWarden: boolean; mode: PlayerMode; facing: number; action: PlayerAction;
		/** How far this athlete's hips are off the floor, m (6.5). Zero for anyone on it,
		 * which is almost everyone on almost every tick; the rig reads it as the arc. */
		lift: number;
		/** How tired this athlete is, 0 fresh and 1 spent. It already reaches the picture
		 * indirectly -- the speed cap slows a tired athlete and the rig draws the slower
		 * gait -- but a tired body does not simply move slower, it carries itself
		 * differently: lower hips, more trunk, less arm. Nothing in a velocity says that,
		 * and this is the only number that does. */
		fatigue: number }[];
}

export interface LiveMatchFrame {
	snapshot: MatchSnapshot;
	/** Newly resolved events, once per advance, including when result events are disabled. */
	events: MatchEvent[];
	result: MatchResult | null;
}

export interface LiveMatch {
	/** Absolute elapsed seconds, including stoppages. Finite, nonnegative and monotonic. */
	advanceTo(timeSec: number): LiveMatchFrame;
}

const actionOf = (s: MatchState, p: PlayerLive): PlayerAction => {
	if (p.transition) return "procedure";
	if (!p.onPitch) return "off";
	if (p.mode === "procedure" || p.mode === "gate") return "procedure";
	if (s.ball.kind === "flight" && s.ball.touch?.by === p.id && s.ball.touch.resolved) {
		const time = s.ball.timeBase === "elapsed" ? s.elapsedSec : s.t;
		if (time >= s.ball.touch.atT && time - s.ball.touch.atT < 0.25) return "block";
	}
	if (s.ball.kind === "held" && s.ball.by === p.id) return s.ball.action?.kind ?? "hold";
	if (s.ball.kind === "flight" && s.ball.by === p.id) {
		const time = s.ball.timeBase === "elapsed" ? s.elapsedSec : s.t;
		if (time - s.ball.releaseT < 0.35 && s.ball.purpose !== "rebound") return s.ball.purpose === "recover" ? "releaseRecover" : s.ball.purpose;
	}
	if (p.mode === "ball") return "chase";
	return Math.hypot(p.vel.x, p.vel.y) > 0.1 ? "run" : "idle";
};

/**
 * How much travel across a watching body a slide carries, in m/s. A slide's step
 * length and its base are the same measurement -- the feet are on the line of travel
 * -- so past this it is a gait no hip opens far enough for.
 */
const SLIDE_ACROSS = 1.4;
/**
 * The band over which an athlete stops being able to keep their eyes off their own
 * line at all. Below the first they can give ground and hold any angle; above the
 * second they are running, and a runner faces where they run.
 */
const GIVE_GROUND = 1.6, TURN_AND_RUN = 2.8;
const ramp = (x: number, lo: number, hi: number): number => {
	const u = Math.min(1, Math.max(0, (x - lo) / (hi - lo)));
	return u * u * (3 - 2 * u);
};

/**
 * What this athlete has their eyes on, or null when it is simply where they are going.
 *
 * Every answer here is resolved state the engine already committed to -- the chase,
 * the marks, the carrier. Nothing is decided and nothing is advanced; this only says
 * which of them an athlete is looking at.
 */
const attentionOf = (s: MatchState, p: PlayerLive, ball: Vec2 | null): Vec2 | null => {
	if (!p.onPitch || p.mode === "gate" || p.mode === "procedure" || p.transition) return null;
	if (p.mode === "ball") return ball;
	const carrier = s.ball.kind === "held" ? player(s, s.ball.by) : null;
	if (carrier?.id === p.id) return null;
	// Attackers off the ball are running routes, not watching: the rig gives everyone a
	// look at the play through the head alone, and turning their whole body onto the
	// ball would have the shelf running its cuts sideways. Read off the carrier where
	// there is one and off the possession record otherwise, because a strip separates
	// the two for a beat.
	if (carrier ? carrier.side === p.side : s.possession.side === p.side) return null;
	// The Warden owns the axis and the ball is the only thing that comes down it.
	if (p.isWarden) return carrier?.pos ?? ball;
	// A marker watches his man; the man is where the ball is going to be.
	const marked = p.slot ? s.teams[p.side].marks[p.slot] : undefined;
	if (marked) {
		const m = player(s, marked);
		if (m.onPitch) return m.pos;
	}
	return carrier?.pos ?? ball;
};

const facingOf = (s: MatchState, p: PlayerLive, ball: Vec2 | null): number => {
	const action = actionOf(s, p);
	if (s.ball.kind === "flight" && s.ball.by === p.id && (action === "pass" || action === "wallPass" || action === "shot")) {
		const leg = s.ball.trajectory?.[0];
		const from = leg?.from ?? s.ball.from;
		const to = leg?.to ?? s.ball.to;
		return toPolar({ x: to.x - from.x, y: to.y - from.y }).bearing;
	}
	const travel = toPolar(Math.hypot(p.vel.x, p.vel.y) > 0.1 ? p.vel : { x: -p.pos.x, y: -p.pos.y }).bearing;
	const at = attentionOf(s, p, ball);
	if (!at) return travel;
	const dx = at.x - p.pos.x;
	const dy = at.y - p.pos.y;
	// Standing on top of what you are watching gives no bearing worth holding: it sweeps
	// the whole compass in a step, and a body that followed it would spin.
	if (Math.hypot(dx, dy) < 0.6) return travel;
	const watch = toPolar({ x: dx, y: dy }).bearing;
	const off = signedDelta(watch, travel);
	const speed = Math.hypot(p.vel.x, p.vel.y);
	// How far off their own line the athlete may still be looking. Everything at a walk;
	// at pace, only as far as the travel across the chest stays inside what a slide
	// carries; and once they are running, nothing -- a defender beaten for pace turns
	// and races for the ground rather than holding an angle they have already lost.
	//
	// This is a clamp on the angle and not a blend toward the travel, because the travel
	// across a chest is not monotonic in that angle: rotating a backpedal toward its own
	// line takes it through square, where the whole of the speed is across the body. The
	// first shape of this rule did exactly that, and produced the one thing it existed to
	// prevent -- a five-metre-a-second slide -- out of a perfectly ordinary retreat.
	const slide = (Math.asin(Math.min(1, SLIDE_ACROSS / Math.max(speed, 1e-6))) * 180) / Math.PI;
	const limit = 180 + (slide - 180) * ramp(speed, GIVE_GROUND, TURN_AND_RUN);
	return wrapDeg(travel - Math.max(-limit, Math.min(limit, off)));
};

export const snapshotOf = (s: MatchState): MatchSnapshot => {
	const b = s.ball;
	const sampled = sampleBall(s);
	return {
		t: s.t, elapsedSec: s.elapsedSec, phase: s.phase,
		turn: s.turn, clock: s.clock, heading: s.heading,
		direction: s.dir === 1 ? "cw" : "ccw",
		score: { home: s.score[0], away: s.score[1] },
		ball: {
			kind: b.kind, ...sampled, pos: sampled.pos ? { ...sampled.pos } : null,
			velocity: { ...sampled.velocity }, carrier: b.kind === "held" ? b.by : null,
			gather: b.kind === "held" && b.gather ? structuredClone(b.gather) : null,
			flight: b.kind === "flight" ? structuredClone({
				purpose: b.purpose, by: b.by, intended: b.intended, releaseT: b.releaseT, arriveT: b.arriveT,
				// When each athlete's hand may start moving toward this ball -- their own
				// reaction time, which the engine computes at the release and reads back when
				// the contact resolves. The presentation needs it for the same reason the
				// resolver does: an arm that starts before the athlete has read the ball is
				// a body that knew, and an arm that starts at the touch is one that did not
				// react at all. See `gyre3d/src/rig/contest.ts`.
				...(b.hands ? { hands: { ...b.hands } } : {}),
				...(b.timeBase ? { timeBase: b.timeBase } : {}), ...(b.trajectory ? { trajectory: b.trajectory } : {}),
				...(b.touch ? { touch: b.touch } : {}),
			}) : null,
		},
		players: [...s.players.values()].map((p) => ({
			id: p.id, side: p.side, pos: { ...p.pos }, vel: { ...p.vel },
			onPitch: p.onPitch, visible: p.onPitch || p.transition !== undefined, isWarden: p.isWarden, mode: p.mode,
			facing: facingOf(s, p, sampled.pos),
			action: actionOf(s, p),
			lift: leapHeightAt(p, s.t),
			fatigue: p.fatigue,
		})),
	};
};
