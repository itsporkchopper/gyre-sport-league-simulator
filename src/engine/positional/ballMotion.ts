/**
 * Ball outcomes previously had no physical height and misses jumped to a sampled landing.
 * These trajectories are engine state: contacts resolve at their endpoints, and the
 * same analytic segments supply the film and live visual consumers without new draws.
 */
import { toVec } from "../../geometry/angles";
import { BALL_COR, BALL_DIAMETER_M, KEEP_RADIUS_M, KEEP_ROOF_HEIGHT_M, KEEP_HALO_HEIGHT_M, WINDOW_WIDTH_M, WINDOW_SILL_M, WINDOW_HEIGHT_M } from "../../geometry/constants";
import { dist, type BallState, type BallTrajectorySegment, type GroundOrigin, type MatchState, type PlayerLive, type Vec2 } from "./state";
import type { Side } from "../events";
import { BALL_RETURN_SPEED } from "./procedureConstants";
import { BALL_GRAVITY, BALL_HAND_HEIGHT, BALL_CONTACT_REACH_BASE, BALL_CONTACT_REACH_GAIN, BALL_CONTACT_HEIGHT_BASE, BALL_CONTACT_HEIGHT_GAIN } from "./constants";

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
	if (a >= 1) return { pos: { ...carrier.pos }, height: HAND_HEIGHT, velocity: { ...carrier.vel, z: 0 }, visible: true };
	return { pos: { x: gather.from.x + (carrier.pos.x - gather.from.x) * a, y: gather.from.y + (carrier.pos.y - gather.from.y) * a },
		height: gather.height + (HAND_HEIGHT - gather.height) * a,
		velocity: { x: (carrier.pos.x - gather.from.x) / gather.durationSec + carrier.vel.x * a, y: (carrier.pos.y - gather.from.y) / gather.durationSec + carrier.vel.y * a, z: (HAND_HEIGHT - gather.height) / gather.durationSec }, visible: true };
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

/** A score needs a frontal, whole-ball passage through the moving opening and clear Throat. */
export const canEnterWindow = (s: MatchState, flight: Extract<MatchState["ball"], { kind: "flight" }>, heading = s.heading): boolean => {
	const segment = flight.trajectory?.[flight.trajectory.length - 1];
	if (!segment) return false;
	for (const prior of flight.trajectory!.slice(0, -1)) {
		const dx = prior.to.x - prior.from.x;
		const dy = prior.to.y - prior.from.y;
		const u = Math.max(0, Math.min(1, -(prior.from.x * dx + prior.from.y * dy) / Math.max(1e-9, dx * dx + dy * dy)));
		if (Math.hypot(prior.from.x + u * dx, prior.from.y + u * dy) < KEEP_RADIUS_M + BALL_RADIUS) return false;
	}
	const normal = toVec({ r: 1, bearing: heading });
	const tangent = { x: normal.y, y: -normal.x };
	const duration = segment.endT - segment.startT;
	if (duration <= 0) return false;
	const vx = (segment.to.x - segment.from.x) / duration;
	const vy = (segment.to.y - segment.from.y) / duration;
	const vn = vx * normal.x + vy * normal.y;
	const fromN = segment.from.x * normal.x + segment.from.y * normal.y;
	if (vn >= 0 || fromN <= KEEP_RADIUS_M + BALL_RADIUS) return false;
	const toN = segment.to.x * normal.x + segment.to.y * normal.y;
	if (toN > KEEP_RADIUS_M - BALL_RADIUS + 1e-9) return false;
	const vz = (segment.endHeight - segment.startHeight) / duration + segment.gravity * duration / 2;
	for (const depth of [0, s.rs.cone.throatDepthM]) {
		const time = (KEEP_RADIUS_M - depth - fromN) / vn;
		if (time < 0) return false;
		const lateral = (segment.from.x + vx * time) * tangent.x + (segment.from.y + vy * time) * tangent.y;
		const height = segment.startHeight + vz * time - segment.gravity * time * time / 2;
		if (Math.abs(lateral) + BALL_RADIUS > WINDOW_WIDTH_M / 2 + 1e-9 || height - BALL_RADIUS < WINDOW_SILL_M || height + BALL_RADIUS > WINDOW_SILL_M + WINDOW_HEIGHT_M) return false;
	}
	return true;
};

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
			return sampleTrajectory([trajectorySegment(b.from, wall, b.releaseT, bounceT), trajectorySegment(wall, b.to, bounceT, b.arriveT)], t);
		}
		return sampleTrajectory([trajectorySegment(b.from, b.to, b.releaseT, b.arriveT)], t);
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
		const crossesKeep = Math.hypot(stop.ballFrom.x + closest * dx, stop.ballFrom.y + closest * dy) < KEEP_RADIUS_M + BALL_RADIUS;
		// An official carries a dead ball; an occluded transfer is not a visible throw through the apparatus.
		return { pos, height: fromHeight + (HAND_HEIGHT - fromHeight) * heightAlpha, velocity: a < 1 ? { x: dx / length * BALL_RETURN_SPEED, y: dy / length * BALL_RETURN_SPEED, z: (HAND_HEIGHT - fromHeight) / duration } : zero, visible: !crossesKeep && Math.hypot(pos.x, pos.y) > KEEP_RADIUS_M + BALL_RADIUS };
	}
	return { pos: null, height: BALL_RADIUS, velocity: zero, visible: false };
};

