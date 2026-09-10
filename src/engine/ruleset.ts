/**
 * Ruleset: the tunable subset of the laws, TDD sections 4.1, 7 and 14.
 *
 * Every field of `GyreRuleset` is optional; `resolveRuleset` fills the Rev
 * 1.0 defaults so that an absent ruleset and an empty one are the same
 * object. The section 13 variants are accepted as a tag for future-proofing
 * and rejected at resolve time so no partial variant behaviour can leak into
 * a base-rules match.
 */

import {
	BALL_DIAMETER_M,
	CINDER_RADIUS_M,
	COLLAR_RADIUS_M,
	PITCH_RADIUS_M,
	RING_RADIUS_M,
	ROTATION_DEG_PER_SEC,
	ROTATION_RPM_MAX,
	ROTATION_RPM_MIN,
	SPOUT_ELEVATION_DEG,
	SPOUT_SPEED_MPS,
	THROAT_DEPTH_M,
	VERGE_RADIUS_M,
	WINDOW_WIDTH_M,
} from "../geometry/constants";
import { acceptanceHalfAngle, practicalHalfAngle, type ConeSpec } from "../geometry/cone";
import type { ZoneRadii } from "../geometry/zones";
import { BALL_GRAVITY } from "./positional/constants";

export type RulesVariant = "base" | "street" | "fast" | "twoWindow";

export interface GyreRuleset {
	variant?: RulesVariant;
	rotationRpm?: number; // 4.1: 1.0 (14: try 1.25)
	throatDepthM?: number; // 4.1: 0.30 (14: 0.25 / 0.35)
	windowWidthM?: number; // 4.1: 0.45
	ballDiameterM?: number; // 5: 0.18
	pitchRadiusM?: number; // 3.1: 18
	cinderRadiusM?: number; // 3.1: 8 (14: 9)
	ringRadiusM?: number; // 3.1: 3
	collarRadiusM?: number; // 3.1: 1.5
	vergeRadiusM?: number; // 3.1: 15
	cinderOccupancy?: number; // 6.3: 3 (14: 4)
	turnSeconds?: number; // 1.1: 900
	turns?: number; // 1.1: 3
	suddenTurnMaxSeconds?: number; // 1.4: 600
	possessionSeconds?: number; // 3.3: 4 (14: 3)
	possessionSteps?: number; // 3.3: 4
	exclusionSeconds?: number; // 7.8: 120
	spoutSpeedMps?: number; // 4.1: 1.5 (14: 2.5)
	/** Elevation of the Spout's exit line above the horizontal, deg. 4.1: 0 (a roll). */
	spoutElevationDeg?: number;
	/** Gravity, m/s^2. Absent is Earth; `MOON_GRAVITY` is the moon-physics preset. */
	gravityMps2?: number;
	outsidePoints?: number; // 4.2: 2 (14: 3)
	insidePoints?: number; // 4.2: 1 (14: 2)
	transitSeconds?: number; // 4.1: 1.5 (1.2-1.8)
}

export interface ResolvedRuleset {
	variant: "base";
	rotationRpm: number;
	rotationDegPerSec: number;
	throatDepthM: number;
	windowWidthM: number;
	ballDiameterM: number;
	pitchRadiusM: number;
	cinderRadiusM: number;
	ringRadiusM: number;
	collarRadiusM: number;
	vergeRadiusM: number;
	cinderOccupancy: number;
	turnSeconds: number;
	turns: number;
	suddenTurnMaxSeconds: number;
	possessionSeconds: number;
	possessionSteps: number;
	exclusionSeconds: number;
	spoutSpeedMps: number;
	spoutElevationDeg: number;
	gravityMps2: number;
	outsidePoints: number;
	insidePoints: number;
	transitSeconds: number;
	/** Derived: the cone spec and the two half-angles. */
	cone: ConeSpec;
	limitHalfAngleDeg: number;
	practicalHalfAngleDeg: number;
	zones: ZoneRadii;
}

export class GyreRulesetInvalid extends Error {
	constructor(message: string) {
		super(`Ruleset: ${message}`);
		this.name = "GyreRulesetInvalid";
	}
}

export class GyreVariantNotImplemented extends Error {
	constructor(variant: string) {
		super(`Ruleset variant "${variant}" is not implemented in this engine; only "base" is`);
		this.name = "GyreVariantNotImplemented";
	}
}

