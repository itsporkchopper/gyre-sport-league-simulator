/**
 * Formations as data, TDD section 10.2 (the Sweep) and 10.3 (the named plays).
 *
 * A formation target is a radius and a signed angular offset from the Window
 * heading, positive on the leading edge, so the whole formation rotates with
 * the Keep and the reversed rotation of Turn 2 (law 1.2) needs no data.
 * `validateFormation` asserts the occupancy laws (6.1-6.3) in both directions.
 */

import type { SlotId } from "../team/types";
import type { FormationId } from "./types";

export interface FormationTarget {
	r: number;
	offsetDeg: number;
	mode: "track" | "hold";
	tolDeg?: number;
}

export type Formation = Record<SlotId, FormationTarget>;

const t = (r: number, offsetDeg: number, mode: "track" | "hold" = "track"): FormationTarget => ({ r, offsetDeg, mode });

/** The Sweep in possession (figure 10.1). */
export const SWEEP_ATTACK: Formation = {
	W: t(2.25, 0, "hold"),
	P1: t(6.5, 20, "hold"),
	P2: t(6.5, -20, "hold"),
	S1: t(10, 25, "hold"),
	S2: t(10, -25, "hold"),
	A: t(13, 180),
	R: t(12, 90, "hold"),
};

/** The Sweep defending: Warden inside on the axis, high pivot on the axis, wide pivot on the leading edge. */
export const SWEEP_DEFENCE: Formation = {
	W: t(2.0, 0),
	P1: t(6, 0),
	P2: t(7, 30),
	S1: t(10.5, 25),
	S2: t(10.5, -25),
	A: t(13, 180),
	R: t(11, -60),
};

export const ATTACK_VARIANTS: Record<FormationId, Partial<Formation>> = {
	sweep: {},
	/** Both shooters on the leading side, 3 m apart at 10 m; the anchor becomes the trailing outlet (10.3). */
	doubleShelf: { S1: t(10, 12), S2: t(10, 29), A: t(11, -20) },
	highPivot: { P1: t(5, 0), P2: t(7, 30) },
	wideSweep: { W: t(2.5, 0), P1: t(6.5, 35), P2: t(6.5, -35) },
};

export const DEFENCE_VARIANTS = {
	axis: {} as Partial<Formation>,
	/** Concede the trailing edge, shade the lead (10.4). */
	edgeShade: { P2: t(7, 35), S1: t(9.5, 28), S2: t(11, -15) } as Partial<Formation>,
	/** Two players at the Spout side, just outside the Cinder line so law 6.3 holds (10.3 Spout press). */
	spoutPress: { A: t(8.5, 168), R: t(8.5, 192) } as Partial<Formation>,
} as const;

export type DefenceSetId = keyof typeof DEFENCE_VARIANTS;

export const composeFormation = (base: Formation, ...overrides: Partial<Formation>[]): Formation => {
	const out: Formation = { ...base };
	for (const o of overrides) for (const [k, v] of Object.entries(o) as [SlotId, FormationTarget][]) out[k] = v;
	return out;
};

export interface FormationLaws {
	collarM: number;
	ringM: number;
	cinderM: number;
	cinderOccupancy: number;
}

export const DEFAULT_LAWS: FormationLaws = { collarM: 1.5, ringM: 3.0, cinderM: 8.0, cinderOccupancy: 3 };

/** Throws when a formation would put the team in breach of laws 6.1-6.3 by design. */
export const validateFormation = (f: Partial<Formation>, laws: FormationLaws = DEFAULT_LAWS): void => {
	const targets = Object.values(f);
	if (targets.some((x) => x.r <= laws.collarM)) throw new Error("formation target inside the Collar (law 6.1)");
	if (targets.filter((x) => x.r <= laws.ringM).length > 1) throw new Error("more than one target in the Ring (law 6.2)");
	if (targets.filter((x) => x.r <= laws.cinderM).length > laws.cinderOccupancy)
		throw new Error("more than the occupancy limit inside the Cinder (law 6.3)");
};

/** Drop one slot for a team playing with six (law 10.3 exclusion). */
export const withoutSlot = (f: Formation, slot: SlotId): Formation => {
	const out = { ...f };
	if (slot === "R") out.A = t(12, 150, f.A.mode);
	return out;
};
