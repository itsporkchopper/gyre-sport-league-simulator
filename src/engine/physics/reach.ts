/**
 * Reach envelopes against a flight.
 *
 * Before this module a hand met a ball only where a drawn outcome had put
 * the endpoint of the flight: the receiver of a completed pass, the defender
 * of a sampled interception, the Warden of a sampled block. Here a body is a
 * cylinder of reach (radius and height from the reach attribute, the same
 * envelope `canContactBall` used) and the questions are geometric: when does
 * the ball on this segment first enter that envelope, and what is the
 * earliest point of a flight a runner can get to before the ball does?
 */

import type { Vec2 } from "../../geometry/angles";
import type { BallTrajectorySegment } from "../positional/state";
import { BALL_CONTACT_HEIGHT_BASE, BALL_CONTACT_HEIGHT_GAIN, BALL_CONTACT_REACH_BASE, BALL_CONTACT_REACH_GAIN, DT } from "../positional/constants";
import { hypot } from "../../geometry/angles";

export interface Reach {
	radiusM: number;
	heightM: number;
}

export const reachOf = (attrs: { reach: number }): Reach => ({
	radiusM: BALL_CONTACT_REACH_BASE + BALL_CONTACT_REACH_GAIN * (attrs.reach / 100),
	heightM: BALL_CONTACT_HEIGHT_BASE + BALL_CONTACT_HEIGHT_GAIN * (attrs.reach / 100),
});

const heightAt = (seg: BallTrajectorySegment, t: number): number => {
	const duration = Math.max(1e-9, seg.endT - seg.startT);
	const e = t - seg.startT;
	const vz = (seg.endHeight - seg.startHeight) / duration + seg.gravity * duration / 2;
	return seg.startHeight + vz * e - seg.gravity * e * e / 2;
};

const posAt = (seg: BallTrajectorySegment, t: number): Vec2 => {
	const duration = Math.max(1e-9, seg.endT - seg.startT);
	const u = (t - seg.startT) / duration;
	return { x: seg.from.x + u * (seg.to.x - seg.from.x), y: seg.from.y + u * (seg.to.y - seg.from.y) };
};

/**
 * The first instant in [t0, t1] at which the ball on `seg` is inside the
 * envelope of a body at `pos`, or null. A ball already inside at `t0`
 * reports `t0`; callers track who has touched a flight.
 */
export const contactAt = (seg: BallTrajectorySegment, t0: number, t1: number, pos: Vec2, reach: Reach): number | null => {
	const duration = Math.max(1e-9, seg.endT - seg.startT);
	const lo = Math.max(t0, seg.startT);
	const hi = Math.min(t1, seg.endT);
	if (hi < lo) return null;
	const vx = (seg.to.x - seg.from.x) / duration;
	const vy = (seg.to.y - seg.from.y) / duration;
	const px = seg.from.x - pos.x;
	const py = seg.from.y - pos.y;
	const a = vx * vx + vy * vy;
	let ta: number;
	let tb: number;
	if (a < 1e-12) {
		if (hypot(px, py) > reach.radiusM) return null;
		ta = lo;
		tb = hi;
	} else {
		const b = 2 * (px * vx + py * vy);
		const c = px * px + py * py - reach.radiusM * reach.radiusM;
		const disc = b * b - 4 * a * c;
		if (disc < 0) return null;
		const root = Math.sqrt(disc);
		ta = Math.max(lo, seg.startT + (-b - root) / (2 * a));
		tb = Math.min(hi, seg.startT + (-b + root) / (2 * a));
		if (tb < ta) return null;
	}
	if (heightAt(seg, ta) <= reach.heightM) return ta;
	// Above the hands at entry: the first descent through the reach height inside the horizontal window, if any.
	const e0 = ta - seg.startT;
	const vz = (seg.endHeight - seg.startHeight) / duration + seg.gravity * duration / 2 - seg.gravity * e0;
	if (seg.gravity <= 0) return null;
	const disc = vz * vz + 2 * seg.gravity * (heightAt(seg, ta) - reach.heightM);
	if (disc < 0) return null;
	const drop = ta + (vz + Math.sqrt(disc)) / seg.gravity;
	return drop <= tb ? drop : null;
};

export interface Runner {
	pos: Vec2;
	vmax: number;
	reach: Reach;
	/** How he is moving now, how hard he can push, and when now is. Absent, he is a point that moves at vmax in any direction from `reactAt`. */
	motion?: { vel: Vec2; amax: number; now: number };
}

/**
 * The earliest point of the flight the runner can reach before the ball,
 * starting to move at `reactAt`, or null. Sampled at the simulation step
 * along each segment, so the answer is a point the loop will actually see.
 *
 * With `motion` he keeps the pace he has and can only bend it: the point must be
 * within what his push makes of the distance off his present line. Without it a man
 * at a run was sent back for a ball he had already run past, and throws to moving men
 * priced at 95% came off 80% of the time.
 */
export const interceptPoint = (segments: readonly BallTrajectorySegment[], runner: Runner, reactAt: number): { pos: Vec2; t: number } | null => {
	for (const seg of segments) {
		const start = Math.max(seg.startT, reactAt);
		if (start > seg.endT) continue;
		for (let t = start; t <= seg.endT + 1e-9; t += DT) {
			const at = Math.min(t, seg.endT);
			if (heightAt(seg, at) > runner.reach.heightM) continue;
			const p = posAt(seg, at);
			const travel = Math.max(0, hypot(p.x - runner.pos.x, p.y - runner.pos.y) - runner.reach.radiusM);
			const m = runner.motion;
			if (m) {
				const left = at - Math.max(m.now, reactAt);
				if (left < -1e-9 || travel > runner.vmax * left + 1e-9) continue;
				const off = hypot(p.x - runner.pos.x - m.vel.x * left, p.y - runner.pos.y - m.vel.y * left) - runner.reach.radiusM;
				if (off <= 0.5 * m.amax * left * left + 1e-9) return { pos: p, t: at };
			} else if (reactAt + travel / Math.max(1e-6, runner.vmax) <= at + 1e-9) return { pos: p, t: at };
			if (at >= seg.endT) break;
		}
	}
	return null;
};
