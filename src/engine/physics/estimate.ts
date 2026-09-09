/**
 * The analytic estimator: what a player believes will happen.
 *
 * The decision layer prices actions by probability, and before this module
 * the price was the resolver's own formula, so the AI was perfectly
 * calibrated to a model that was not the physics. These closed forms are
 * derived from the same execution spreads the physics samples from: the
 * lateral gate integrates the yaw error against the projected slot of TDD
 * 8.1, the vertical gate propagates pitch and speed errors through the
 * ballistic partials to an arrival-height spread against the sill and head,
 * and the hand races turn a deterministic reaction race into a logistic so
 * the price is smooth where the physics is a step. `probe:physics` compares
 * them with Monte Carlo of the physical model.
 */

import { projectedWidth, type ConeSpec } from "../../geometry/cone";
import { WINDOW_HEIGHT_M, WINDOW_SILL_M } from "../../geometry/constants";
import { BALL_GRAVITY, RACE_SOFT } from "../positional/constants";
import type { LaunchError } from "./execution";
import type { Vec3 } from "./launch";
import { hypot } from "../../geometry/angles";

const erf = (x: number): number => {
	// Abramowitz-Stegun 7.1.26.
	const s = x < 0 ? -1 : 1;
	const a = Math.abs(x);
	const t = 1 / (1 + 0.3275911 * a);
	const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-a * a);
	return s * y;
};

/** P(|N(0, sd)| <= h). */
export const pWithin = (h: number, sd: number): number => (h <= 0 ? 0 : erf(h / (sd * Math.SQRT2)));

const sigmoid = (x: number): number => 1 / (1 + Math.exp(-x));

/**
 * Lateral acceptance: a yaw error of `yawSd` over `distanceM` is a placement
 * spread of `yawSd * distanceM` against the projected clear width at the
 * arrival angle less the ball (8.1). `pRim` is the band one ball radius
 * beyond the clear width where the ball clips the Throat.
 */
export const pLateral = (yawSd: number, distanceM: number, arrivalOffsetDeg: number, cone: ConeSpec, ballDiameterM: number, biasM = 0): { pIn: number; pRim: number } => {
	const sigmaM = Math.max(0.01, yawSd * Math.max(1, distanceM));
	const slack = projectedWidth(arrivalOffsetDeg, cone) - ballDiameterM;
	const pIn = pBand(slack / 2, sigmaM, biasM);
	const pRimOrBetter = pBand(slack / 2 + ballDiameterM / 2, sigmaM, biasM);
	return { pIn, pRim: Math.max(0, pRimOrBetter - pIn) };
};

/** P(|N(bias, sd)| <= h). */
const pBand = (h: number, sd: number, bias: number): number => {
	if (h <= 0) return 0;
	const phi = (x: number): number => 0.5 * (1 + erf(x / Math.SQRT2));
	return Math.max(0, phi((h - bias) / sd) - phi((-h - bias) / sd));
};

/**
 * Vertical acceptance for a launch `v` aimed at the Window centre over a
 * horizontal distance `distanceM`: the arrival height spread from pitch and
 * speed errors through the ballistic partials, against the sill and head
 * band less the ball (8.4).
 */
export const pVertical = (err: LaunchError, distanceM: number, v: Vec3, ballDiameterM: number, gravity: number = BALL_GRAVITY): number => {
	const horizontal = hypot(v.x, v.y);
	const speed = hypot(horizontal, v.z);
	if (horizontal < 1e-6 || speed < 1e-6) return 0;
	const cos = horizontal / speed;
	const d = distanceM;
	// dh/dphi = d sec^2(phi) - g d^2 sin(phi) / (v^2 cos^3(phi)); dh/dv = g d^2 / (v^3 cos^2(phi)).
	const sin = v.z / speed;
	const dhdphi = d / (cos * cos) - (gravity * d * d * sin) / (speed * speed * cos * cos * cos);
	const dhdv = (gravity * d * d) / (speed * speed * speed * cos * cos);
	const sd = hypot(dhdphi * err.pitchSd, dhdv * speed * err.speedSdFrac);
	const halfBand = (WINDOW_HEIGHT_M - ballDiameterM) / 2;
	return pWithin(halfBand, Math.max(0.01, sd));
};

/** The arrival-height band the vertical gate uses, for callers that aim. */
export const windowCentreHeight = (): number => WINDOW_SILL_M + WINDOW_HEIGHT_M / 2;

/**
 * A hand racing a ball to a crossing point: `marginSec` is the time the
 * hand would have in hand before the ball arrives (negative: too late).
 * The physics is a step at zero; the price is a logistic of width
 * RACE_SOFT. A hand that arrives lands at `placementSd` from the ball's
 * line: inside `palmR` it is a palm, inside `fingerR` a fingertip.
 */
export const pHandRace = (marginSec: number, placementSd: number, palmR: number, fingerR: number): { pArrive: number; pPalm: number; pTip: number } => {
	const pArrive = sigmoid(marginSec / RACE_SOFT);
	const palm = pWithin(palmR, placementSd);
	const finger = pWithin(fingerR, placementSd);
	return { pArrive, pPalm: pArrive * palm, pTip: pArrive * Math.max(0, finger - palm) };
};

/** A runner `distanceM` from a point the ball reaches in `ballSec`, starting after `reactSec` at `vmax`, with `reachM` of arm. */
export const pReachInTime = (distanceM: number, vmax: number, reactSec: number, ballSec: number, reachM: number): number => {
	const travel = Math.max(0, distanceM - reachM) / Math.max(1e-6, vmax);
	return sigmoid((ballSec - reactSec - travel) / RACE_SOFT);
};