/** Continue from the actual contact, retaining momentum until the floor contact. */
export const launchRebound = (s: MatchState, at: Vec2, height: number, velocity: BallSample["velocity"], origin: GroundOrigin, by: string, side: Side, bounced = true): void => {
	const vz = bounced ? Math.max(0.6, Math.abs(velocity.z) * BALL_COR) : velocity.z;
	const duration = Math.max(0.01, (vz + Math.sqrt(vz * vz + 2 * GRAVITY * Math.max(0, height - BALL_RADIUS))) / GRAVITY);
	let vx = velocity.x * (bounced ? BALL_COR : 1);
	let vy = velocity.y * (bounced ? BALL_COR : 1);
	const r = Math.hypot(at.x, at.y);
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
		releaseT: s.t, arriveT: s.t + duration, intended: null, copingBearing: null,
		trajectory: [trajectorySegment(at, to, s.t, s.t + duration, height, BALL_RADIUS)],
		resolution: { kind: "loose", origin },
	};
	constrainFlight(s);
};

/** Stop a trajectory at the first solid surface; resolution starts the next physical segment there. */
export const constrainFlight = (s: MatchState): void => {
	const b = s.ball;
	if (b.kind !== "flight" || !b.trajectory) return;
	if (b.resolution.kind === "shot" && b.resolution.outcome === "score") {
		if (canEnterWindow(s, b, s.heading + s.omega * (b.arriveT - s.t))) return;
		b.resolution.outcome = "rim";
		b.resolution.deflected = false;
		b.resolution.tipped = false;
	}
	if (b.resolution.kind === "stillShot") return;
	for (let i = 0; i < b.trajectory.length; i++) {
		const seg = b.trajectory[i]!;
		const dx = seg.to.x - seg.from.x;
		const dy = seg.to.y - seg.from.y;
		const a = dx * dx + dy * dy;
		let first = 2;
		let boundary: "drum" | "coping" | "roof" = "drum";
		for (const [radius, name] of [[KEEP_RADIUS_M + BALL_RADIUS, "drum"], [s.rs.pitchRadiusM - BALL_RADIUS, "coping"]] as const) {
			if (a < 1e-9) break;
			const bb = 2 * (seg.from.x * dx + seg.from.y * dy);
			const c = seg.from.x * seg.from.x + seg.from.y * seg.from.y - radius * radius;
			const discriminant = bb * bb - 4 * a * c;
			if (discriminant < 0) continue;
			for (const u of [(-bb - Math.sqrt(discriminant)) / (2 * a), (-bb + Math.sqrt(discriminant)) / (2 * a)]) {
				if (u <= 1e-6 || u >= 1 - 1e-6 || u >= first) continue;
				const dot = (seg.from.x + u * dx) * dx + (seg.from.y + u * dy) * dy;
				if ((name === "drum" && dot >= 0) || (name === "coping" && dot <= 0)) continue;
				if (name === "drum" && sampleTrajectory([seg], seg.startT + u * (seg.endT - seg.startT)).height - BALL_RADIUS > KEEP_HALO_HEIGHT_M) continue;
				first = u;
				boundary = name;
			}
		}
		if (seg.gravity > 0) {
			const duration = seg.endT - seg.startT;
			const vz = (seg.endHeight - seg.startHeight) / duration + seg.gravity * duration / 2;
			const disc = vz * vz + 2 * seg.gravity * (seg.startHeight - KEEP_ROOF_HEIGHT_M - BALL_RADIUS);
			if (disc >= 0) {
				const time = (vz + Math.sqrt(disc)) / seg.gravity;
				const u = time / duration;
				if (u > 1e-6 && u < 1 - 1e-6 && u < first && Math.hypot(seg.from.x + u * dx, seg.from.y + u * dy) <= KEEP_RADIUS_M + BALL_RADIUS) {
					first = u;
					boundary = "roof";
				}
			}
		}
		if (first > 1) continue;
		const atT = seg.startT + first * (seg.endT - seg.startT);
		const hit = sampleTrajectory([seg], atT);
		b.to = hit.pos;
		b.arriveT = atT;
		b.contactSurface = boundary;
		b.trajectory = [...b.trajectory.slice(0, i), trajectorySegment(seg.from, hit.pos, seg.startT, atT, seg.startHeight, hit.height, seg.gravity)];
		const overCoping = boundary === "coping" && hit.height - BALL_RADIUS > 0.9;
		if (b.resolution.kind === "shot") { b.resolution.outcome = "miss_wide"; b.resolution.blocker = null; b.resolution.overCoping = overCoping; }
		else if (overCoping) b.resolution = { kind: "copingOut" };
		else b.resolution = { kind: "surface", boundary };
		return;
	}
};
