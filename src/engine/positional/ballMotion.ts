/**
 * Ball outcomes previously had no physical height and misses jumped to a sampled landing.
 * These trajectories are engine state: contacts resolve at their endpoints, and the
 * same analytic segments supply the film and live visual consumers without new draws.
 */
import { toVec, hypot } from "../../geometry/angles";
import { BALL_COR, BALL_DIAMETER_M, KEEP_RADIUS_M } from "../../geometry/constants";
import { firstSurfaceHit } from "../physics/surfaces";
import { dist, type BallState, type BallTrajectorySegment, type GroundOrigin, type MatchState, type PlayerLive, type Vec2 } from "./state";
import type { Side } from "../events";
import { BALL_RETURN_SPEED } from "./procedureConstants";
import { BALL_GRAVITY, BALL_HAND_HEIGHT, BALL_CONTACT_REACH_BASE, BALL_CONTACT_REACH_GAIN, BALL_CONTACT_HEIGHT_BASE, BALL_CONTACT_HEIGHT_GAIN, CATCH_BOBBLE_POP, CATCH_JUGGLE_REACT } from "./constants";
import { laneReactionSec } from "../physics/execution";

export const GRAVITY = BALL_GRAVITY;
export const BALL_RADIUS = BALL_DIAMETER_M / 2;
export const HAND_HEIGHT = BALL_HAND_HEIGHT;
export const windowPoint = (heading: number, depth = 0): Vec2 => toVec({ r: KEEP_RADIUS_M - depth, bearing: heading });

export const trajectorySegment = (from: Vec2, to: Vec2, startT: number, endT: number, startHeight = HAND_HEIGHT, endHeight = 1.5, gravity = GRAVITY): BallTrajectorySegment =>
	({ from: { ...from }, to: { ...to }, startT, endT, startHeight, endHeight, gravity });

export interface BallSample {
	pos: Vec2 | null;
	height: number;
	velocity: { x: number; y: number; z: number };
	visible: boolean;
}

export const sampleGather = (gather: NonNullable<Extract<BallState, { kind: "held" }>["gather"]>, carrier: { pos: Vec2; vel: Vec2 }, time: number): BallSample => {
	const a = Math.max(0, Math.min(1, (time - gather.startedT) / gather.durationSec));
	// A bobbled ball leaves the hands and comes back: a half sine of height over the
	// gather, zero at both ends, so the ball the picture draws is juggled and the hold
	// it settles into is the hold it always was. A clean gather is the line it was.
	const pop = gather.catch?.grade === "bobble" ? CATCH_BOBBLE_POP * Math.sin(Math.PI * a) : 0;
	const popRate = gather.catch?.grade === "bobble" ? (CATCH_BOBBLE_POP * Math.PI * Math.cos(Math.PI * a)) / gather.durationSec : 0;
	if (a >= 1) return { pos: { ...carrier.pos }, height: HAND_HEIGHT, velocity: { ...carrier.vel, z: 0 }, visible: true };
	return { pos: { x: gather.from.x + (carrier.pos.x - gather.from.x) * a, y: gather.from.y + (carrier.pos.y - gather.from.y) * a },
		height: gather.height + (HAND_HEIGHT - gather.height) * a + pop,
		velocity: { x: (carrier.pos.x - gather.from.x) / gather.durationSec + carrier.vel.x * a, y: (carrier.pos.y - gather.from.y) / gather.durationSec + carrier.vel.y * a, z: (HAND_HEIGHT - gather.height) / gather.durationSec + popRate }, visible: true };
};

export const sampleTrajectory = (segments: readonly BallTrajectorySegment[], time: number): BallSample & { pos: Vec2 } => {
	const segment = segments.find((s) => time <= s.endT + 1e-9) ?? segments[segments.length - 1]!;
	const duration = Math.max(1e-9, segment.endT - segment.startT);
	const t = Math.max(0, Math.min(duration, time - segment.startT));
	const vz = (segment.endHeight - segment.startHeight) / duration + segment.gravity * duration / 2;
	const vx = (segment.to.x - segment.from.x) / duration;
	const vy = (segment.to.y - segment.from.y) / duration;
	return {
		pos: t >= duration - 1e-9 ? { ...segment.to } : { x: segment.from.x + vx * t, y: segment.from.y + vy * t },
		height: Math.max(BALL_RADIUS, segment.startHeight + vz * t - segment.gravity * t * t / 2),
		velocity: { x: vx, y: vy, z: vz - segment.gravity * t }, visible: true,
	};
};

