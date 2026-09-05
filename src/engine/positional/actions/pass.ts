/**
 * The pass model: direct passes and wall passes off the coping (3.7, 10.3).
 *
 * Completion is a logistic in passer accuracy, catcher hands, distance and
 * whether the receiver is on the move; interception is checked per defender
 * in a corridor along the lane, nearest first, so a lane through traffic is
 * priced by every body in it. Wall passes reflect off the 18 m circle with
 * the ball's coefficient of restitution and pay an extra landing error.
 */

import { sigmoid } from "../../../attributes/scale";
import { BALL_COR } from "../../../geometry/constants";
import type { Rng } from "../../../rng/Rng";
import {
	INT_ANTICIPATION,
	INT_BASE,
	INT_PERP,
	INT_SKILL,
	INT_VISION,
	LANE_HALF_WIDTH,
	MARKED_RANGE,
	PASS_MARKED,
	SHADOW_SKILL,
	PASS_ACC,
	PASS_BASE,
	PASS_CATCH,
	PASS_DISTANCE,
	PASS_DISTANCE_FREE,
	PASS_LONG_M,
	PASS_MOVING,
	PASS_OVER_COPING_P,
	PASS_SPEED,
	PASS_WALL_PENALTY,
} from "../constants";
import type { PlayerLive, Vec2 } from "../state";

export interface LaneDefender {
	player: PlayerLive;
	along: number;
	perp: number;
}

/** Defenders inside the corridor between `from` and `to`, ordered along the lane. */
export const laneDefenders = (from: Vec2, to: Vec2, defenders: readonly PlayerLive[]): LaneDefender[] => {
	const dx = to.x - from.x;
	const dy = to.y - from.y;
	const len = Math.hypot(dx, dy);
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
		if (perp <= LANE_HALF_WIDTH) out.push({ player: d, along, perp });
	}
	return out.sort((a, b) => a.along - b.along);
};

export interface PassProbabilities {
	pComplete: number;
	interceptors: { player: PlayerLive; p: number }[];
	flightSec: number;
}

export const passProbabilities = (
	passer: PlayerLive,
	receiver: PlayerLive,
	from: Vec2,
	to: Vec2,
	defenders: readonly PlayerLive[],
	opts: { wall: boolean; legs?: [number, number]; outputMult: number; mistakeGain: number },
): PassProbabilities => {
	const d = opts.wall && opts.legs ? opts.legs[0] + opts.legs[1] : Math.hypot(to.x - from.x, to.y - from.y);
	const moving = Math.hypot(receiver.vel.x, receiver.vel.y) > 1.5 ? 1 : 0;
	let logit =
		PASS_BASE +
		PASS_ACC * (passer.attrs.passAccuracy - 50) * opts.outputMult +
		PASS_CATCH * (receiver.attrs.catching - 50) -
		PASS_DISTANCE * Math.max(0, d - PASS_DISTANCE_FREE) -
		PASS_MOVING * moving;
	if (opts.wall) logit -= PASS_WALL_PENALTY + 0.05 * (50 - passer.attrs.wallPass);
	// A marked receiver is a harder catch; the marker's shadowing sets how hard (denial).
	let marker: PlayerLive | null = null;
	let md = MARKED_RANGE;
	for (const d of defenders) {
		const x = Math.hypot(d.pos.x - to.x, d.pos.y - to.y);
		if (x <= md) {
			md = x;
			marker = d;
		}
	}
	if (marker) logit -= PASS_MARKED * (1 - md / MARKED_RANGE) * (1 + SHADOW_SKILL * (marker.attrs.shadowing - 50));
	logit -= 0.5 * (opts.mistakeGain - 1);
	const pComplete = sigmoid(logit);
	// A passer with vision throws away from the defender in the lane: interception odds fall with vision.
	const interceptors = laneDefenders(from, to, defenders).map((ld) => ({
		player: ld.player,
		p: sigmoid(
			INT_BASE +
				INT_SKILL * (ld.player.attrs.interception - passer.attrs.passAccuracy) -
				INT_VISION * (passer.attrs.vision - 50) -
				INT_PERP * ld.perp +
				INT_ANTICIPATION * (ld.player.attrs.laneReading / 100),
		),
	}));
	const flightSec = opts.wall && opts.legs ? opts.legs[0] / PASS_SPEED + opts.legs[1] / (PASS_SPEED * BALL_COR) : d / PASS_SPEED;
	return { pComplete, interceptors, flightSec };
};

export type PassSample = { kind: "catch" } | { kind: "intercept"; by: string } | { kind: "drop" } | { kind: "copingOut" };

export const samplePass = (rng: Rng, p: PassProbabilities, distanceM: number): PassSample => {
	for (const i of p.interceptors) if (rng.chance(i.p)) return { kind: "intercept", by: i.player.id };
	if (rng.chance(p.pComplete)) return { kind: "catch" };
	if (distanceM >= PASS_LONG_M && rng.chance(PASS_OVER_COPING_P)) return { kind: "copingOut" };
	return { kind: "drop" };
};
