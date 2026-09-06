/**
 * Raw attribute taxonomy.
 *
 * Twenty-seven rated attributes on a 0-100 scale plus one anthropometric
 * measurement (height in cm, stored as a measurement, not a rating). These
 * are the PERSISTED player schema. The engine never reads them: it reads the
 * composite seam (composites.ts), which is a frozen projection of this file.
 *
 * Roles referenced in comments are the emergent roles of TDD section 10.1:
 * W Warden, P Pivot, S Shelf shooter, A Anchor, R Runner.
 */

export const RATING_MIN = 0;
export const RATING_MAX = 100;
/** Population mean for every rated attribute. */
export const SKILL_MEAN = 50;
/** Population standard deviation the generator targets. */
export const SKILL_SD = 12;
/** Soft cap for developable skills; storage headroom above it. */
export const SKILL_CAP = 85;
/** One and a half standard deviations: the shift the wiring probe applies. */
export const PROBE_SHIFT = 18;

export const ATTRIBUTE_CATEGORIES = ["throwing", "handling", "movement", "defending", "mental", "physical"] as const;
export type AttributeCategory = (typeof ATTRIBUTE_CATEGORIES)[number];

export const ATTRIBUTES_BY_CATEGORY = {
	throwing: ["throwAccuracy", "throwPower", "throwTouch", "wallPass"],
	handling: ["catching", "ballSecurity", "groundBall"],
	movement: ["speed", "acceleration", "agility", "endurance", "orbitEndurance"],
	defending: ["blocking", "shadowing", "stripping", "anticipation", "positioning"],
	mental: ["windowReading", "vision", "decision", "composure", "discipline", "aggression", "workRate", "consistency"],
	physical: ["strength", "durability"],
} as const;

export type RawKey = (typeof ATTRIBUTES_BY_CATEGORY)[AttributeCategory][number];

export const ATTRIBUTE_KEYS: readonly RawKey[] = ATTRIBUTE_CATEGORIES.flatMap(
	(c) => ATTRIBUTES_BY_CATEGORY[c] as readonly RawKey[],
);

export type RawRatings = Record<RawKey, number>;

export interface Anthro {
	heightCm: number;
}

/** Population height model, cm (TDD section 6: a median adult, mixed-gender by default). */
export const HEIGHT_MEAN_CM = 178;
export const HEIGHT_SD_CM = 9;
export const HEIGHT_MIN_CM = 155;
export const HEIGHT_MAX_CM = 205;

/**
 * How each attribute moves with age. The taxonomy owns the classification and
 * `player/age.ts` owns the shape of each curve, so there is one statement of
 * which attribute ages how and nothing can be left out: this record does not
 * compile until every RawKey names a curve.
 */
export type AgeCurve = "athletic" | "hybrid" | "craft" | "flat";

export const AGE_CURVE: Readonly<Record<RawKey, AgeCurve>> = {
	// Athletic
	speed: "athletic",
	acceleration: "athletic",
	agility: "athletic",
	endurance: "athletic",
	orbitEndurance: "athletic",
	strength: "athletic",
	/** Release speed is arm strength before it is technique. */
	throwPower: "athletic",
	// Hybrid
	catching: "hybrid",
	groundBall: "hybrid",
	ballSecurity: "hybrid",
	blocking: "hybrid",
	shadowing: "hybrid",
	stripping: "hybrid",
	/** Resilience to knocks: this is what makes an older squad an injured one. */
	durability: "hybrid",
	// Craft
	throwAccuracy: "craft",
	throwTouch: "craft",
	wallPass: "craft",
	windowReading: "craft",
	vision: "craft",
	decision: "craft",
	composure: "craft",
	discipline: "craft",
	/** Reading a pass and being where the scheme wants are learned, not run. */
	anticipation: "craft",
	positioning: "craft",
	/** Match-to-match stability is experience; it is the last thing to arrive. */
	consistency: "craft",
	// Flat
	aggression: "flat",
	workRate: "flat",
};