export const canContactBall = (p: PlayerLive, at: Vec2, height: number): boolean =>
	p.onPitch && !p.dismissed && !p.transition && p.excludedUntilT === null && p.mode !== "gate" && p.mode !== "off" &&
	dist(p.pos, at) <= BALL_CONTACT_REACH_BASE + BALL_CONTACT_REACH_GAIN * p.attrs.reach / 100 && height <= BALL_CONTACT_HEIGHT_BASE + BALL_CONTACT_HEIGHT_GAIN * p.attrs.reach / 100;

export const sampleBall = (s: MatchState, timeSec?: number): BallSample => {
	const b = s.ball;
	const t = timeSec ?? (b.kind === "flight" && b.timeBase === "elapsed" ? s.elapsedSec : s.t);
	const zero = { x: 0, y: 0, z: 0 };
	if (b.kind === "held") {
		const p = s.players.get(b.by)!;
		if (b.gather) return sampleGather(b.gather, p, t);
		return { pos: { ...p.pos }, height: HAND_HEIGHT, velocity: { ...p.vel, z: 0 }, visible: true };
	}
	if (b.kind === "ground") return { pos: { ...b.pos }, height: BALL_RADIUS, velocity: { ...b.vel, z: 0 }, visible: true };
	if (b.kind === "flight") {
		if (b.trajectory?.length) return sampleTrajectory(b.trajectory, t);
		if (b.purpose === "wallPass" && b.copingBearing !== null) {
			const wall = toVec({ r: s.rs.pitchRadiusM, bearing: b.copingBearing });
			const bounceT = b.releaseT + dist(b.from, wall) / 12;
			return sampleTrajectory([trajectorySegment(b.from, wall, b.releaseT, bounceT, HAND_HEIGHT, 1.5, s.rs.gravityMps2), trajectorySegment(wall, b.to, bounceT, b.arriveT, HAND_HEIGHT, 1.5, s.rs.gravityMps2)], t);
		}
		return sampleTrajectory([trajectorySegment(b.from, b.to, b.releaseT, b.arriveT, HAND_HEIGHT, 1.5, s.rs.gravityMps2)], t);
	}
	if (b.kind === "transit") {
		const a = Math.max(0, Math.min(1, (t - b.enteredT) / (b.exitT - b.enteredT)));
		const entry = windowPoint(b.entryHeading, BALL_RADIUS);
		const exit = toVec({ r: 0.85, bearing: s.heading + 180 });
		return { pos: { x: entry.x * (1 - a) + exit.x * a, y: entry.y * (1 - a) + exit.y * a }, height: 1.5 * (1 - a) + BALL_RADIUS * a, velocity: zero, visible: false };
	}
	const stop = s.stoppage;
	if (stop?.ballFrom && stop.ballTo) {
		const length = dist(stop.ballFrom, stop.ballTo);
		const elapsed = Math.max(0, s.elapsedSec - stop.startedSec);
		const a = length > 0 ? Math.min(1, elapsed * BALL_RETURN_SPEED / length) : 1;
		const pos = { x: stop.ballFrom.x + a * (stop.ballTo.x - stop.ballFrom.x), y: stop.ballFrom.y + a * (stop.ballTo.y - stop.ballFrom.y) };
		const fromHeight = stop.ballFromHeight ?? HAND_HEIGHT;
		const duration = Math.max(0.25, length / BALL_RETURN_SPEED);
		const heightAlpha = Math.min(1, elapsed / duration);
		const dx = stop.ballTo.x - stop.ballFrom.x;
		const dy = stop.ballTo.y - stop.ballFrom.y;
		const closest = Math.max(0, Math.min(1, -(stop.ballFrom.x * dx + stop.ballFrom.y * dy) / Math.max(1e-9, length * length)));
		const crossesKeep = hypot(stop.ballFrom.x + closest * dx, stop.ballFrom.y + closest * dy) < KEEP_RADIUS_M + BALL_RADIUS;
		// An official carries a dead ball; an occluded transfer is not a visible throw through the apparatus.
		return { pos, height: fromHeight + (HAND_HEIGHT - fromHeight) * heightAlpha, velocity: a < 1 ? { x: dx / length * BALL_RETURN_SPEED, y: dy / length * BALL_RETURN_SPEED, z: (HAND_HEIGHT - fromHeight) / duration } : zero, visible: !crossesKeep && hypot(pos.x, pos.y) > KEEP_RADIUS_M + BALL_RADIUS };
	}
	return { pos: null, height: BALL_RADIUS, velocity: zero, visible: false };
};

