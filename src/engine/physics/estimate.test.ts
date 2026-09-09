import { describe, expect, it } from "vitest";
import { centerOf } from "../../attributes/centers";
import { makeComposites } from "../../attributes/composites";
import { deriveAttributes } from "../../attributes/derive";
import { resolveRuleset } from "../ruleset";
import { CATCH_BASE, HAND_SD, PALM_R, FINGER_R, PASS_PITCH_SD, PASS_YAW_SD, REACT_BLOCK, REACT_LANE, SHOT_PITCH_SD, SHOT_SPEED_SD, STILL_YAW_SD, AIM_SIGMA_RAD } from "../positional/constants";
import { blockReactionSec, catchQuality, handPlacementSd, laneReactionSec, passError, shotError, stillShotError } from "./execution";
import { pHandRace, pLateral, pReachInTime, pVertical } from "./estimate";
import { solveLaunch } from "./launch";

const rs = resolveRuleset();
/** Attributes sitting exactly on every measured centre, so every lever is at its identity. */
const centred = () => {
	const a = deriveAttributes(makeComposites(50));
	for (const key of Object.keys(a) as (keyof typeof a)[]) a[key] = centerOf(key);
	return a;
};

describe("execution errors at the centres", () => {
	it("a centred shooter has the base shot errors inside the comfortable range", () => {
		const e = shotError(centred(), 0, 5, { nightForm: 0, clutchAdj: 0 });
		expect(e.yawSd).toBeCloseTo(AIM_SIGMA_RAD, 9);
		expect(e.pitchSd).toBeCloseTo(SHOT_PITCH_SD, 9);
		expect(e.speedSdFrac).toBeCloseTo(SHOT_SPEED_SD, 9);
	});
	it("errors grow beyond the range and with fatigue", () => {
		const a = centred();
		const near = shotError(a, 0, 5, { nightForm: 0, clutchAdj: 0 });
		const far = shotError(a, 0, 15, { nightForm: 0, clutchAdj: 0 });
		const tired = shotError(a, 0.8, 5, { nightForm: 0, clutchAdj: 0 });
		expect(far.pitchSd).toBeGreaterThan(near.pitchSd);
		expect(far.yawSd).toBeGreaterThan(near.yawSd);
		expect(tired.yawSd).toBeGreaterThan(near.yawSd);
	});
	it("a centred passer has the base pass errors to a standing receiver", () => {
		const e = passError(centred(), 0, 5, 0, false);
		expect(e.yawSd).toBeCloseTo(PASS_YAW_SD, 9);
		expect(e.pitchSd).toBeCloseTo(PASS_PITCH_SD, 9);
		expect(passError(centred(), 0, 5, 4, false).yawSd).toBeGreaterThan(e.yawSd);
		expect(passError(centred(), 0, 5, 0, true).yawSd).toBeGreaterThan(e.yawSd);
	});
	it("still shots, reactions and hands sit on their bases", () => {
		expect(stillShotError(centred(), 0).yawSd).toBeCloseTo(STILL_YAW_SD, 9);
		expect(blockReactionSec(centred(), centred(), false)).toBeCloseTo(REACT_BLOCK, 9);
		expect(blockReactionSec(centred(), centred(), true)).toBeCloseTo(2 * REACT_BLOCK, 9);
		expect(laneReactionSec(centred())).toBeCloseTo(REACT_LANE, 9);
		expect(handPlacementSd(centred(), 1)).toBeCloseTo(HAND_SD, 9);
		expect(handPlacementSd(centred(), 0)).toBeGreaterThan(HAND_SD);
	});
	it("catch quality at the centre, still, at hand height, unmarked, is the base logit", () => {
		const easy = { relSpeed: 0, height: 1.4, speed: 0, traffic: 0, blind: 0, extension: 0 };
		expect(catchQuality(centred(), 0, easy).hold).toBeCloseTo(1 / (1 + Math.exp(-CATCH_BASE)), 9);
		expect(catchQuality(centred(), 0, { ...easy, relSpeed: 12 }).hold).toBeLessThan(catchQuality(centred(), 0, easy).hold);
	});
});

describe("estimator", () => {
	it("lateral acceptance matches the analytic gate of the old shot model", () => {
		// The old model: sigmaM = sigma * d against projectedWidth(arrival) - ball.
		const { pIn, pRim } = pLateral(0.034, 9, 0, rs.cone, rs.ballDiameterM);
		expect(pIn).toBeGreaterThan(0.3);
		expect(pIn).toBeLessThan(0.7);
		expect(pRim).toBeGreaterThan(0);
		expect(pLateral(0.034, 9, 30, rs.cone, rs.ballDiameterM).pIn).toBeLessThan(pIn);
		expect(pLateral(0.01, 9, 0, rs.cone, rs.ballDiameterM).pIn).toBeGreaterThan(0.85);
	});
	it("vertical acceptance for a centred 9 m shot is high and falls with distance", () => {
		const e = shotError(centred(), 0, 9, { nightForm: 0, clutchAdj: 0 });
		const v9 = solveLaunch({ x: 0, y: 9 }, 1.7, { x: 0, y: 0.65 }, 1.5, 14.3)!;
		const p9 = pVertical(e, 8.35, v9, rs.ballDiameterM);
		// The 0.3 calibration tightened SHOT_PITCH_SD and SHOT_SPEED_SD, which is
		// the lever that separates a shelf shot from a jab: only a long shot's
		// vertical gate is near the sill and head at all. At 9 m it is nearly free.
		expect(p9).toBeGreaterThan(0.6);
		expect(p9).toBeLessThan(0.99);
		const e15 = shotError(centred(), 0, 15, { nightForm: 0, clutchAdj: 0 });
		const v15 = solveLaunch({ x: 0, y: 15 }, 1.7, { x: 0, y: 0.65 }, 1.5, 16)!;
		expect(pVertical(e15, 14.35, v15, rs.ballDiameterM)).toBeLessThan(p9);
	});
	it("the hand race is a step softened by RACE_SOFT and split by the placement radii", () => {
		expect(pHandRace(-1, 0.3, PALM_R, FINGER_R).pPalm).toBeLessThan(1e-6);
		const late = pHandRace(1, 0.3, PALM_R, FINGER_R);
		const erf = (x: number): number => { const s = x < 0 ? -1 : 1; const a = Math.abs(x); const t = 1 / (1 + 0.3275911 * a); return s * (1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-a * a)); };
		expect(late.pPalm).toBeCloseTo(erf(PALM_R / (0.3 * Math.SQRT2)), 4);
		expect(late.pTip).toBeCloseTo(erf(FINGER_R / (0.3 * Math.SQRT2)) - erf(PALM_R / (0.3 * Math.SQRT2)), 4);
	});
	it("reach in time is near one with time to spare and near zero without", () => {
		expect(pReachInTime(2, 6, 0.3, 1.0, 0.8)).toBeGreaterThan(0.95);
		expect(pReachInTime(6, 6, 0.3, 0.5, 0.8)).toBeLessThan(0.05);
	});
});
