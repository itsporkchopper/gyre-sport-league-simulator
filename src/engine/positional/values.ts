/**
 * Location value for the decision layer, TDD section 8.5.
 *
 * The value of standing somewhere is points if scored times the chance of
 * scoring from there times how soon the Window arrives. The shot model prices
 * the middle term analytically against the opposing Warden's actual position,
 * so a shelf just outside the Cinder line at the centre of the cone comes out
 * as the sweet spot without being told.
 */

import { offsetFromHeading } from "../../geometry/angles";
import { timeUntilOpen } from "../../geometry/window";
import { shotProbabilities } from "./actions/shot";
import { EV_PER_POINT, OPENNESS_FLOOR, OPENNESS_HORIZON } from "./constants";
import { dist, polarOf, wardenOf, otherSide, type MatchState, type PlayerLive, type Vec2 } from "./state";

export const pointsAt = (state: MatchState, r: number): number => (r > state.rs.cinderRadiusM ? state.rs.outsidePoints : state.rs.insidePoints);

export const openness = (tUntilOpen: number): number =>
	tUntilOpen <= 0 ? 1 : Math.max(OPENNESS_FLOOR, 1 - (1 - OPENNESS_FLOOR) * (tUntilOpen / OPENNESS_HORIZON));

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
			warden: w ? { attrs: w.attrs, bearing: polarOf(w.pos).bearing, r: polarOf(w.pos).r, fatigue: w.fatigue, distM: dist(w.pos, pos) } : null,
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
	// Price the location as if the Window were centred on it (the reason to go there), discounted by the wait.
	const w = wardenOf(state, otherSide(shooter.side));
	const probs = shotProbabilities(
		shooter.attrs,
		shooter.fatigue,
		{
			distanceM: pol.r,
			offsetDeg: 0,
			warden: w ? { attrs: w.attrs, bearing: pol.bearing, r: polarOf(w.pos).r, fatigue: w.fatigue, distM: Math.max(0.6, Math.abs(polarOf(w.pos).r - pol.r)) } : null,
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
	return EV_PER_POINT * pts * p * openness(tOpen);
};