/**
 * Who may get a hand on a loose ball, and from when. Everyone on the floor reads it
 * after his own lane reaction; the athlete it just came off (`spilledBy`) reads it after
 * the juggle beat, which is what a juggle is. Nobody had a hand on a loose flight before
 * this: a rebound off the drum, a knocked-down pass and a bobble that popped up all fell
 * to the floor past bodies standing under them with their hands up.
 */
export const looseHands = (s: MatchState, startT: number, spilledBy: string | null): Record<string, number> => {
	const hands: Record<string, number> = {};
	for (const p of s.players.values()) {
		if (!p.onPitch || p.dismissed || p.transition || p.excludedUntilT !== null || p.mode === "gate" || p.mode === "off") continue;
		hands[p.id] = startT + (p.id === spilledBy ? CATCH_JUGGLE_REACT : laneReactionSec(p.attrs));
	}
	return hands;
};

/** Continue from the actual contact, retaining momentum until the floor contact.
 * `spilledBy` is the athlete whose hands the ball just left (a fumble, a knock, a palm), or null for a surface. */
export const launchRebound = (s: MatchState, at: Vec2, height: number, velocity: BallSample["velocity"], origin: GroundOrigin, by: string, side: Side, bounced = true, startT: number = s.t, spilledBy: string | null = null): void => {
	const g = s.rs.gravityMps2;
	// A ball still owed to the Spout stays owed to it through a knock or a bobble:
	// the collection is settled by whoever finally gathers it, not by whoever got a
	// hand on it first. Read off the ball being replaced rather than passed in, so
	// no call site can drop it by forgetting to.
	const spout = s.ball.kind === "flight" && s.ball.resolution.kind === "loose" ? s.ball.resolution.spout : undefined;
	const vz = bounced ? Math.max(0.6, Math.abs(velocity.z) * BALL_COR) : velocity.z;
	const duration = Math.max(0.01, (vz + Math.sqrt(vz * vz + 2 * g * Math.max(0, height - BALL_RADIUS))) / g);
	let vx = velocity.x * (bounced ? BALL_COR : 1);
	let vy = velocity.y * (bounced ? BALL_COR : 1);
	const r = hypot(at.x, at.y);
	// Surface contact reflects momentum away from the drum; player contacts retain their direction.
	if (bounced && r <= KEEP_RADIUS_M + 0.35) {
		const nx = at.x / Math.max(1e-9, r);
		const ny = at.y / Math.max(1e-9, r);
		const dot = vx * nx + vy * ny;
		if (dot < 0) { vx -= 2 * dot * nx; vy -= 2 * dot * ny; }
	}
	const to = { x: at.x + vx * duration, y: at.y + vy * duration };
	s.ball = {
		kind: "flight", purpose: "rebound", by, side, from: { ...at }, to,
		releaseT: startT, arriveT: startT + duration, intended: null, copingBearing: null,
		trajectory: [trajectorySegment(at, to, startT, startT + duration, height, BALL_RADIUS, g)],
		hands: looseHands(s, startT, spilledBy),
		resolution: { kind: "loose", origin, ...(spout ? { spout } : {}) },
	};
	constrainFlight(s);
};

/** Stop a trajectory at the first solid surface; the resolver reads the outcome where it stops. */
export const constrainFlight = (s: MatchState): void => {
	const b = s.ball;
	if (b.kind !== "flight" || !b.trajectory) return;
	for (let i = 0; i < b.trajectory.length; i++) {
		const seg = b.trajectory[i]!;
		const hit = firstSurfaceHit(seg, s.rs);
		if (!hit) continue;
		b.to = hit.pos;
		b.arriveT = hit.t;
		b.contactSurface = hit.kind;
		if (hit.overCoping) b.overCoping = true;
		else b.overCoping = undefined;
		b.trajectory = [...b.trajectory.slice(0, i), trajectorySegment(seg.from, hit.pos, seg.startT, hit.t, seg.startHeight, hit.height, seg.gravity)];
		return;
	}
};
