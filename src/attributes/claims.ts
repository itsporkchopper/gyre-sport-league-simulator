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
	/**
	 * What kind of movement the claim is about. A "mean" claim expects the
	 * metric's level to move, and the probe reads a paired t on it. A "spread"
	 * claim expects the metric's match-to-match VARIANCE to shrink while its
	 * level stays put - `consistency` is the only one, and it is a different
	 * question needing a different statistic. Absent means "mean".
	 *
	 * A spread claim also carries no margin expectation. Night form is
	 * re-centred to a minutes-weighted team mean of zero on purpose
	 * (tactics/nightForm.ts), so a steadier roster gets a narrower spread
	 * around the same total and CANNOT win more matches for it. Reading such an
	 * attribute as DEAD because the margin did not move is the probe being
	 * wrong, not the engine.
	 */
	kind?: "mean" | "spread";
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
	consistency: [{ metric: "coneConversionSd", sign: -1, kind: "spread" }],
	strength: [{ metric: "groundBallWinRate", sign: 1 }],
	// No in-match claim. Durability's only composite is `robustness`, and the
	// match engine never reads it: `robustness` is consumed by the league
	// injury layer (`league/injuries.ts`) between matches. Claiming `distanceM`
	// here made the wiring probe report DEAD forever for an attribute that is
	// wired correctly to the only thing it was ever supposed to move. An empty
	// claim list is the honest answer; the probe prints NO-MATCH-CLAIM.
	durability: [],
};
