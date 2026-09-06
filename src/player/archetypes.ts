/**
 * Generation molds.
 *
 * A mold is a signed, zero-sum emphasis over the raw attributes so that
 * archetypes change a player's SHAPE without changing total talent; the
 * `quality` scalar of the generator owns the level. Each mold targets one of
 * the emergent roles of TDD section 10.1 so a generated roster has a natural
 * starter and backup for every slot.
 *
 * "Zero-sum" was a claim, not a fact: every mold as written summed strictly
 * positive (orbiter +37, utility +30, clock +26, sniper +11), and
 * `generateRatings` adds the emphasis straight onto the 50 base, so mold luck
 * alone was worth up to 26 rating points of level. Draft classes are the
 * exposed case -- `league/draft.ts` passes no archetype, so `pickMold` runs and
 * the prospect's ceiling turned partly on which mold he drew. It is also why
 * the measured `any` centres spanned 51.6-55.1 rather than clustering: an
 * unbalanced mold set was dragging whole attributes off the population centre.
 * They span 50.9-52.5 now.
 *
 * The tables below stay in the readable STRONG/PLUS/MINUS/WEAK vocabulary and
 * `balanceAll` does the arithmetic, so the invariant holds by construction
 * rather than by sums kept by hand in the table.
 */

import { ATTRIBUTE_KEYS, type RawKey } from "../attributes/keys";
import type { Rng } from "../rng/Rng";

export const STRONG = 16;
export const PLUS = 10;
export const MINUS = -9;
export const WEAK = -13;

export type ArchetypeId = "orbiter" | "jabber" | "stopper" | "sniper" | "clock" | "tower" | "blur" | "utility";

export type IntendedRole = "W" | "P" | "S" | "A" | "R" | "any";

export interface Mold {
	id: ArchetypeId;
	role: IntendedRole;
	weight: number;
	emphasis: Partial<Record<RawKey, number>>;
	heightBiasCm: number;
}

const SHAPES: readonly Mold[] = [
	{
		id: "orbiter",
		role: "W",
		weight: 5,
		emphasis: {
			agility: STRONG,
			orbitEndurance: STRONG,
			blocking: STRONG,
			shadowing: PLUS,
			discipline: PLUS,
			throwPower: WEAK,
			groundBall: MINUS,
			speed: MINUS,
		},
		heightBiasCm: -3,
	},
	{
		id: "jabber",
		// The Pivot is half shooting-and-burst and half pressing (ROLE_FIT_WEIGHTS.P
		// puts 0.30 on stripping and interception), and this table had the first
		// half and none of the second. It only reached P on the level the unbalanced
		// emphasis handed it; on shape alone its best role was S. `stripping` and
		// `anticipation` at PLUS are what make it a pivot rather than a short-range
		// shelf shooter -- half the stopper's pressing, so the two stay distinct.
		role: "P",
		weight: 5,
		emphasis: {
			throwTouch: STRONG,
			throwAccuracy: STRONG,
			acceleration: STRONG,
			stripping: PLUS,
			anticipation: PLUS,
			catching: PLUS,
			discipline: PLUS,
			throwPower: WEAK,
			blocking: WEAK,
			groundBall: MINUS,
			speed: MINUS,
			vision: MINUS,
		},
		heightBiasCm: 0,
	},
	{
		id: "stopper",
		role: "P",
		weight: 4,
		emphasis: {
			stripping: STRONG,
			anticipation: STRONG,
			positioning: PLUS,
			aggression: PLUS,
			throwPower: WEAK,
			throwTouch: MINUS,
			vision: MINUS,
		},
		heightBiasCm: 1,
	},
	{
		id: "sniper",
		role: "S",
		weight: 5,
		emphasis: {
			throwPower: STRONG,
			throwAccuracy: STRONG,
			windowReading: PLUS,
			stripping: WEAK,
			agility: MINUS,
			groundBall: MINUS,
		},
		heightBiasCm: 1,
	},
	{
		id: "clock",
		role: "S",
		weight: 3,
		emphasis: {
			windowReading: STRONG,
			composure: STRONG,
			throwAccuracy: PLUS,
			decision: PLUS,
			throwPower: -4,
			stripping: WEAK,
			orbitEndurance: MINUS,
		},
		heightBiasCm: 0,
	},
	{
		id: "tower",
		role: "A",
		weight: 5,
		emphasis: {
			groundBall: STRONG,
			strength: STRONG,
			anticipation: PLUS,
			throwPower: PLUS,
			agility: WEAK,
			orbitEndurance: WEAK,
			throwTouch: MINUS,
		},
		heightBiasCm: 7,
	},
	{
		id: "blur",
		role: "R",
		weight: 5,
		emphasis: {
			speed: STRONG,
			acceleration: STRONG,
			wallPass: PLUS,
			ballSecurity: PLUS,
			blocking: WEAK,
			throwPower: MINUS,
			strength: MINUS,
		},
		heightBiasCm: -2,
	},
	{
		id: "utility",
		role: "any",
		weight: 4,
		// The generalist. Written all-positive, and it was the extreme case: three
		// PLUSes and nothing to pay for them, so "no strong shape" read as "quietly
		// better". `balance` below is what makes it pay.
		emphasis: { vision: PLUS, decision: PLUS, workRate: PLUS },
		heightBiasCm: 0,
	},
];