/**
 * Keys that decline with age early and hard.
 *
 * DERIVED from `player/age.ts`, never listed twice: the age curve is the single
 * statement of which attribute ages how, and a second hand-kept list here is
 * exactly the drift that let thirteen attributes end up with no curve at all.
 */
export const ATHLETIC_KEYS: readonly RawKey[] = ATTRIBUTE_KEYS.filter((k) => AGE_CURVE[k] === "athletic");
/** Keys that mature late and hold. Derived from `player/age.ts` for the same reason. */
export const CRAFT_KEYS: readonly RawKey[] = ATTRIBUTE_KEYS.filter((k) => AGE_CURVE[k] === "craft");

export const makeRawRatings = (fill: number | ((key: RawKey) => number)): RawRatings => {
	const out = {} as RawRatings;
	for (const k of ATTRIBUTE_KEYS) out[k] = typeof fill === "number" ? fill : fill(k);
	return out;
};

export const clampRating = (v: number): number => (v < RATING_MIN ? RATING_MIN : v > RATING_MAX ? RATING_MAX : v);

/**
 * The soft ceiling on a developable skill: above `SKILL_CAP` a rating still
 * rises, at less than a third of the rate.
 *
 * It lives here, not in the generator, because DEVELOPMENT has to apply the
 * same curve. It did not: generation compressed the top tail and year-on-year
 * growth clamped only at 100, so a high-growth player walked straight past a
 * ceiling the population he was measured against could not cross, and the
 * shape of the distribution drifted every season a league was run.
 */
export const softCapRating = (v: number): number => (v > SKILL_CAP ? SKILL_CAP + (v - SKILL_CAP) * 0.3 : v);

/** One-line definitions, used by the probe report and documentation. */
export const ATTRIBUTE_DEFINITIONS: Record<RawKey, string> = {
	throwAccuracy: "Lateral dispersion of a thrown ball; the cone is a lateral problem (8.1)",
	throwPower: "Release speed and therefore range; 15-16 m/s for the deep two (8.3)",
	throwTouch: "Vertical arc control: the 15 degree lob at 12 m vs the straight push at 4 m (8.4)",
	wallPass: "Reading and executing the coping rebound as a pass (3.3, 10.3)",
	catching: "Receiving in stride, including while rotating with the Window",
	ballSecurity: "Holding the ball against ball-only strips and through the release-and-recover (7.1, 3.4)",
	groundBall: "Picking up a live ground ball, especially the Spout roll (3.6, 12.1)",
	speed: "Top speed on the Verge and Field",
	acceleration: "First-step burst for the stillness-and-rush rhythm (10.2)",
	agility: "Lateral change of direction in a narrow corridor",
	endurance: "Aerobic capacity across 45 minutes of running clock (1.1)",
	orbitEndurance: "Tolerance for sustained lateral orbiting in the Ring; resists orbit load (12.2)",
	blocking: "Timing an arm over the Collar before the Window plane without Plugging (5.4)",
	shadowing: "Staying between shooter and Window as both move",
	stripping: "Taking the ball by touching the ball only (7.1)",
	anticipation: "Reading passes and Spout lines; interceptions",
	positioning: "Being where the scheme wants: own the axis, shade the lead (10.4)",
	windowReading: "Reading the Halo and the time to open; leading vs fighting the Window (8.2, 8.3)",
	vision: "Seeing options around and across the Keep",
	decision: "Pass, shoot or hold inside four-and-four (3.3)",
	composure: "Performance under pressure: closing Window, Still Shots, shootouts (9.4, 1.4)",
	discipline: "Foul avoidance, especially inside the cone (10.4)",
	aggression: "Propensity to contest, strip and press; raises turnovers forced and fouls",
	workRate: "Effort in the rush phase and on Spout contests",
	consistency: "Match-to-match stability of execution (night form)",
	strength: "Holding position in shoulder-to-shoulder ground-ball contests (7.2)",
	durability: "Knock and injury resistance",
};
