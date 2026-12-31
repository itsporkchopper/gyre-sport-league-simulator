/**
 * What a look and the ball are worth to the decision layer, TDD section 8.5.
 *
 * A look is points if scored times the chance of scoring, with the Keep turned
 * and the Warden moved to where they will be by then. The ball is worth the
 * best look its holder will have, or the possession it keeps alive. Until
 * December 2026 a `locationValue` priced holding, carrying and passing as if the
 * Window were centred on the spot: it said 0.6 where sides went on to score
 * 0.2, and could not tell a good receiver from a bad one.
 */

import { centerOf } from "../../attributes/centers";
import { z50 } from "../../attributes/scale";
import { bearingFromOffset, DEG, hypot, offsetFromHeading, signedDelta, wrapDeg } from "../../geometry/angles";
import { foresee, orbitReach, wardenPost } from "./movement";
import { laneReactionSec } from "../physics/execution";
import type { Side } from "../events";
import { passProbabilities } from "./actions/pass";
import { shotProbabilities, type ShotGeometry } from "./actions/shot";
import { BALL_GATHER_SECONDS, BREAK_READY, EV_PER_POINT, KEEP_BASE, KEEP_LOOK, KEEP_LOOK_CAP, KEEP_SPACE, SPACE_M, LOOK_COMING, LOOK_FAR_STEPS, LOOK_KEEP, LOOK_STEPS, LOOK_STEP_SEC, PPR_ANCHOR, KEEP_LANE_CLEARANCE, LOOKAHEAD_BASE, OPENNESS_FLOOR, OPENNESS_HORIZON, PASS_MAX_M, PASS_SPEED, REACT_BASE, REACT_GAIN, VISION_LOOKAHEAD } from "./constants";
import { laneBlocker, releaseContest } from "./contest";
import { dist, onPitchPlayers, polarOf, vecOf, wardenOf, otherSide, type MatchState, type PlayerLive, type Vec2 } from "./state";

export const pointsAt = (state: MatchState, r: number): number => (r > state.rs.cinderRadiusM ? state.rs.outsidePoints : state.rs.insidePoints);

export const openness = (tUntilOpen: number): number =>
	tUntilOpen <= 0 ? 1 : Math.max(OPENNESS_FLOOR, 1 - (1 - OPENNESS_FLOOR) * (tUntilOpen / OPENNESS_HORIZON));

/** The Keep is a solid 2 m drum at the centre (4.1): a lane through it is no lane. */
export const laneClearsKeep = (from: Vec2, to: Vec2): boolean => {
	const dx = to.x - from.x;
	const dy = to.y - from.y;
	const len2 = dx * dx + dy * dy;
	if (len2 < 1e-9) return true;
	const t = Math.max(0, Math.min(1, -(from.x * dx + from.y * dy) / len2));
	const cx = from.x + t * dx;
	const cy = from.y + t * dy;
	return hypot(cx, cy) >= KEEP_LANE_CLEARANCE;
};

/** The beat between a catch and the receiver's first decision, s. A man who broke for the ball is expecting it. */
export const reactionSec = (p: PlayerLive, ready = false): number => Math.max(BALL_GATHER_SECONDS, Math.max(0.15, REACT_BASE - REACT_GAIN * (p.attrs.decision / 100)) * (ready ? BREAK_READY : 1));

/** How long the Warden facing `side` stays on the man who threw it before he goes with the ball, s. */
export const wardenReadSec = (state: MatchState, side: Side): number => {
	const w = wardenOf(state, otherSide(side));
	return w ? laneReactionSec(w.attrs) : 0;
};

/** What the defence is doing before the ball gets to the shooter: who it is on until `sec`, and how long each defender has to close. */
export interface Before {
	/** The man with the ball until then: the Warden plays him, not the man about to have it. */
	on: { id: string; pos: Vec2 };
	sec: number;
	closing?: (d: PlayerLive) => number;
}

/**
 * Analytic P(score) for `shooter` releasing from `pos` in `delaySec`: the Keep has turned
 * by then and the Warden has slid toward the new line as far as his feet allow, which is
 * what a pass across the cone is for. `before` is the beat in front of that: while the
 * ball is still somewhere else the Warden goes with it, so a side can move him before it
 * beats him.
 */