/**
 * Two invariants have to hold at once, and they pull against each other.
 *
 * 1. Every MOLD sums to zero across the attributes, so archetype choice moves
 *    shape and not level. Without it, mold luck was worth up to 26 rating
 *    points and a draft prospect's ceiling turned on which mold he drew.
 * 2. Every ATTRIBUTE sums to zero across the molds, weighted by how often each
 *    is drawn, so the population still centres at 50 per attribute
 *    (`SKILL_MEAN`). Balancing only the rows breaks this: `throwPower` is WEAK
 *    or MINUS in five of the eight tables and PLUS in one, so row-centring
 *    alone drove its population mean 6.5 points below 50.
 *
 * Additive double-centring gives both exactly:
 *   e'[m][k] = e[m][k] - rowMean[m] - colMean[k] + grandMean
 * It subtracts only constants per mold and per attribute, so it preserves every
 * relative ordering the tables above express -- within a mold and within an
 * attribute -- while making the two sums vanish. The cost is that the result is
 * dense: a mold carries a small term on attributes its table never named. That
 * is the correct reading, not a side effect. If the mold set as a whole
 * deprecates an attribute, then relative to the population average every
 * archetype is a little better at it than its own row admits.
 *
 * `heightBiasCm` is deliberately NOT balanced. Height is a measurement, not a
 * rating; a tower should be taller than a blur, and it reaches ratings only
 * through the `frame` composite, where being big is the point.
 */
const balanceAll = (shapes: readonly Mold[]): Mold[] => {
	const K = ATTRIBUTE_KEYS.length;
	const W = shapes.reduce((acc, m) => acc + m.weight, 0);
	const rowMean = shapes.map((m) => ATTRIBUTE_KEYS.reduce((acc, k) => acc + (m.emphasis[k] ?? 0), 0) / K);
	const grand = shapes.reduce((acc, m, i) => acc + m.weight * rowMean[i]!, 0) / W;
	const colMean = {} as Record<RawKey, number>;
	for (const k of ATTRIBUTE_KEYS) colMean[k] = shapes.reduce((acc, m) => acc + m.weight * (m.emphasis[k] ?? 0), 0) / W;
	return shapes.map((m, i) => {
		const emphasis = {} as Record<RawKey, number>;
		for (const k of ATTRIBUTE_KEYS) emphasis[k] = (m.emphasis[k] ?? 0) - rowMean[i]! - colMean[k] + grand;
		return { ...m, emphasis };
	});
};

/** The molds as the generator sees them: zero-sum by mold and by attribute. */
export const MOLDS: readonly Mold[] = balanceAll(SHAPES);

export const moldOf = (id: ArchetypeId): Mold => {
	const m = MOLDS.find((x) => x.id === id);
	if (!m) throw new Error(`Unknown archetype ${id}`);
	return m;
};

export const pickMold = (rng: Rng): Mold =>
	rng.weightedPick(
		MOLDS,
		MOLDS.map((m) => m.weight),
	);