export const resolveRuleset = (r?: GyreRuleset): ResolvedRuleset => {
	const variant = r?.variant ?? "base";
	if (variant !== "base") throw new GyreVariantNotImplemented(variant);
	// Nothing validated this before, and a zero is not a slow Keep: `timeUntilOpen`
	// and `timeUntilClose` divide by the rate, so a stopped drum returns Infinity for
	// a closed bearing and NaN for an open one, and that NaN goes straight into every
	// shot and pass EV. TDD 14.1 does use a fixed drum, but only for half-Keep
	// shooting drills -- never for a match.
	const rotationRpm = r?.rotationRpm ?? 1.0;
	if (!Number.isFinite(rotationRpm) || rotationRpm < ROTATION_RPM_MIN || rotationRpm > ROTATION_RPM_MAX) {
		throw new GyreRulesetInvalid(`rotationRpm must be between ${ROTATION_RPM_MIN} and ${ROTATION_RPM_MAX}, got ${rotationRpm}`);
	}
	// Gravity divides everywhere it is used -- airtimes, launch solutions, the
	// ballistic estimator -- so a zero or a negative is not a strange league, it
	// is a division by zero and a NaN trajectory a hundred ticks later. Reject it
	// at the seam, where the message can still say what was wrong.
	const gravityMps2 = r?.gravityMps2 ?? BALL_GRAVITY;
	if (!(gravityMps2 > 0) || !Number.isFinite(gravityMps2)) throw new GyreRulesetInvalid(`gravityMps2 must be a finite number above zero, got ${gravityMps2}`);
	// Past vertical the Spout would be firing backwards down its own axis, and the
	// horizontal component the exit line is read from would reverse with it.
	const spoutElevationDeg = r?.spoutElevationDeg ?? SPOUT_ELEVATION_DEG;
	if (!Number.isFinite(spoutElevationDeg) || spoutElevationDeg < 0 || spoutElevationDeg >= 90) throw new GyreRulesetInvalid(`spoutElevationDeg must be at least 0 and below 90, got ${spoutElevationDeg}`);
	const cone: ConeSpec = {
		windowWidthM: r?.windowWidthM ?? WINDOW_WIDTH_M,
		throatDepthM: r?.throatDepthM ?? THROAT_DEPTH_M,
		ballDiameterM: r?.ballDiameterM ?? BALL_DIAMETER_M,
	};
	const zones: ZoneRadii = {
		collarM: r?.collarRadiusM ?? COLLAR_RADIUS_M,
		ringM: r?.ringRadiusM ?? RING_RADIUS_M,
		cinderM: r?.cinderRadiusM ?? CINDER_RADIUS_M,
		vergeM: r?.vergeRadiusM ?? VERGE_RADIUS_M,
	};
	return {
		variant: "base",
		rotationRpm,
		rotationDegPerSec: (ROTATION_DEG_PER_SEC * rotationRpm) / 1.0,
		throatDepthM: cone.throatDepthM,
		windowWidthM: cone.windowWidthM,
		ballDiameterM: cone.ballDiameterM,
		pitchRadiusM: r?.pitchRadiusM ?? PITCH_RADIUS_M,
		cinderRadiusM: zones.cinderM,
		ringRadiusM: zones.ringM,
		collarRadiusM: zones.collarM,
		vergeRadiusM: zones.vergeM,
		cinderOccupancy: r?.cinderOccupancy ?? 3,
		turnSeconds: r?.turnSeconds ?? 900,
		turns: r?.turns ?? 3,
		suddenTurnMaxSeconds: r?.suddenTurnMaxSeconds ?? 600,
		possessionSeconds: r?.possessionSeconds ?? 4,
		possessionSteps: r?.possessionSteps ?? 4,
		exclusionSeconds: r?.exclusionSeconds ?? 120,
		spoutSpeedMps: r?.spoutSpeedMps ?? SPOUT_SPEED_MPS,
		spoutElevationDeg,
		gravityMps2,
		outsidePoints: r?.outsidePoints ?? 2,
		insidePoints: r?.insidePoints ?? 1,
		transitSeconds: r?.transitSeconds ?? 1.5,
		cone,
		limitHalfAngleDeg: acceptanceHalfAngle(cone),
		practicalHalfAngleDeg: practicalHalfAngle(cone),
		zones,
	};
};