export const pScoreFrom = (state: MatchState, shooter: PlayerLive, pos: Vec2, delaySec = 0, before: Before | null = null): number => {
	const pol = polarOf(pos);
	const w = wardenOf(state, otherSide(shooter.side));
	const heading = wrapDeg(state.heading + state.omega * delaySec);
	const offset = offsetFromHeading(pol.bearing, heading, state.dir);
	if (Math.abs(offset) > state.rs.limitHalfAngleDeg + 8) return 0;
	let warden: ShotGeometry["warden"] = null;
	if (w) {
		const wp = polarOf(w.pos);
		// From a standing start each time: he has to see it go and turn. Priced at full speed from the throw he was never out of place.
		const slideTo = (from: number, to: number, sec: number): number => {
			const most = orbitReach(w, sec) / Math.max(1.6, wp.r) / DEG;
			return wrapDeg(from + Math.max(-most, Math.min(most, signedDelta(from, to))));
		};
		let bearing = wp.bearing;
		const first = before ? Math.min(before.sec, delaySec) : 0;
		if (before && first > 0) {
			const then = wrapDeg(state.heading + state.omega * first);
			const post = wardenPost(state, otherSide(shooter.side), before.on, then);
			if (post) bearing = slideTo(bearing, bearingFromOffset(then, state.dir, post.offset), first);
		}
		bearing = slideTo(bearing, pol.bearing, delaySec - first);
		warden = { attrs: w.attrs, bearing, r: wp.r, fatigue: w.fatigue, distM: dist(vecOf({ r: wp.r, bearing }), pos), reacquiring: state.t + delaySec < w.reacquireUntilT };
	}
	return shotProbabilities(
		shooter.attrs,
		shooter.fatigue,
		{ distanceM: pol.r, offsetDeg: offset, warden, otherBlocker: laneBlocker(state, shooter, pos, delaySec, before?.closing), shooterBearing: pol.bearing, rotationDegPerSec: state.omega === 0 ? 0 : state.rs.rotationDegPerSec },
		state.rs,
		{ contest: releaseContest(state, shooter, pos, delaySec, before?.closing) },
	).pScore;
};

/** What a shot at make probability `p` from `pos` is worth: the points, less the ball a miss gives up half the time. */
export const shotValue = (state: MatchState, pos: Vec2, p: number): number => p * pointsAt(state, polarOf(pos).r) * EV_PER_POINT - (1 - p) * 0.5 * PPR_ANCHOR;

/**
 * What the ball is worth in `p`'s hands at `pos`, `inSec` from now: the possession it
 * keeps alive, or the best shot he will have in the seconds he may hold it, whichever is
 * more. The shot he would take is priced by the same function as the shot the carrier has
 * in front of him, so keeping the ball can only win by leading somewhere better.
 */
export const ballValue = (state: MatchState, p: PlayerLive, pos: Vec2, inSec: number, holdSec = LOOK_STEPS * LOOK_STEP_SEC, lookShare = 1, before: Before | null = null): number => {
	let own = 0;
	let coming = 0;
	let keep = lookShare;
	for (let step = 0; step <= LOOK_FAR_STEPS; step++) {
		const wait = step * LOOK_STEP_SEC;
		const pMake = pScoreFrom(state, p, pos, inSec + wait, before);
		const look = pMake > 0 ? shotValue(state, pos, pMake) : 0;
		// Inside the seconds he may hold it the shot is his; past them it is a Window on its way that somebody must be found for.
		if (wait <= holdSec + 1e-9) own = Math.max(own, keep * look);
		else coming = Math.max(coming, LOOK_COMING * look);
		keep *= LOOK_KEEP;
	}
	let space = SPACE_M;
	for (const d of onPitchPlayers(state, otherSide(p.side))) if (!d.isWarden) space = Math.min(space, dist(d.pos, pos));
	return Math.max(own, KEEP_BASE + KEEP_LOOK * Math.min(KEEP_LOOK_CAP, Math.max(own, coming)) + KEEP_SPACE * space);
};

/** Whether he is on a break for the ball (runs.ts). */
export const breaking = (state: MatchState, p: PlayerLive): boolean => state.teams[p.side].runs.some((r) => r.kind === "break" && r.id === p.id);

/**
 * The value of passing to `m` at `to`: what he is worth standing there, or
 * the discounted value of his best next pass when a teammate is better
 * placed. A playmaker's vision lengthens the second beat; mean-zero at the
 * vision centre. RNG-free.
 */
export const receiverValue = (state: MatchState, passer: PlayerLive, m: PlayerLive, to: Vec2): number => {
	const arrive = dist(passer.pos, to) / PASS_SPEED + reactionSec(m, breaking(state, m));
	const read = wardenReadSec(state, passer.side);
	const now = ballValue(state, m, to, arrive, undefined, 1, { on: passer, sec: read });
	const discount = LOOKAHEAD_BASE * (1 + VISION_LOOKAHEAD * z50(passer.attrs.vision, centerOf("vision")));
	if (discount <= 0) return now;
	const opp = onPitchPlayers(state, otherSide(m.side));
	let best = 0;
	for (const k of onPitchPlayers(state, m.side)) {
		if (k.id === m.id || k.id === passer.id || k.mode === "gate" || k.mode === "procedure") continue;
		const flight = dist(to, k.pos) / PASS_SPEED;
		const kTo = foresee(state, k, arrive + flight);
		if (dist(to, kTo) > PASS_MAX_M || !laneClearsKeep(to, kTo)) continue;
		const probs = passProbabilities(m, k, to, kTo, opp, { wall: false, outputMult: 1, mistakeGain: 1, gravityMps2: state.rs.gravityMps2 });
		const pInt = 1 - probs.interceptors.reduce((acc, i) => acc * (1 - i.p), 1);
		const v = probs.pComplete * (1 - pInt) * ballValue(state, k, kTo, arrive + flight + reactionSec(k), undefined, 1, { on: { id: m.id, pos: to }, sec: arrive + read });
		if (v > best) best = v;
	}
	// What the next man adds over keeping it here, less the uncertainty of the beat between. Discounting his whole value
	// instead left it under the floor every receiver has, and the second beat never counted.
	return now + discount * Math.max(0, best - now);
};
