/**
 * The shot price: what a shooter believes a throw will do (TDD section 8).
 *
 * Until engine 0.3 this file also resolved shots, with the same gates it
 * priced them by. Shots are now resolved by the flight resolver: a release
 * with execution error against the rotating aperture, and hands racing the
 * ball to its crossing point. This adapter prices that model with the closed
 * forms in `physics/estimate.ts`: the yaw spread against the projected slot
 * of 8.1 with the uncompensated lead as a bias (8.3), pitch and speed
 * through the ballistic partials against the sill and head (8.4), and for
 * the Warden and the nearest other defender the reach race and the palm
 * probability. The shape `select.ts` and `values.ts` read is unchanged.
 */

import { centerOf } from "../../../attributes/centers";
import { z50 } from "../../../attributes/scale";
import { DEG, hypot, signedDelta } from "../../../geometry/angles";
import { KEEP_RADIUS_M, WINDOW_HEIGHT_M, WINDOW_SILL_M } from "../../../geometry/constants";
import { ballSpeedForDistance } from "../../../geometry/lead";
import { fatigueEffects } from "../../../tactics/fatigue";
import type { ResolvedRuleset } from "../../ruleset";
import { pHandRace, pLateral, pVertical } from "../../physics/estimate";
import { blockReactionSec, handPlacementSd, shotError } from "../../physics/execution";
import { flatThrow, solveLaunch } from "../../physics/launch";
import { reachOf } from "../../physics/reach";
import { HAND_HEIGHT } from "../ballMotion";
import { ENGAGED_REACT, FINGER_R, HAND_SETTLE_SEC, HAND_SPEED, HAND_UP_M, LEAD_COMP, LEAD_COMP_SWING, PALM_R, REACH_BASE, REACH_GAIN, REACQUIRE_HAND, TIP_DEFLECT_RAD, WARDEN_SET_RANGE } from "../constants";
import type { PlayerLive } from "../state";

export { AIM_SIGMA_RAD, AIM_SIGMA_SWING } from "../constants";

export interface ShotGeometry {
	distanceM: number;
	/** Signed offset of the shooter from the heading at release, positive = leading. */
	offsetDeg: number;
	/** Warden of the defending side, if in the Ring. `distM` is the distance to the shooter. */
	warden: { attrs: PlayerLive["attrs"]; bearing: number; r: number; fatigue: number; distM: number; reacquiring?: boolean } | null;
	/** Nearest other defender to the shot line near the shooter, if within range. */
	otherBlocker: { attrs: PlayerLive["attrs"]; perpM: number } | null;
	shooterBearing: number;
	rotationDegPerSec: number;
}

export interface ShotProbabilities {
	pBlockWarden: number;
	pBlockOther: number;
	/** The Warden's fingertip: the flight goes on, deflected, and mostly misses (B.1). */
	pTipWarden: number;
	pLateral: number;
	pRim: number;
	pVertical: number;
	pScore: number;
	arrivalOffsetDeg: number;
	sigmaM: number;
	wardenInReach: boolean;
}

/** The Warden's arm over the Collar, m: REACH_BASE + REACH_GAIN * reach/100 (5.4). */
export const reachM = (attrs: PlayerLive["attrs"]): number => REACH_BASE + REACH_GAIN * (attrs.reach / 100);

/** The palm and fingertip probabilities of a hand `perpM` off a shot line that the ball passes `alongM` from the shooter. */
const handChance = (hand: { attrs: PlayerLive["attrs"]; reachRadiusM: number }, perpM: number, alongM: number, speed: number, reactSec: number, set = false, reacquiring = false): { pPalm: number; pTip: number; inReach: boolean } => {
	// Out of reach, or behind the shooter: a hand there is not between him and the Window.
	if (perpM > hand.reachRadiusM || alongM <= -hand.reachRadiusM) return { pPalm: 0, pTip: 0, inReach: false };
	const ballSec = Math.max(0, alongM) / speed;
	// A set hand is already out at the crossing point; only a hand still travelling is rushed by a quick shot.
	const spare = set ? Math.max(HAND_SETTLE_SEC, ballSec - reactSec) : ballSec - reactSec - Math.max(0, hand.reachRadiusM - HAND_UP_M) / HAND_SPEED;
	const race = pHandRace(spare, handPlacementSd(hand.attrs, spare) * (reacquiring ? 1 + REACQUIRE_HAND : 1), PALM_R, FINGER_R);
	return { pPalm: race.pPalm, pTip: race.pTip, inReach: true };
};

