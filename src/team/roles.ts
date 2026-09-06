/**
 * Role fit, lineup assignment and the depth chart.
 *
 * The laws define no positions (TDD section 6); the roles here are the ones
 * section 10.1 says emerge. Fit is a weighted mean of the derived attributes
 * each role leans on; assignment is regret-greedy over the seven slots so a
 * player whose second-best role is far worse than their best is placed first.
 * Everything here is deterministic and RNG-free, with ties broken by id.
 */

import { centerOf } from "../attributes/centers";
import type { GyreAttributeKey, GyreAttributes } from "../attributes/derive";
import { ROLES, SLOT_IDS, SLOT_ROLE, type DepthChart, type Lineup, type Role, type SlotId } from "./types";

export const ROLE_FIT_WEIGHTS: Record<Role, Partial<Record<GyreAttributeKey, number>>> = {
	W: { lateral: 0.25, orbitStamina: 0.2, blockTiming: 0.2, reach: 0.15, shadowing: 0.1, discipline: 0.1 },
	P: { jabShot: 0.25, acceleration: 0.15, stripping: 0.15, interception: 0.15, shadowing: 0.1, discipline: 0.1, catching: 0.1 },
	S: { lobShot: 0.35, windowTiming: 0.25, quickRelease: 0.15, catching: 0.1, shadowing: 0.1, composure: 0.05 },
	// `strength` at 0.30, not 0.20 height + 0.10 strength: both derived keys read
	// `frame` (0.6 heightZ + 0.4 strength), so the Anchor weighted one number twice
	// under two names. Folding them is exactly value-preserving.
	A: { groundBall: 0.25, spoutRead: 0.2, passAccuracy: 0.15, strength: 0.3, vision: 0.1 },
	R: { speed: 0.25, acceleration: 0.15, wallPass: 0.15, security: 0.15, vision: 0.1, stamina: 0.1, decision: 0.1 },
};

export const roleFit = (a: GyreAttributes, role: Role): number => {
	let sum = 0;
	let wsum = 0;
	for (const [k, w] of Object.entries(ROLE_FIT_WEIGHTS[role]) as [GyreAttributeKey, number][]) {
		sum += a[k] * w;
		wsum += w;
	}
	return sum / wsum;
};

export const roleFits = (a: GyreAttributes): Record<Role, number> => ({
	W: roleFit(a, "W"),
	P: roleFit(a, "P"),
	S: roleFit(a, "S"),
	A: roleFit(a, "A"),
	R: roleFit(a, "R"),
});

export type FitAdjust = (playerId: string, role: Role, fit: number) => number;

/**
 * Regret-greedy assignment of players to the seven slots. `adjust` lets the
 * closing-seven builder tilt fit by situation.
 */
export const assignLineup = (
	players: ReadonlyArray<{ id: string; attrs: GyreAttributes }>,
	adjust?: FitAdjust,
): Lineup => {
	if (players.length < 7) throw new Error(`assignLineup needs at least 7 players, got ${players.length}`);
	const open = new Set<SlotId>(SLOT_IDS);
	const pool = [...players].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
	const fitOf = (p: { id: string; attrs: GyreAttributes }, role: Role): number => {
		const f = roleFit(p.attrs, role);
		return adjust ? adjust(p.id, role, f) : f;
	};
	const slots = {} as Record<SlotId, string>;
	while (open.size > 0) {
		let best: { player: (typeof pool)[number]; slot: SlotId; score: number } | null = null;
		for (const p of pool) {
			// DISTINCT roles: SLOT_ROLE sends P1 and P2 to "P" and S1 and S2 to "S",
			// so mapping the open slots left duplicates in the list and the top two
			// fits were routinely the SAME role's identical number -- regret zero,
			// and the regret-greedy step silently became plain greedy for exactly
			// the P and S specialists it exists to place first (42% of players).
			const openRoles = [...new Set([...open].map((s) => SLOT_ROLE[s]))];
			const fits = openRoles.map((r) => fitOf(p, r)).sort((a, b) => b - a);
			const top = fits[0] ?? 0;
			const second = fits[1] ?? top;
			const regret = top - second;
			for (const s of open) {
				const f = fitOf(p, SLOT_ROLE[s]);
				const score = f + 0.5 * regret;
				if (!best || score > best.score + 1e-9) best = { player: p, slot: s, score };
			}
		}
		if (!best) break;
		slots[best.slot] = best.player.id;
		open.delete(best.slot);
		pool.splice(pool.indexOf(best.player), 1);
	}
	return { slots, bandHolder: slots.W };
};

export const lineupIds = (l: Lineup): string[] => SLOT_IDS.map((s) => l.slots[s]);

/** Seconds of play a starter is planned for across three 15-minute Turns. */
export const STARTER_TARGET_SEC = 32 * 60;
export const WARDEN_TARGET_SEC = 26 * 60;

export const buildDepthChart = (players: ReadonlyArray<{ id: string; attrs: GyreAttributes }>): DepthChart => {
	const starters = assignLineup(players);
	const startIds = new Set(lineupIds(starters));
	const byRole = {} as Record<Role, string[]>;
	for (const role of ROLES) {
		byRole[role] = [...players]
			.sort((a, b) => roleFit(b.attrs, role) - roleFit(a.attrs, role) || (a.id < b.id ? -1 : 1))
			.map((p) => p.id);
	}
	const bench = players.filter((p) => !startIds.has(p.id)).map((p) => p.id);
	const stillShotOrder = [...players]
		.sort((a, b) => b.attrs.stillShot - a.attrs.stillShot || b.attrs.composure - a.attrs.composure || (a.id < b.id ? -1 : 1))
		.slice(0, 3)
		.map((p) => p.id);
	const attrsOf = new Map(players.map((p) => [p.id, p.attrs]));
	// Mean-zero against the MEASURED centres, not 50 (invariant 8): every derived
	// centre sits between 51.6 and 55.1, so a literal 50 handed the average player
	// a standing bonus in both closing sevens.
	const leading = assignLineup(players, (id, _role, fit) => {
		const a = attrsOf.get(id)!;
		return fit + 0.15 * ((a.discipline - centerOf("discipline") + (a.shadowing - centerOf("shadowing"))) / 2);
	});
	const trailing = assignLineup(players, (id, _role, fit) => {
		const a = attrsOf.get(id)!;
		return fit + 0.15 * (a.lobShot - centerOf("lobShot"));
	});
	const minutesTarget: Record<string, number> = {};
	const benchShare = bench.length > 0 ? (7 * 45 * 60 - 6 * STARTER_TARGET_SEC - WARDEN_TARGET_SEC) / bench.length : 0;
	for (const p of players) {
		if (p.id === starters.bandHolder) minutesTarget[p.id] = WARDEN_TARGET_SEC;
		else if (startIds.has(p.id)) minutesTarget[p.id] = STARTER_TARGET_SEC;
		else minutesTarget[p.id] = benchShare;
	}
	return { starters, byRole, bench, stillShotOrder, closingSeven: { leading, trailing }, minutesTarget };
};
