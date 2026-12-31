/**
 * The execution model: where a human is allowed to be random.
 *
 * The old resolvers folded skill into outcome logits ("p(block)", "p(catch)")
 * that had no physical referent. Here skill sets the spread of a release
 * (yaw, pitch, speed), the delay before a hand starts to move, how well a
 * hand lands on a crossing point, and the quality of a hand on a ball. The
 * loop draws from these; the physics does the rest. Every lever is the
 * identity at the measured centre of its attribute (invariant 8), and the
 * fatigue multipliers of `tactics/fatigue.ts` widen every spread.
 */

import { centerOf } from "../../attributes/centers";
import type { GyreAttributes } from "../../attributes/derive";
import { sigmoid, z50 } from "../../attributes/scale";
import { fatigueEffects } from "../../tactics/fatigue";
import type { CatchGrade, CatchPrice } from "./catch";
import {
	AIM_SD_DISTANCE_GROWTH,
	AIM_SIGMA_RAD,
	AIM_SIGMA_SWING,
	CATCH_BAND,
	CATCH_BASE,
	CATCH_BLIND,
	CATCH_CLEAN_MARGIN,
	CATCH_EASY_SPEED,
	CATCH_HEIGHT,
	CATCH_IDEAL_HEIGHT,
	CATCH_LOOSE,
	CATCH_MARKED,
	CATCH_MOVING,
	CATCH_SKILL,
	CATCH_SPEED,
	CATCH_STRETCH,
	CATCH_STRIDE_SPEED,
	CATCH_TWO_HAND,
	CONTEST_SPREAD,
	HAND_LATE_SD,
	HAND_SD,
	HAND_SD_SWING,
	HAND_SETTLE_SEC,
	INTERCEPT_BASE,
	INTERCEPT_KNOCK,
	INTERCEPT_SKILL,
	LANE_HAND_SD,
	PASS_DISTANCE_FREE,
	PASS_DISTANCE_GROWTH,
	PASS_LEAD_ERR,
	PASS_PITCH_SD,
	PASS_SPEED_SD,
	PASS_YAW_SD,
	PASS_YAW_SWING,
	RANGE_BASE,
	RANGE_GAIN,
	REACT_BLOCK,
	REACT_BLOCK_SWING,
	REACT_LANE,
	REACT_LANE_SWING,
	SHOT_PITCH_SD,
	SHOT_PITCH_SWING,
	SHOT_RANGE_GROWTH,
	SHOT_SPEED_SD,
	SHOT_SPEED_SWING,
	STILL_YAW_SD,
	STILL_YAW_SWING,
	TOUCH_SWING,
	WALL_SKILL_SWING,
	WALL_YAW_MULT,
	WINDUP_SEC,
	WINDUP_SWING,
} from "../positional/constants";

export interface LaunchError {
	/** Radians, sd of the yaw error. */
	yawSd: number;
	/** Radians, sd of the elevation error. */
	pitchSd: number;
	/** Fraction of the release speed, sd of the speed error. */
	speedSdFrac: number;
}

type Attrs = Pick<GyreAttributes, "shotAccuracy" | "shotRange" | "jabShot" | "lobShot" | "stillShot" | "passAccuracy" | "wallPass" | "catching" | "interception" | "blockTiming" | "laneReading" | "quickRelease">;

/** Comfortable shooting range, m (8.4 through shotRange). */
export const comfortableRange = (attrs: Pick<GyreAttributes, "shotRange">): number => RANGE_BASE + RANGE_GAIN * (attrs.shotRange / 100);

/** The release spread of a shot from `distanceM`; night form and clutch composure tighten it as they did the old aim sd. */
export const shotError = (attrs: Attrs, fatigue: number, distanceM: number, ctx: { nightForm: number; clutchAdj: number; contest?: number }): LaunchError => {
	const fx = fatigueEffects(fatigue);
	const beyond = Math.max(0, distanceM - comfortableRange(attrs));
	const form = Math.max(0.5, 1 - ctx.nightForm - ctx.clutchAdj) * (1 + CONTEST_SPREAD * (ctx.contest ?? 0));
	const vertical = distanceM <= 6 ? attrs.jabShot : attrs.lobShot;
	const verticalCentre = distanceM <= 6 ? centerOf("jabShot") : centerOf("lobShot");
	return {
		yawSd: Math.max(0.003, (AIM_SIGMA_RAD - AIM_SIGMA_SWING * z50(attrs.shotAccuracy, centerOf("shotAccuracy"))) * (1 + AIM_SD_DISTANCE_GROWTH * beyond) / fx.outputMult * form),
		pitchSd: Math.max(0.002, (SHOT_PITCH_SD - SHOT_PITCH_SWING * z50(vertical, verticalCentre)) * (1 + SHOT_RANGE_GROWTH * beyond) / fx.outputMult * form),
		speedSdFrac: Math.max(0.005, (SHOT_SPEED_SD - SHOT_SPEED_SWING * z50(attrs.lobShot, centerOf("lobShot"))) * (1 + SHOT_RANGE_GROWTH * beyond) / fx.outputMult * form),
	};
};

/** The release spread of a pass of `distanceM` to a receiver moving at `receiverSpeed`, off the coping when `wall`. */
export const passError = (attrs: Attrs, fatigue: number, distanceM: number, receiverSpeed: number, wall: boolean): LaunchError => {
	const fx = fatigueEffects(fatigue);
	const beyond = Math.max(0, distanceM - PASS_DISTANCE_FREE);
	const touch = 1 - TOUCH_SWING * z50(attrs.passAccuracy, centerOf("passAccuracy"));
	const wallMult = wall ? WALL_YAW_MULT * (1 - WALL_SKILL_SWING * z50(attrs.wallPass, centerOf("wallPass"))) : 1;
	return {
		yawSd: Math.max(0.003, ((PASS_YAW_SD - PASS_YAW_SWING * z50(attrs.passAccuracy, centerOf("passAccuracy"))) * (1 + PASS_DISTANCE_GROWTH * beyond) + PASS_LEAD_ERR * receiverSpeed) * wallMult / fx.outputMult),
		pitchSd: Math.max(0.002, PASS_PITCH_SD * touch / fx.outputMult),
		speedSdFrac: Math.max(0.005, PASS_SPEED_SD * touch / fx.outputMult),
	};
};

