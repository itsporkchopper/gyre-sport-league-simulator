/**
 * Generation molds.
 *
 * A mold is a signed, roughly zero-sum emphasis over the raw attributes so
 * that archetypes change a player's SHAPE without changing total talent; the
 * `quality` scalar of the generator owns the level. Each mold targets one of
 * the emergent roles of TDD section 10.1 so a generated roster has a natural
 * starter and backup for every slot.
 */

import type { RawKey } from "../attributes/keys";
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

export const MOLDS: readonly Mold[] = [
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
		role: "P",
		weight: 5,
		emphasis: {
			throwTouch: STRONG,
			throwAccuracy: STRONG,
			acceleration: STRONG,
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
		emphasis: { vision: PLUS, decision: PLUS, workRate: PLUS },
		heightBiasCm: 0,
	},
];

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
