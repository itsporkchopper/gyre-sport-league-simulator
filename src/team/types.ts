import type { GyreAttributes } from "../attributes/derive";
import type { Player } from "../player/types";

/** Emergent roles, TDD section 10.1. */
export type Role = "W" | "P" | "S" | "A" | "R";
export type SlotId = "W" | "P1" | "P2" | "S1" | "S2" | "A" | "R";

export const SLOT_IDS: readonly SlotId[] = ["W", "P1", "P2", "S1", "S2", "A", "R"];

export const SLOT_ROLE: Record<SlotId, Role> = { W: "W", P1: "P", P2: "P", S1: "S", S2: "S", A: "A", R: "R" };

export const ROLES: readonly Role[] = ["W", "P", "S", "A", "R"];

export interface Lineup {
	slots: Record<SlotId, string>;
	/** The player wearing the Warden bands at the Spin (laws 5.2, 5.3). */
	bandHolder: string;
}

export interface DepthChart {
	starters: Lineup;
	/** Every rostered player sorted by fit for each role, best first. */
	byRole: Record<Role, string[]>;
	bench: string[];
	/** Three nominees for the Still Shot shootout (law 1.4). */
	stillShotOrder: string[];
	closingSeven: { leading: Lineup; trailing: Lineup };
	/** Target seconds of play across the 45-minute match. */
	minutesTarget: Record<string, number>;
}

export interface Team {
	id: string;
	name: string;
	abbrev: string;
	players: Player[];
	/** Derived attributes per player, computed once at generation (no modifiers). */
	attrs: Record<string, GyreAttributes>;
	depthChart: DepthChart;
	/** Talent mean used to generate the roster. */
	quality: number;
}
