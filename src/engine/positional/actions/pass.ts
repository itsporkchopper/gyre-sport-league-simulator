/**
 * The pass price: what a passer believes a throw will do (3.7, 10.3).
 *
 * Until engine 0.3 this file also resolved passes, with the same logits it
 * priced them by, so the AI was perfectly calibrated to a model that was not
 * the physics. Passes are now resolved by the flight resolver: a release with
 * execution error, a receiver who must reach the ball, defenders who must get
 * a hand in the lane in time. This adapter prices that model with the
 * closed forms in `physics/estimate.ts`: lateral and vertical arrival spreads
 * against the receiver's reach, the catch quality, and per lane defender a
 * reach race and a take quality. The shape `select.ts` reads is unchanged.
 */

import { BALL_COR, WINDOW_SILL_M } from "../../../geometry/constants";
import { pHandRace, pReachInTime, pWithin } from "../../physics/estimate";
import { blindness, catchTraffic } from "../../physics/catch";
import { catchQuality, interceptQuality, laneHandSd, laneReactionSec, passError } from "../../physics/execution";
import { solveWallAim } from "../../physics/launch";
import { reachOf } from "../../physics/reach";
import { HAND_HEIGHT } from "../ballMotion";
import { BALL_GRAVITY, FINGER_R, HAND_SPEED, HAND_UP_M, PALM_R, PASS_SPEED, WALL_BOUNCE_P, WALL_TANGENT } from "../constants";
import { vmaxOf } from "../movement";
import type { PlayerLive, Vec2 } from "../state";
import { hypot } from "../../../geometry/angles";

export interface LaneDefender {
	player: PlayerLive;
	along: number;
	perp: number;
}

/** Defenders whose reach the lane between `from` and `to` passes near, ordered along the lane. */
export const laneDefenders = (from: Vec2, to: Vec2, defenders: readonly PlayerLive[], marginM = 0.5): LaneDefender[] => {
	const dx = to.x - from.x;
	const dy = to.y - from.y;
	const len = hypot(dx, dy);
	if (len < 1e-6) return [];
	const ux = dx / len;
	const uy = dy / len;
	const out: LaneDefender[] = [];
	for (const d of defenders) {
		const px = d.pos.x - from.x;
		const py = d.pos.y - from.y;
		const along = px * ux + py * uy;
		if (along < 0.5 || along > len - 0.3) continue;
		const perp = Math.abs(px * uy - py * ux);
		if (perp <= reachOf(d.attrs).radiusM + marginM) out.push({ player: d, along, perp });
	}
	return out.sort((a, b) => a.along - b.along);
};

export interface PassProbabilities {
	pComplete: number;
	interceptors: { player: PlayerLive; p: number }[];
	flightSec: number;
}

const erfc = (x: number): number => {
	const s = x < 0 ? -1 : 1;
	const a = Math.abs(x);
	const t = 1 / (1 + 0.3275911 * a);
	const y = ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-a * a);
	return s < 0 ? 2 - y : y;
};

/** P(low <= N(mean, sd) <= high). */
const pBetween = (low: number, high: number, mean: number, sd: number): number =>
	Math.max(0, 0.5 * (erfc((low - mean) / (sd * Math.SQRT2)) - erfc((high - mean) / (sd * Math.SQRT2))));