export const shotProbabilities = (
	shooter: PlayerLive["attrs"],
	shooterFatigue: number,
	g: ShotGeometry,
	rs: ResolvedRuleset,
	extra: { nightForm?: number; clutchAdj?: number; contest?: number } = {},
): ShotProbabilities => {
	const d = Math.max(1.6, g.distanceM);
	const speed = ballSpeedForDistance(d);
	const flight = Math.max(0.15, (d - KEEP_RADIUS_M) / speed);
	// The heading advances toward the leading edge during flight; the shooter compensates part of the lead (8.3).
	const arrival = g.offsetDeg - g.rotationDegPerSec * flight;
	const compensation = LEAD_COMP + LEAD_COMP_SWING * z50(shooter.windowTiming, centerOf("windowTiming"));
	const leadErrorRad = Math.abs(g.rotationDegPerSec * flight * (1 - compensation)) * DEG;
	const err = shotError(shooter, shooterFatigue, d, { nightForm: extra.nightForm ?? 0, clutchAdj: extra.clutchAdj ?? 0, contest: extra.contest ?? 0 });
	const lateral = pLateral(err.yawSd, d, arrival, rs.cone, rs.ballDiameterM, leadErrorRad * d);
	const from = { x: 0, y: d };
	const aim = { x: 0, y: KEEP_RADIUS_M - rs.throatDepthM / 2 };
	const launch = solveLaunch(from, HAND_HEIGHT, aim, WINDOW_SILL_M + WINDOW_HEIGHT_M / 2, speed, rs.gravityMps2) ?? flatThrow(from, aim, speed);
	const vertical = pVertical(err, d - KEEP_RADIUS_M + rs.throatDepthM / 2, launch, rs.ballDiameterM, rs.gravityMps2);

	let pBlockWarden = 0;
	let pTipWarden = 0;
	let pTippedIn = 0;
	let wardenInReach = false;
	if (g.warden) {
		const w = g.warden;
		// The shot line runs from the shooter to the axis; the Warden stands `gap` degrees off it at radius r.
		const gap = Math.min(Math.PI / 2, Math.abs(signedDelta(w.bearing, g.shooterBearing)) * DEG);
		const r = Math.max(1.6, w.r);
		const perpM = r * Math.sin(gap);
		const alongM = d - r * Math.cos(gap);
		const base = blockReactionSec(w.attrs, shooter, !!w.reacquiring);
		const set = w.distM <= WARDEN_SET_RANGE;
		const react = set ? 0 : base;
		const hand = handChance({ attrs: w.attrs, reachRadiusM: reachM(w.attrs) * fatigueEffects(w.fatigue).reachMult }, perpM, alongM, speed, react, set, !!w.reacquiring);
		wardenInReach = hand.inReach;
		pBlockWarden = hand.pPalm;
		if (hand.inReach) {
			// A fingertip relaunches the ball from where it entered the reach with TIP_DEFLECT_RAD of new yaw and pitch
			// error, so what is left of the shot is the same two gates over the run from there to the Throat.
			pTipWarden = hand.pTip;
			const reachRadius = reachM(w.attrs) * fatigueEffects(w.fatigue).reachMult;
			const run = Math.max(0.1, Math.min(d, r * Math.cos(gap) + Math.sqrt(Math.max(0, reachRadius * reachRadius - perpM * perpM))) - KEEP_RADIUS_M);
			const share = run / d;
			const tipped = { yawSd: hypot(err.yawSd, TIP_DEFLECT_RAD * share), pitchSd: hypot(err.pitchSd, TIP_DEFLECT_RAD * share), speedSdFrac: err.speedSdFrac };
			pTippedIn = pLateral(tipped.yawSd, d, arrival, rs.cone, rs.ballDiameterM, leadErrorRad * d).pIn * pVertical(tipped, d - KEEP_RADIUS_M + rs.throatDepthM / 2, launch, rs.ballDiameterM, rs.gravityMps2);
		}
	}
	let pBlockOther = 0;
	if (g.otherBlocker) {
		const o = g.otherBlocker;
		const hand = handChance({ attrs: o.attrs, reachRadiusM: reachOf(o.attrs).radiusM }, o.perpM, 1.0, speed, ENGAGED_REACT);
		pBlockOther = hand.pPalm;
	}
	const pScore = (1 - pBlockOther) * ((1 - pBlockWarden - pTipWarden) * lateral.pIn * vertical + pTipWarden * pTippedIn);
	return { pBlockWarden, pBlockOther, pTipWarden, pLateral: lateral.pIn, pRim: lateral.pRim, pVertical: vertical, pScore, arrivalOffsetDeg: arrival, sigmaM: err.yawSd * d, wardenInReach };
};
