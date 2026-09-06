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
	| "distanceM"
	| "bandSwitches";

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
	speed: [{ metric: "distanceM", sign: 1 }],
	acceleration: [{ metric: "distanceM", sign: 1 }],
	agility: [{ metric: "oppConeConversion", sign: -1 }],
	endurance: [{ metric: "distanceM", sign: 1 }],
	orbitEndurance: [{ metric: "bandSwitches", sign: -1 }],
	blocking: [{ metric: "wardenBlockRate", sign: 1 }],
	shadowing: [{ metric: "oppConeConversion", sign: -1 }],
	stripping: [{ metric: "stripsForced", sign: 1 }],
	anticipation: [{ metric: "interceptRate", sign: 1 }],
	positioning: [{ metric: "oppConeConversion", sign: -1 }],
	windowReading: [{ metric: "edgeRatio", sign: 1 }],
	vision: [{ metric: "assistedShare", sign: 1 }],
	decision: [{ metric: "stepsSecondsRate", sign: -1 }],
	composure: [{ metric: "stepsSecondsRate", sign: -1 }],
	discipline: [{ metric: "foulsCommitted", sign: -1 }],
	aggression: [
		{ metric: "stripsForced", sign: 1 },
		{ metric: "foulsCommitted", sign: 1 },
	],
	workRate: [{ metric: "spoutSteal", sign: 1 }],
	consistency: [{ metric: "coneConversionSd", sign: -1 }],
	strength: [{ metric: "groundBallWinRate", sign: 1 }],
	// No in-match claim. Durability's only composite is `robustness`, and the
	// match engine never reads it: `robustness` is consumed by the league
	// injury layer (`league/injuries.ts`) between matches. Claiming `distanceM`
	// here made the wiring probe report DEAD forever for an attribute that is
	// wired correctly to the only thing it was ever supposed to move. An empty
	// claim list is the honest answer; the probe prints NO-MATCH-CLAIM.
	durability: [],
};
