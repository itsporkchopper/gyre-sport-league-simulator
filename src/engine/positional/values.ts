/**
 * Location value for the decision layer, TDD section 8.5.
 *
 * The value of standing somewhere is points if scored times the chance of
 * scoring from there times how soon the Window arrives. The shot model prices
 * the middle term analytically against the opposing Warden's actual position,
 * so a shelf just outside the Cinder line at the centre of the cone comes out
 * as the sweet spot without being told.
 */

import { centerOf } from "../../attributes/centers";
import { z50 } from "../../attributes/scale";
import { offsetFromHeading, hypot } from "../../geometry/angles";
import { ballSpeedForDistance, flightTimeSec } from "../../geometry/lead";
import { timeUntilClose, timeUntilOpen } from "../../geometry/window";
import { passProbabilities } from "./actions/pass";
import { shotProbabilities } from "./actions/shot";
import { EV_PER_POINT, KEEP_LANE_CLEARANCE, LOOKAHEAD_BASE, OPENNESS_FLOOR, OPENNESS_HORIZON, PASS_MAX_M, PASS_SPEED, REACT_BASE, VISION_LOOKAHEAD } from "./constants";
import { dist, onPitchPlayers, polarOf, wardenOf, otherSide, type MatchState, type PlayerLive, type Vec2 } from "./state";

export const pointsAt = (state: MatchState, r: number): number => (r > state.rs.cinderRadiusM ? state.rs.outsidePoints : state.rs.insidePoints);

export const openness = (tUntilOpen: number): number =>
	tUntilOpen <= 0 ? 1 : Math.max(OPENNESS_FLOOR, 1 - (1 - OPENNESS_FLOOR) * (tUntilOpen / OPENNESS_HORIZON));

/** A location that closes before the ball can be caught and thrown is worth its floor: the cone is leaving. */
export const closingFactor = (tUntilClose: number, arrivalSec: number): number =>
	tUntilClose <= 0 || tUntilClose >= arrivalSec ? 1 : OPENNESS_FLOOR + (1 - OPENNESS_FLOOR) * (tUntilClose / arrivalSec);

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

const predicted = (p: PlayerLive, sec: number): Vec2 => ({ x: p.pos.x + p.vel.x * sec, y: p.pos.y + p.vel.y * sec });

/** Analytic P(score) for `shooter` releasing from `pos` now, against the current defence. */
export const pScoreFrom = (state: MatchState, shooter: PlayerLive, pos: Vec2): number => {
	const pol = polarOf(pos);
	const w = wardenOf(state, otherSide(shooter.side));
	const offset = offsetFromHeading(pol.bearing, state.heading, state.dir);
	if (Math.abs(offset) > state.rs.limitHalfAngleDeg + 8) return 0;
	const probs = shotProbabilities(
		shooter.attrs,
		shooter.fatigue,
		{
			distanceM: pol.r,
			offsetDeg: offset,
			warden: w ? { attrs: w.attrs, bearing: polarOf(w.pos).bearing, r: polarOf(w.pos).r, fatigue: w.fatigue, distM: dist(w.pos, pos), reacquiring: state.t < w.reacquireUntilT } : null,
			otherBlocker: null,
			shooterBearing: pol.bearing,
			rotationDegPerSec: state.omega === 0 ? 0 : state.rs.rotationDegPerSec,
		},
		state.rs,
	);
	return probs.pScore;
};

/** Expected points of holding the ball at `pos` when the Window arrives. */
export const locationValue = (state: MatchState, shooter: PlayerLive, pos: Vec2): number => {
	const pol = polarOf(pos);
	const pts = pointsAt(state, pol.r);
	const tOpen = timeUntilOpen(pol.bearing, state.heading, state.dir, state.rs.practicalHalfAngleDeg, state.rs.rotationDegPerSec);
	const tClose = timeUntilClose(pol.bearing, state.heading, state.dir, state.rs.practicalHalfAngleDeg, state.rs.rotationDegPerSec);
	// A ball must be caught and thrown before the trailing edge leaves the spot (8.2: the upstream man "is about to close").
	const arrival = flightTimeSec(Math.max(1.6, pol.r), ballSpeedForDistance(Math.max(1.6, pol.r))) + REACT_BASE;
	// Price the location as if the Window were centred on it (the reason to go there), discounted by the wait.
	const w = wardenOf(state, otherSide(shooter.side));
	const probs = shotProbabilities(
		shooter.attrs,
		shooter.fatigue,
		{
			distanceM: pol.r,
			offsetDeg: 0,
			warden: w ? { attrs: w.attrs, bearing: pol.bearing, r: polarOf(w.pos).r, fatigue: w.fatigue, distM: Math.max(0.6, Math.abs(polarOf(w.pos).r - pol.r)), reacquiring: state.t < w.reacquireUntilT } : null,
			otherBlocker: null,
			shooterBearing: pol.bearing,
			rotationDegPerSec: state.rs.rotationDegPerSec,
		},
		state.rs,
	);
	// The Warden will not always be exactly on the axis; blend the covered and uncovered cases.
	const pCovered = probs.pScore;
	const pOpen = probs.pLateral * probs.pVertical;
	const p = 0.6 * pCovered + 0.4 * pOpen;
	return EV_PER_POINT * pts * p * openness(tOpen) * closingFactor(tClose, arrival);
};

/**
 * The value of passing to `m` at `to`: what he is worth standing there, or
 * the discounted value of his best next pass when a teammate is better
 * placed. A playmaker's vision lengthens the second beat; mean-zero at the
 * vision centre. RNG-free.
 */
export const receiverValue = (state: MatchState, passer: PlayerLive, m: PlayerLive, to: Vec2): number => {
	const now = locationValue(state, m, to);
	const discount = LOOKAHEAD_BASE * (1 + VISION_LOOKAHEAD * z50(passer.attrs.vision, centerOf("vision")));
	if (discount <= 0) return now;
	const opp = onPitchPlayers(state, otherSide(m.side));
	let best = 0;
	for (const k of onPitchPlayers(state, m.side)) {
		if (k.id === m.id || k.id === passer.id || k.mode === "gate" || k.mode === "procedure") continue;
		const flight = dist(to, k.pos) / PASS_SPEED;
		const kTo = predicted(k, flight);
		if (dist(to, kTo) > PASS_MAX_M || !laneClearsKeep(to, kTo)) continue;
		const probs = passProbabilities(m, k, to, kTo, opp, { wall: false, outputMult: 1, mistakeGain: 1, gravityMps2: state.rs.gravityMps2 });
		const pInt = 1 - probs.interceptors.reduce((acc, i) => acc * (1 - i.p), 1);
		const v = probs.pComplete * (1 - pInt) * locationValue(state, k, kTo);
		if (v > best) best = v;
	}
	// The second pass pays its own cost when the receiver decides; the discount is the uncertainty of the beat between.
	return Math.max(now, discount * best);
};
