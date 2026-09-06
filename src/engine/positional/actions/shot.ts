/**
 * The shot model, TDD section 8 made numerical.
 *
 * Three gates and two blockers. The arrival angle is the shooter's offset
 * from the heading less the rotation during flight (8.3: the Window moves
 * while the ball is in the air, so shoot early into the cone). The lateral
 * gate compares a placement error, in metres, against the projected clear
 * width at that angle (8.1); the vertical gate is a range check (8.4). The
 * Warden blocks when the shot line passes within reach over the Collar
 * (5.4). Everything is computed analytically so the same function prices a
 * location for the decision layer and resolves it with a single draw.
 */

import { centerOf } from "../../../attributes/centers";
import { sigmoid, z50 } from "../../../attributes/scale";
import { DEG, signedDelta } from "../../../geometry/angles";
import { projectedWidth } from "../../../geometry/cone";
import { ballSpeedForDistance, flightTimeSec } from "../../../geometry/lead";
import { fatigueEffects } from "../../../tactics/fatigue";
import type { Rng } from "../../../rng/Rng";
import type { ResolvedRuleset } from "../../ruleset";
import {
	AIM_SD_DISTANCE_GROWTH,
	BLOCK_BASE,
	BLOCK_GAP,
	BLOCK_OTHER_BASE,
	BLOCK_OTHER_RANGE,
	BLOCK_OTHER_SKILL,
	BLOCK_REACQUIRE,
	BLOCK_SKILL,
	DEFLECT_IN_P,
	OVER_COPING_P,
	RANGE_BASE,
	RANGE_GAIN,
	REACH_BASE,
	REACH_GAIN,
	SHADOW_SKILL,
	TIP_P,
	VERT_BASE,
	VERT_RANGE_PENALTY,
	VERT_SKILL,
} from "../constants";
import type { PlayerLive } from "../state";

/**
 * Angular placement error, radians, at shotAccuracy centre: placement sd in
 * metres is this times the distance, so a 4 m jab is far more forgiving than
 * a 12 m lob (8.4: "the two-point shot is a lob and the one-point shot a jab").
 */
export const AIM_SIGMA_RAD = 0.034;
/** A shooter inside this radius is contesting the opposing Warden at arm's length. */
export const RING_SHOT_RADIUS = 3.2;
export const RING_BLOCK_RANGE = 3.0;
export const RING_BLOCK_BASE = 1.2;
export const RING_BLOCK_DIST = 1.6;
export const AIM_SIGMA_SWING = 0.011;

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
	pLateral: number;
	pRim: number;
	pVertical: number;
	pScore: number;
	arrivalOffsetDeg: number;
	sigmaM: number;
	wardenInReach: boolean;
}

const erf = (x: number): number => {
	// Abramowitz-Stegun 7.1.26.
	const s = x < 0 ? -1 : 1;
	const a = Math.abs(x);
	const t = 1 / (1 + 0.3275911 * a);
	const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-a * a);
	return s * y;
};

/** P(|N(0, sd)| <= h). */
const pWithin = (h: number, sd: number): number => (h <= 0 ? 0 : erf(h / (sd * Math.SQRT2)));

export const reachM = (attrs: PlayerLive["attrs"]): number => REACH_BASE + REACH_GAIN * (attrs.reach / 100);

