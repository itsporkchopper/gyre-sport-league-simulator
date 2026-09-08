import { lerp, signedDelta, wrapDeg } from "../geometry/angles";
import type { MatchEvent } from "./events";
import { snapshotOf, type MatchSnapshot } from "./live";
import { sampleGather, sampleTrajectory } from "./positional/ballMotion";
import type { MatchState, Vec2 } from "./positional/state";
import type { MatchResult } from "./types";

export interface MatchFilm {
	frames: MatchSnapshot[];
	events: MatchEvent[];
	result: MatchResult;
}

/** Capture at simulation boundaries, independently of the consumer's display rate. */
export const createFilmCollector = () => {
	const frames: MatchSnapshot[] = [];
	return {
		frames,
		capture(state: MatchState): void {
			frames.push(snapshotOf(state));
		},
	};
};

const mixVec = (a: Vec2, b: Vec2, alpha: number): Vec2 => ({ x: lerp(a.x, b.x, alpha), y: lerp(a.y, b.y, alpha) });
const mixAngle = (a: number, b: number, alpha: number): number => wrapDeg(a + signedDelta(a, b) * alpha);

/** Sample the solved match; sporting state changes only at its authoritative frame. */
export const sampleMatchFilm = (film: Pick<MatchFilm, "frames">, elapsedSec: number): MatchSnapshot | null => {
	if (!Number.isFinite(elapsedSec)) throw new RangeError("Film time must be finite");
	const frames = film.frames;
	if (!frames.length) return null;
	const time = Math.max(frames[0]!.elapsedSec, Math.min(elapsedSec, frames[frames.length - 1]!.elapsedSec));
	let low = 0;
	let high = frames.length;
	while (low < high) {
		const mid = (low + high) >>> 1;
		if (frames[mid]!.elapsedSec <= time) low = mid + 1;
		else high = mid;
	}
	const a = frames[Math.max(0, low - 1)]!;
	const b = frames[low];
	const out = structuredClone(a);
	if (!b || time === a.elapsedSec) return out;
	const alpha = (time - a.elapsedSec) / (b.elapsedSec - a.elapsedSec);
	out.elapsedSec = time;
	const sameTurn = a.turn === b.turn;
	if (sameTurn) {
		out.t = lerp(a.t, b.t, alpha);
		out.clock = lerp(a.clock, b.clock, alpha);
		out.heading = mixAngle(a.heading, b.heading, alpha);
		const nextPlayers = new Map(b.players.map((p) => [p.id, p]));
		for (const p of out.players) {
			const next = nextPlayers.get(p.id);
			if (!next || p.visible !== next.visible) continue;
			p.pos = mixVec(p.pos, next.pos, alpha);
			p.vel = mixVec(p.vel, next.vel, alpha);
			p.facing = mixAngle(p.facing, next.facing, alpha);
			// A leap is half a second long against a tick of a fiftieth, so an athlete
			// crosses fifteen film samples between the floor and the top of one. Left
			// unsampled the arc would step, and every renderer downstream reads this.
			p.lift = lerp(p.lift, next.lift, alpha);
			// A duty engages over metres of approach, and the man it is on moves; both are
			// sampled so the stance arrives at the frame rate the arc does. Across a frame
			// where the duty appears or ends the sample keeps its own side of the boundary.
			if (p.engage && next.engage) {
				p.engage.at = mixVec(p.engage.at, next.engage.at, alpha);
				p.engage.weight = lerp(p.engage.weight, next.engage.weight, alpha);
			}
		}
	}
	const flight = a.ball.flight;
	if (flight?.trajectory?.length) {
		const sampled = sampleTrajectory(flight.trajectory, flight.timeBase === "elapsed" ? time : out.t);
		out.ball.pos = sampled.pos;
		out.ball.height = sampled.height;
		out.ball.velocity = { ...sampled.velocity };
	} else if (a.ball.kind === "held" && a.ball.carrier) {
		const carrier = out.players.find((p) => p.id === a.ball.carrier);
		if (carrier) {
			if (a.ball.gather) {
				const sample = sampleGather(a.ball.gather, carrier, out.t);
				out.ball.pos = sample.pos;
				out.ball.height = sample.height;
				out.ball.velocity = sample.velocity;
			} else {
				out.ball.pos = { ...carrier.pos };
				out.ball.velocity = { ...carrier.vel, z: out.ball.velocity.z };
			}
		}
	} else if (sameTurn && a.ball.kind === "ground" && a.ball.pos && b.ball.kind === "held" && b.ball.gather) {
		out.ball.pos = mixVec(a.ball.pos, b.ball.gather.from, alpha);
		out.ball.height = lerp(a.ball.height, b.ball.gather.height, alpha);
	} else if (sameTurn && a.ball.kind === b.ball.kind && a.ball.pos && b.ball.pos) {
		out.ball.pos = mixVec(a.ball.pos, b.ball.pos, alpha);
		out.ball.height = lerp(a.ball.height, b.ball.height, alpha);
		out.ball.velocity = {
			...mixVec(a.ball.velocity, b.ball.velocity, alpha),
			z: lerp(a.ball.velocity.z, b.ball.velocity.z, alpha),
		};
	}
	return out;
};