export const passProbabilities = (
	passer: PlayerLive,
	receiver: PlayerLive,
	from: Vec2,
	to: Vec2,
	defenders: readonly PlayerLive[],
	opts: { wall: boolean; legs?: [number, number]; wallPoint?: Vec2; outputMult: number; mistakeGain: number; gravityMps2?: number },
): PassProbabilities => {
	const d = opts.wall && opts.legs ? opts.legs[0] + opts.legs[1] : hypot(to.x - from.x, to.y - from.y);
	const receiverSpeed = hypot(receiver.vel.x, receiver.vel.y);
	const err = passError(passer.attrs, passer.fatigue, d, receiverSpeed, opts.wall);
	// The estimator has no `rs`, so the league's gravity rides in with the rest of the
	// posture. Absent is Earth, which keeps every existing caller where it was.
	const gravity = opts.gravityMps2 ?? BALL_GRAVITY;
	const reach = reachOf(receiver.attrs);
	// Lateral: the yaw spread over the whole flight against the receiver's reach.
	const pLat = pWithin(reach.radiusM, Math.max(0.02, err.yawSd * d));
	// Vertical: a flat pass arrives about hand height; a wall pass arrives where the bounce puts it.
	const wallAim = opts.wall && opts.wallPoint ? solveWallAim(from, HAND_HEIGHT, opts.wallPoint, to, HAND_HEIGHT, PASS_SPEED, BALL_COR, WALL_TANGENT, gravity) : null;
	const arriveZ = opts.wall ? (wallAim ? wallAim.arriveZ : 0) : HAND_HEIGHT;
	const flightSec = wallAim ? wallAim.legSec[0] + wallAim.legSec[1] : opts.wall && opts.legs ? opts.legs[0] / PASS_SPEED + opts.legs[1] / (PASS_SPEED * BALL_COR) : d / PASS_SPEED;
	const sigmaZ = Math.max(0.05, hypot(d * err.pitchSd, ((gravity * d * d) / (PASS_SPEED * PASS_SPEED)) * err.speedSdFrac));
	// A wall pass that meets the floor short of the receiver is not dead: it bounces on (`PASS_BOUNCES`) and is often still caught.
	const pZ = Math.max(opts.wall ? WALL_BOUNCE_P : 0, pBetween(0.3, reach.heightM, arriveZ, sigmaZ));
	// The catch itself, in the posture the passer expects: the ball at the hands (no
	// extension), from the lane's direction against the receiver's run (blind), in the
	// traffic that stands at the target now.
	const lane = hypot(to.x - from.x, to.y - from.y);
	const front = receiverSpeed > 1 ? { x: receiver.vel.x / receiverSpeed, y: receiver.vel.y / receiverSpeed } : null;
	const blind = front && lane > 1e-6 ? blindness(front, { x: (to.x - from.x) / lane, y: (to.y - from.y) / lane }) : 0;
	const quality = catchQuality(receiver.attrs, receiver.fatigue, {
		relSpeed: opts.wall ? PASS_SPEED * BALL_COR : PASS_SPEED,
		height: Math.max(WINDOW_SILL_M, arriveZ),
		speed: receiverSpeed,
		traffic: catchTraffic(to, defenders.map((d) => ({ pos: d.pos, shadowing: d.attrs.shadowing }))),
		blind,
		extension: 0,
	}).hold;
	const pComplete = pLat * pZ * quality * (1 - 0.15 * Math.max(0, opts.mistakeGain - 1));
	// Lane defenders: a hand in the lane in time, then a take.
	const lanes = opts.wall && opts.wallPoint
		? [...laneDefenders(from, opts.wallPoint, defenders), ...laneDefenders(opts.wallPoint, to, defenders).map((l) => ({ ...l, along: l.along + (opts.legs ? opts.legs[0] : 0) }))]
		: laneDefenders(from, to, defenders);
	const interceptors = lanes.map((ld) => {
		const ballSec = ld.along / PASS_SPEED;
		const dr = reachOf(ld.player.attrs);
		const react = laneReactionSec(ld.player.attrs) + Math.max(0, dr.radiusM - HAND_UP_M) / HAND_SPEED;
		const pReach = pReachInTime(ld.perp, vmaxOf(ld.player), react, ballSec, dr.radiusM);
		// A hand that gets there still has to land on the ball's line: a palm takes or knocks, a fingertip knocks.
		const spare = ballSec - react - Math.max(0, ld.perp - dr.radiusM) / Math.max(1e-6, vmaxOf(ld.player));
		const hand = pHandRace(spare, laneHandSd(ld.player.attrs, spare), PALM_R, FINGER_R);
		const q = interceptQuality(ld.player.attrs, ld.player.fatigue);
		void pReach;
		return { player: ld.player, p: hand.pPalm + hand.pTip * q.pKnock };
	});
	return { pComplete, interceptors, flightSec };
};