export const shotProbabilities = (
	shooter: PlayerLive["attrs"],
	shooterFatigue: number,
	g: ShotGeometry,
	rs: ResolvedRuleset,
	extra: { nightForm?: number; clutchAdj?: number } = {},
): ShotProbabilities => {
	const fx = fatigueEffects(shooterFatigue);
	const d = Math.max(1.6, g.distanceM);
	const flight = flightTimeSec(d, ballSpeedForDistance(d));
	// The heading advances toward the leading edge during flight, so the arrival offset shrinks by the sweep.
	const arrival = g.offsetDeg - g.rotationDegPerSec * flight;
	const range = RANGE_BASE + RANGE_GAIN * (shooter.shotRange / 100);
	let sigma = (AIM_SIGMA_RAD - AIM_SIGMA_SWING * z50(shooter.shotAccuracy, centerOf("shotAccuracy"))) * d * (1 + AIM_SD_DISTANCE_GROWTH * Math.max(0, d - range));
	sigma /= fx.outputMult;
	sigma *= 1 - (extra.nightForm ?? 0) - (extra.clutchAdj ?? 0);
	sigma = Math.max(0.06, sigma);
	const width = projectedWidth(arrival, rs.cone);
	const slack = width - rs.ballDiameterM;
	const pLateral = pWithin(slack / 2, sigma);
	const pRimOrBetter = pWithin(slack / 2 + rs.ballDiameterM / 2, sigma);
	const pRim = Math.max(0, pRimOrBetter - pLateral);

	const skill = d <= 6 ? shooter.jabShot : shooter.lobShot;
	const pVertical = sigmoid(VERT_BASE + VERT_SKILL * (skill - 50) - VERT_RANGE_PENALTY * Math.max(0, d - range));

	let pBlockWarden = 0;
	let wardenInReach = false;
	if (g.warden) {
		if (d <= RING_SHOT_RADIUS) {
			// Warden against Warden in the Ring: the block is a matter of proximity, not reach over the Collar.
			if (g.warden.distM <= RING_BLOCK_RANGE) {
				wardenInReach = true;
				const logit = RING_BLOCK_BASE + BLOCK_SKILL * (g.warden.attrs.blockTiming - shooter.quickRelease) - RING_BLOCK_DIST * g.warden.distM - (g.warden.reacquiring ? BLOCK_REACQUIRE : 0);
				pBlockWarden = sigmoid(logit) * fatigueEffects(g.warden.fatigue).reachMult;
			}
		} else {
			const gap = Math.abs(signedDelta(g.warden.bearing, g.shooterBearing));
			const reachDeg = Math.atan(reachM(g.warden.attrs) / Math.max(1.6, g.warden.r)) / DEG;
			if (gap <= reachDeg) {
				wardenInReach = true;
				const logit = BLOCK_BASE + BLOCK_SKILL * (g.warden.attrs.blockTiming - shooter.quickRelease) - BLOCK_GAP * (gap / reachDeg) - (g.warden.reacquiring ? BLOCK_REACQUIRE : 0);
				pBlockWarden = sigmoid(logit) * fatigueEffects(g.warden.fatigue).reachMult;
			}
		}
	}
	let pBlockOther = 0;
	if (g.otherBlocker && g.otherBlocker.perpM <= BLOCK_OTHER_RANGE) {
		pBlockOther = sigmoid(
			BLOCK_OTHER_BASE +
				BLOCK_OTHER_SKILL * (g.otherBlocker.attrs.reach - shooter.quickRelease) +
				SHADOW_SKILL * (g.otherBlocker.attrs.shadowing - 50) -
				1.2 * (g.otherBlocker.perpM / BLOCK_OTHER_RANGE),
		);
	}
	const pScore = (1 - pBlockWarden) * (1 - pBlockOther) * pLateral * pVertical;
	return { pBlockWarden, pBlockOther, pLateral, pRim, pVertical, pScore, arrivalOffsetDeg: arrival, sigmaM: sigma, wardenInReach };
};

export type ShotOutcomeKind = "score" | "blocked_warden" | "blocked_other" | "miss_wide" | "miss_short" | "rim";

export interface ShotSample {
	outcome: ShotOutcomeKind;
	deflected: boolean;
	tipped: boolean;
	overCoping: boolean;
	/** Uniform draw margin in [0, 1): how decisively the last gate resolved. */
	margin: number;
}

/** Resolve a shot with one draw per gate, in gate order: blockers, lateral, vertical. */
export const sampleShot = (rng: Rng, p: ShotProbabilities, distanceM: number): ShotSample => {
	if (p.wardenInReach) {
		if (rng.chance(p.pBlockWarden)) {
			// A palm that redirects the ball into the Window: one point, deflected (4.4, B.2).
			if (rng.chance(DEFLECT_IN_P)) return { outcome: "score", deflected: true, tipped: false, overCoping: false, margin: 0 };
			return { outcome: "blocked_warden", deflected: false, tipped: false, overCoping: false, margin: 0 };
		}
	}
	if (p.pBlockOther > 0 && rng.chance(p.pBlockOther)) return { outcome: "blocked_other", deflected: false, tipped: false, overCoping: false, margin: 0 };
	const tipped = p.wardenInReach && rng.chance(TIP_P);
	const roll = rng.next();
	if (roll < p.pLateral) {
		if (rng.chance(p.pVertical)) return { outcome: "score", deflected: false, tipped, overCoping: false, margin: (p.pLateral - roll) / Math.max(1e-9, p.pLateral) };
		return { outcome: "miss_short", deflected: false, tipped, overCoping: false, margin: 0 };
	}
	if (roll < p.pLateral + p.pRim) return { outcome: "rim", deflected: false, tipped, overCoping: false, margin: 0 };
	const overCoping = distanceM >= 12 && rng.chance(OVER_COPING_P);
	return { outcome: "miss_wide", deflected: false, tipped, overCoping, margin: (roll - p.pLateral - p.pRim) / Math.max(1e-9, 1 - p.pLateral - p.pRim) };
};
