/**
 * A ball in the air, and the athlete about to be within reach of it.
 *
 * Nobody on the floor reacted to a ball in flight. The engine rules a touch at the
 * instant the hand meets the ball and the rig's contest pose is keyed on that ruling, so
 * the arms went up over the tenth of a second AFTER the contact -- an athlete reaching
 * for a ball that has already gone -- and every other athlete the ball flew past stood
 * with their hands by their hips.
 *
 * There is nothing to invent here. `FlightState.trajectory` is analytic and
 * authoritative and it is published in the snapshot, so the presentation can read where
 * the ball is going to be exactly as the engine reads it, with the engine's own sampler.
 * What this returns is a reaction, not a play: the ball's path is untouched, no contact
 * is claimed, and an athlete who reaches and misses is drawn reaching and missing, which
 * is what the engine said happened.
 */
import { sampleTrajectory } from "../../../src/engine/positional/ballMotion";
import { blindness } from "../../../src/engine/physics/catch";
import { CATCH_TWO_HAND } from "../../../src/engine/positional/constants";
import type { BallTrajectorySegment } from "../../../src/engine/positional/state";

/** How far a hand gets from the athlete's own axis, in plan. An arm, a lean and a step:
 * past this the athlete is not contesting, they are watching. */
const REACH = 1.15;
/** The band of heights a standing hand covers. Below the lower edge the athlete is
 * bending rather than reaching, and the reach solver already owns that. */
const LOW = .20, HIGH = 2.50;
/** How far ahead an athlete reads a ball, and how long the reach takes to arrive. The
 * engine's own `hands` map times a reaction at a tenth to a quarter of a second by
 * attribute; this is the arm travel that follows it, and it is the same window the
 * ruled contest is given. */
const AHEAD = .50, RISE = .24;
/** An interceptor's rise. A defender's hand into a lane is a snatch at a ball he has
 * just read, not a receiver's take of a ball he has watched all the way: it goes up in
 * two thirds of the time. */
const SNATCH_RISE = .16;
/** How far a hand gets from the axis, in the engine's own terms: the reach envelope at
 * the population centre (`reachOf`), which is what the resolver judged the catch on. */
const REACH_M = .78;
/** How long the hands stay up after the ball has passed. A contest is thrown up and
 * then recovered from; this is the recovery, and it matches the engine's own .25 s. */
const AFTER = .22;
/** How finely the trajectory is read. The ball does eighteen metres a second at the
 * outside, so this is under twenty centimetres of ball between samples. */
const STEP = .01;

export interface Contest {
	/** Where the ball is at its closest approach, in the engine's own frame. */
	at: { x: number; y: number };
	height: number;
	/** The ball's velocity there, engine frame: what the approach is read off. */
	velocity: { x: number; y: number; z: number };
	/** How far into the reach the athlete is: 0 before they have begun, 1 at the ball,
	 * and back to 0 once it has gone. */
	reach: number;
}

/** The closest a flight comes to `pos` inside the window either side of `now`, and how
 * far into a reach for it the athlete is. Null when the ball never comes near enough. */