/** A set shot from the Cinder line at a stopped Keep: tighter yaw, the shot's vertical terms at that range. */
export const stillShotError = (attrs: Attrs, clutchAdj: number): LaunchError => {
	const form = Math.max(0.5, 1 - clutchAdj);
	return {
		yawSd: Math.max(0.003, (STILL_YAW_SD - STILL_YAW_SWING * z50(attrs.stillShot, centerOf("stillShot"))) * form),
		pitchSd: Math.max(0.002, (SHOT_PITCH_SD - SHOT_PITCH_SWING * z50(attrs.stillShot, centerOf("stillShot"))) * form),
		speedSdFrac: Math.max(0.005, (SHOT_SPEED_SD - SHOT_SPEED_SWING * z50(attrs.stillShot, centerOf("stillShot"))) * form),
	};
};

/**
 * Seconds after the release before the Warden's hand starts toward the
 * crossing point. A slow shooter telegraphs the throw (WINDUP_SEC read before
 * release); a Warden reacquiring after a band switch takes twice as long.
 */
export const blockReactionSec = (warden: Pick<GyreAttributes, "blockTiming">, shooter: Pick<GyreAttributes, "quickRelease">, reacquiring: boolean): number => {
	const react = REACT_BLOCK - REACT_BLOCK_SWING * z50(warden.blockTiming, centerOf("blockTiming"));
	const windup = WINDUP_SEC * (1 - WINDUP_SWING * z50(shooter.quickRelease, centerOf("quickRelease")));
	return Math.max(0.05, (reacquiring ? 2 : 1) * react - (windup - WINDUP_SEC));
};

/** Seconds after a pass release before a defender reads the lane and moves. */
export const laneReactionSec = (attrs: Pick<GyreAttributes, "laneReading">): number =>
	Math.max(0.05, REACT_LANE - REACT_LANE_SWING * z50(attrs.laneReading, centerOf("laneReading")));

/** Hand placement error at the crossing point, m; `spareSec` is the time the hand had in hand before the ball arrived. */
export const handPlacementSd = (attrs: Pick<GyreAttributes, "blockTiming">, spareSec: number, baseSd: number = HAND_SD): number => {
	const rushed = Math.max(0, Math.min(1, 1 - spareSec / HAND_SETTLE_SEC));
	return Math.max(0.05, baseSd - HAND_SD_SWING * z50(attrs.blockTiming, centerOf("blockTiming")) + HAND_LATE_SD * rushed);
};

/** A defender's hand into a passing lane: the lane base with the interception attribute as the hand skill. */
export const laneHandSd = (attrs: Pick<GyreAttributes, "interception">, spareSec: number): number =>
	handPlacementSd({ blockTiming: attrs.interception - centerOf("interception") + centerOf("blockTiming") }, spareSec, LANE_HAND_SD);

/**
 * The price of a catch in the posture the contact instant implies (`physics/catch.ts`).
 * `hold` is the chance the ball stays with him at all -- the number the old model drew
 * -- and `clean` the chance it stays cleanly; between the two it is bobbled. `loose` is
 * a ball nobody threw to him: a rebound, a knock-down, a bobble, taken off a read.
 */
export const catchQuality = (attrs: Pick<GyreAttributes, "catching">, fatigue: number, posture: CatchPrice, loose = false): { hold: number; clean: number } => {
	const fx = fatigueEffects(fatigue);
	const logit =
		CATCH_BASE +
		CATCH_SKILL * (attrs.catching - centerOf("catching")) -
		CATCH_SPEED * Math.max(0, posture.relSpeed - CATCH_EASY_SPEED) -
		CATCH_HEIGHT * Math.max(0, Math.abs(posture.height - CATCH_IDEAL_HEIGHT) - CATCH_BAND) -
		CATCH_MOVING * Math.max(0, Math.min(1, posture.speed / CATCH_STRIDE_SPEED)) -
		CATCH_MARKED * posture.traffic -
		CATCH_BLIND * posture.blind -
		CATCH_STRETCH * Math.max(0, posture.extension - CATCH_TWO_HAND) / (1 - CATCH_TWO_HAND) -
		(loose ? CATCH_LOOSE : 0) -
		0.5 * (fx.mistakeGain - 1);
	return { hold: sigmoid(logit), clean: sigmoid(logit - CATCH_CLEAN_MARGIN) };
};

/** One uniform draw `u` against the price: what the hands did with the ball. */
export const gradeCatch = (u: number, q: { hold: number; clean: number }): CatchGrade => (u < q.clean ? "clean" : u < q.hold ? "bobble" : "fumble");

/** A defender's hand on a passed ball: the chance of a clean take, and of knocking it down when the take fails. */
export const interceptQuality = (attrs: Pick<GyreAttributes, "interception">, fatigue: number): { pClean: number; pKnock: number } => {
	const fx = fatigueEffects(fatigue);
	return {
		pClean: sigmoid(INTERCEPT_BASE + INTERCEPT_SKILL * (attrs.interception - centerOf("interception")) - 0.5 * (fx.mistakeGain - 1)),
		pKnock: INTERCEPT_KNOCK,
	};
};
