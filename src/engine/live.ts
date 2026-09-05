/** Detached physical state shared by incremental matches and recorded playback. */
import type { MatchEvent, Side, TurnNumber } from "./events";
import type { MatchResult } from "./types";
import type { BallState, MatchState, PlayerLive, PlayerMode, Vec2 } from "./positional/state";
import { toPolar } from "../geometry/angles";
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
		flight: Pick<FlightState, "purpose" | "by" | "intended" | "releaseT" | "arriveT" | "timeBase" | "trajectory" | "touch"> | null;
	};
	players: { id: string; side: Side; pos: Vec2; vel: Vec2; onPitch: boolean; visible: boolean; isWarden: boolean; mode: PlayerMode; facing: number; action: PlayerAction }[];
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

const facingOf = (s: MatchState, p: PlayerLive): number => {
	const action = actionOf(s, p);
	if (s.ball.kind === "flight" && s.ball.by === p.id && (action === "pass" || action === "wallPass" || action === "shot")) {
		const leg = s.ball.trajectory?.[0];
		const from = leg?.from ?? s.ball.from;
		const to = leg?.to ?? s.ball.to;
		return toPolar({ x: to.x - from.x, y: to.y - from.y }).bearing;
	}
	return toPolar(Math.hypot(p.vel.x, p.vel.y) > 0.1 ? p.vel : { x: -p.pos.x, y: -p.pos.y }).bearing;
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
				...(b.timeBase ? { timeBase: b.timeBase } : {}), ...(b.trajectory ? { trajectory: b.trajectory } : {}),
				...(b.touch ? { touch: b.touch } : {}),
			}) : null,
		},
		players: [...s.players.values()].map((p) => ({
			id: p.id, side: p.side, pos: { ...p.pos }, vel: { ...p.vel },
			onPitch: p.onPitch, visible: p.onPitch || p.transition !== undefined, isWarden: p.isWarden, mode: p.mode,
			facing: facingOf(s, p),
			action: actionOf(s, p),
		})),
	};
};