export const contestOf = (
	trajectory: readonly BallTrajectorySegment[] | undefined,
	now: number,
	pos: { x: number; y: number },
	opts: { snatch?: boolean } = {},
): Contest | null => {
	if (!trajectory?.length) return null;
	const first = trajectory[0]!, last = trajectory[trajectory.length - 1]!;
	const from = Math.max(first.startT, now - AFTER), to = Math.min(last.endT, now + AHEAD);
	if (!(to > from)) return null;
	// The gap to the athlete, or infinity where the ball is out of a standing hand's
	// band of heights: the reach solver owns a ball at the floor and nothing owns one
	// over the roof.
	const gapAt = (t: number) => {
		const at = sampleTrajectory(trajectory, Math.min(Math.max(t, first.startT), last.endT));
		return at.height < LOW || at.height > HIGH ? Infinity
			: Math.hypot(at.pos.x - pos.x, at.pos.y - pos.y);
	};
	let coarse = from, closest = Infinity;
	for (let t = from; t <= to + 1e-9; t += STEP) {
		const gap = gapAt(t);
		if (gap < closest) { closest = gap; coarse = t; }
	}
	if (!Number.isFinite(closest)) return null;
	// And refined off the sample grid it was found on. A coarse minimum moves in steps
	// of `STEP` as the window slides, and one step of ball is a tenth of a metre of gap:
	// enough to put a visible jump in the reach on the frame a new sample becomes the
	// nearest one. A dozen ternary passes settle it to well under a millimetre.
	let lo = Math.max(from, coarse - STEP), hi = Math.min(to, coarse + STEP);
	for (let i = 0; i < 12 && hi - lo > 1e-6; i++) {
		const a = lo + (hi - lo) / 3, b = hi - (hi - lo) / 3;
		if (gapAt(a) <= gapAt(b)) hi = b; else lo = a;
	}
	const t = (lo + hi) / 2, at = sampleTrajectory(trajectory, Math.min(Math.max(t, first.startT), last.endT));
	closest = gapAt(t); const when = t - now;
	if (!(closest < REACH)) return null;
	const best: Contest = { at: { ...at.pos }, height: at.height, velocity: { ...at.velocity }, reach: 0 };
	// How much of a reach the athlete has committed. It arrives with the ball rather
	// than at some fixed rate, so a ball that is still a quarter of a second away has
	// the hands halfway up and one that has just gone past has them on their way down.
	const rising = 1 - Math.min(1, Math.max(0, when) / (opts.snatch ? SNATCH_RISE : RISE));
	const falling = 1 - Math.min(1, Math.max(0, -when) / AFTER);
	// Whole for any ball inside the reach the engine judges a catch on, and falling off
	// past it to nothing at the edge of a lean and a step. It used to fall from the axis
	// outward, so a ball at the fingertips -- which the engine now rules a one-handed
	// catch at -- had the hands two thirds of the way up when the catch began and all
	// the way up on the frame after it: a hand and a wrist snapping the last third.
	const near = closest <= REACH_M ? 1 : 1 - (closest - REACH_M) / (REACH - REACH_M);
	const ease = (x: number) => x * x * (3 - 2 * x);
	best.reach = ease(Math.min(rising, falling)) * ease(near);
	return best.reach > 1e-4 ? best : null;
};

/** The catch the reach is about to make, in the engine's own words (`physics/catch.ts`),
 * read off the closest approach: how far behind the eyes the ball arrives, which side,
 * how far out on the reach, how many hands, how fast. The engine records the same
 * posture on the gather once it has ruled the catch, so the two agree at the handover.
 * The front is the run past a metre a second and the ball's own approach below it,
 * exactly as the resolver reads it: a standing receiver turns to the ball. */
export const catchRead = (contest: Contest, athlete: { pos: { x: number; y: number }; vel: { x: number; y: number } }) => {
	const dx = contest.at.x - athlete.pos.x, dy = contest.at.y - athlete.pos.y;
	const speed = Math.hypot(athlete.vel.x, athlete.vel.y);
	const v = contest.velocity, bh = Math.hypot(v.x, v.y);
	const ballDir = bh > 1e-6 ? { x: v.x / bh, y: v.y / bh } : null;
	const front = speed > 1 ? { x: athlete.vel.x / speed, y: athlete.vel.y / speed } : ballDir ? { x: -ballDir.x, y: -ballDir.y } : { x: 0, y: 1 };
	const extension = Math.min(1, Math.hypot(dx, dy) / REACH_M);
	const side = Math.max(-1, Math.min(1, (dx * front.y - dy * front.x) / REACH_M));
	return {
		blind: ballDir ? blindness(front, ballDir) : 0,
		side,
		extension,
		hands: (extension <= CATCH_TWO_HAND && Math.abs(side) <= .35 ? 2 : 1) as 1 | 2,
		relSpeed: Math.hypot(v.x - athlete.vel.x, v.y - athlete.vel.y, v.z),
	};
};
