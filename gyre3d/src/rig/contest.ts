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
	const best: Contest = { at: { ...at.pos }, height: at.height, reach: 0 };
	// How much of a reach the athlete has committed. It arrives with the ball rather
	// than at some fixed rate, so a ball that is still a quarter of a second away has
	// the hands halfway up and one that has just gone past has them on their way down.
	const rising = 1 - Math.min(1, Math.max(0, when) / RISE);
	const falling = 1 - Math.min(1, Math.max(0, -when) / AFTER);
	const near = 1 - closest / REACH;
	const ease = (x: number) => x * x * (3 - 2 * x);
	best.reach = ease(Math.min(rising, falling)) * ease(Math.min(1, near * 1.6));
	return best.reach > 1e-4 ? best : null;
};
