/**
 * What each raw attribute CLAIMS to do.
 *
 * `probe:attributes` shifts one raw attribute across a roster and asks two
 * questions on common random numbers: did the margin move, and did the metric
 * this attribute's name promises move in the expected direction? An attribute
 * that moves margin but not its claim is being laundered through a composite
 * it does not belong in; one that moves its claim the wrong way is a bug.
 */

import type { RawKey } from "./keys";

export type ClaimMetric =
	| "coneConversion"
	| "deepTwoRate"
	| "conversion1"
	| "wallPassCompletion"
	| "dropRate"
	| "stripsConceded"
	| "spoutRetention"
	| "secondsToFirstShot"
	| "wardenBlockRateLate"
	| "coneConversionTurn3Delta"
	| "wardenBlockRate"
	| "oppConeConversion"
	| "stripsForced"
	| "interceptRate"
	| "oppAxisShots"
	| "edgeRatio"
	| "assistedShare"
	| "stepsSecondsRate"
	| "stillShotConversion"
	| "coneFoulRate"
	| "foulsCommitted"
	| "spoutSteal"
	| "coneConversionSd"
	| "groundBallWinRate"
	| "distanceM";

export interface Claim {
	metric: ClaimMetric;
	/** Expected sign of the paired difference when the attribute goes UP. */
	sign: 1 | -1;
}

export const CLAIMS: Record<RawKey, readonly Claim[]> = {
	throwAccuracy: [{ metric: "coneConversion", sign: 1 }],
	throwPower: [{ metric: "deepTwoRate", sign: 1 }],
	throwTouch: [{ metric: "conversion1", sign: 1 }],
	wallPass: [{ metric: "wallPassCompletion", sign: 1 }],
	catching: [{ metric: "dropRate", sign: -1 }],
	ballSecurity: [{ metric: "stripsConceded", sign: -1 }],
	groundBall: [{ metric: "spoutRetention", sign: 1 }],
	speed: [{ metric: "secondsToFirstShot", sign: -1 }],
	acceleration: [{ metric: "secondsToFirstShot", sign: -1 }],
	agility: [{ metric: "wardenBlockRateLate", sign: 1 }],
	endurance: [{ metric: "coneConversionTurn3Delta", sign: 1 }],
	orbitEndurance: [{ metric: "wardenBlockRateLate", sign: 1 }],
	blocking: [{ metric: "wardenBlockRate", sign: 1 }],
	shadowing: [{ metric: "oppConeConversion", sign: -1 }],
	stripping: [{ metric: "stripsForced", sign: 1 }],
	anticipation: [{ metric: "interceptRate", sign: 1 }],
	positioning: [{ metric: "oppAxisShots", sign: -1 }],
	windowReading: [{ metric: "edgeRatio", sign: 1 }],
	vision: [{ metric: "assistedShare", sign: 1 }],
	decision: [{ metric: "stepsSecondsRate", sign: -1 }],
	composure: [{ metric: "stillShotConversion", sign: 1 }],
	discipline: [{ metric: "coneFoulRate", sign: -1 }],
	aggression: [
		{ metric: "stripsForced", sign: 1 },
		{ metric: "foulsCommitted", sign: 1 },
	],
	workRate: [{ metric: "spoutSteal", sign: 1 }],
	consistency: [{ metric: "coneConversionSd", sign: -1 }],
	strength: [{ metric: "groundBallWinRate", sign: 1 }],
	durability: [{ metric: "distanceM", sign: 1 }],
};
