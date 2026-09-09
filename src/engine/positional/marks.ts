/**
 * Marking as a read, not a reflex.
 *
 * Before this module a marker stood goal-side of where his man stood now,
 * every marker was assigned slot for slot, and an attacker never moved to
 * shake him. The TDD's reason the Trail works, "defenders naturally drift
 * toward where the Window is going" (10.3), was not modelled. Here a marker
 * believes his mark is where a shadower of his quality would expect (drift
 * to the lead, lead or lag on the man's motion), the coach assigns markers
 * to threats, and a marked shooter chooses a cut along the arc timed to the
 * eleven-second window. Everything is RNG-free; the drift and the timing
 * error are the identity at the measured centres.
 */

import { centerOf } from "../../attributes/centers";
import { clamp, z50 } from "../../attributes/scale";
import { bearingFromOffset, offsetFromHeading, type Polar, type RotationDir } from "../../geometry/angles";
import { timeUntilOpen } from "../../geometry/window";
import type { SlotId } from "../../team/types";
import type { Side } from "../events";
import {
	CUT_DEG,
	CUT_EARLY_SEC,
	CUT_HYSTERESIS,
	CUT_TRIGGER_M,
	EXPLOIT_THREAT,
	HOT_THREAT_GAIN,
	MARK_DRIFT_DEG,
	MARK_DRIFT_OUTSIDE,
	MARK_DRIFT_SWING,
	MARK_LEAD_SEC,
	MARK_MISMATCH_COST,
	MARK_STANDOFF,
} from "./constants";
import type { ArcChoice } from "./spacing";
import { dist, otherSide, player, polarOf, vecOf, type MatchState, type PlayerLive, type Vec2 } from "./state";
import { openness } from "./values";

/** Where a marker of `shadowing` believes a mark is: led or lagged on its motion, drifted toward the leading edge. */
export const believedPosition = (
	mark: { pos: Vec2; vel: Vec2 },
	shadowing: number,
	heading: number,
	dir: RotationDir,
	practicalHalfAngleDeg: number,
): Vec2 => {
	const z = z50(shadowing, centerOf("shadowing"));
	const lead = MARK_LEAD_SEC * z;
	const pos = { x: mark.pos.x + mark.vel.x * lead, y: mark.pos.y + mark.vel.y * lead };
	const pol = polarOf(pos);
	const offset = offsetFromHeading(pol.bearing, heading, dir);
	const trailingHalf = offset < 0 && offset >= -practicalHalfAngleDeg;
	const drift = Math.max(0, MARK_DRIFT_DEG * (trailingHalf ? 1 : MARK_DRIFT_OUTSIDE) * (1 - MARK_DRIFT_SWING * z));
	return vecOf({ r: pol.r, bearing: bearingFromOffset(pol.bearing, dir, drift) });
};

export interface CutInput {
	formation: Polar;
	/** The cut currently being run, if any: it is kept unless another is clearly better. */
	current: Polar | null;
	/** The nearest marker, or null when unmarked. */
	marker: Vec2 | null;
	heading: number;
	dir: RotationDir;
	rs: { practicalHalfAngleDeg: number; rotationDegPerSec: number; cinderRadiusM: number };
	windowTiming: number;
	tolDeg: number;
	/** Bonus on the cuts when the coach wants this shooter attacked through (the exploit target). */
	exploitBonus: number;
}

const separation = (marker: Vec2 | null, at: Vec2): number => {
	if (!marker) return 1;
	const range = MARK_STANDOFF + CUT_TRIGGER_M;
	return 0.4 + 0.6 * clamp(dist(marker, at) / range, 0, 1);
};

/**
 * The target a marked shooter runs to: the formation target or a cut of
 * CUT_DEG either way along the arc, valued by points, openness at the time
 * he believes the cone arrives, and separation from his marker. The answer
 * carries whether the hysteresis kept the point he was already running, which
 * is the difference between a break and a stride.
 */
export const chooseCut = (i: CutInput): ArcChoice => {
	if (!i.marker) return { at: i.formation, held: false };
	const timingError = (CUT_EARLY_SEC * (centerOf("windowTiming", "S") - i.windowTiming)) / 100;
	const pts = i.formation.r > i.rs.cinderRadiusM ? 2 : 1;
	const value = (p: Polar, bonus: number): number => {
		const at = vecOf(p);
		const tOpen = timeUntilOpen(p.bearing, i.heading, i.dir, i.rs.practicalHalfAngleDeg, i.rs.rotationDegPerSec);
		return pts * openness(Math.max(0, tOpen - timingError)) * separation(i.marker, at) + bonus;
	};
	const cutDeg = Math.min(CUT_DEG, i.tolDeg);
	const candidates: Polar[] = [
		i.formation,
		{ r: i.formation.r, bearing: bearingFromOffset(i.formation.bearing, i.dir, cutDeg) },
		{ r: i.formation.r, bearing: bearingFromOffset(i.formation.bearing, i.dir, -cutDeg) },
	];
	let best = candidates[0]!;
	let bestValue = value(best, 0);
	for (let k = 1; k < candidates.length; k++) {
		const v = value(candidates[k]!, i.exploitBonus);
		if (v > bestValue) {
			best = candidates[k]!;
			bestValue = v;
		}
	}
	if (i.current) {
		const held = candidates.find((c) => Math.abs(c.bearing - i.current!.bearing) < 1e-6 && Math.abs(c.r - i.current!.r) < 1e-6);
		if (held && bestValue - value(held, held === candidates[0] ? 0 : i.exploitBonus) <= CUT_HYSTERESIS) return { at: held, held: true };
	}
	return { at: best, held: false };
};

/** Defensive slots that mark a man, and the attacking slots they choose among. */
export const MARKING_SLOTS: readonly SlotId[] = ["S1", "S2", "P2"];
export const MARKED_SLOTS: readonly SlotId[] = ["S1", "S2", "R"];

const PERMUTATIONS: readonly (readonly number[])[] = [
	[0, 1, 2],
	[0, 2, 1],
	[1, 0, 2],
	[1, 2, 0],
	[2, 0, 1],
	[2, 1, 0],
];

/**
 * Assign the marking slots to the opponent's shooters and Runner: the best
 * shadower takes the biggest threat, shooters mark shooters unless the
 * threat says otherwise. Pure; ties fall to the first permutation.
 */
export const assignMarks = (state: MatchState, side: Side, exploitSlot: SlotId | null = null): Partial<Record<SlotId, string>> => {
	const team = state.teams[side];
	const opp = state.teams[otherSide(side)];
	const markers = MARKING_SLOTS.map((slot) => {
		const id = team.slots[slot];
		const p = id ? player(state, id) : null;
		return p && p.onPitch ? { slot, p } : null;
	});
	const marks = MARKED_SLOTS.map((slot) => {
		const id = opp.slots[slot];
		const p = id ? player(state, id) : null;
		if (!p || !p.onPitch) return null;
		const heat = team.intel ? Math.max(0, team.intel.hot.get(p.id) ?? 0) : 0;
		const threat = p.attrs.lobShot + HOT_THREAT_GAIN * heat + (exploitSlot === slot ? EXPLOIT_THREAT : 0);
		return { slot, p, threat };
	});
	let best: { cost: number; perm: readonly number[] } | null = null;
	for (const perm of PERMUTATIONS) {
		let cost = 0;
		for (let d = 0; d < markers.length; d++) {
			const marker = markers[d];
			const mark = marks[perm[d]!];
			if (!marker || !mark) continue;
			const mismatch = (marker.slot === "P2") !== (mark.slot === "R") ? MARK_MISMATCH_COST : 0;
			cost += mark.threat * (1 - marker.p.attrs.shadowing / 100) + mismatch;
		}
		if (!best || cost < best.cost) best = { cost, perm };
	}
	const out: Partial<Record<SlotId, string>> = {};
	if (!best) return out;
	for (let d = 0; d < markers.length; d++) {
		const marker = markers[d];
		const mark = marks[best.perm[d]!];
		if (marker && mark) out[marker.slot] = mark.p.id;
	}
	return out;
};

/** Recompute a side's marks from the current lineups, the hot hand and the coach's exploit target. */
export const refreshMarks = (state: MatchState, side: Side): void => {
	const team = state.teams[side];
	const opp = state.teams[otherSide(side)];
	const marks = assignMarks(state, side, team.exploitSlot);
	// The coach's own assignments win where he made them.
	for (const [slot, oppSlot] of Object.entries(team.planMarks) as [SlotId, SlotId][]) {
		const id = opp.slots[oppSlot];
		if (id && player(state, id).onPitch) marks[slot] = id;
	}
	team.marks = marks;
};

/** The defender of `side` currently marking `playerId`, if any. */
export const markerOf = (state: MatchState, side: Side, playerId: string): PlayerLive | null => {
	const team = state.teams[side];
	for (const [slot, id] of Object.entries(team.marks) as [SlotId, string][]) {
		if (id !== playerId) continue;
		const marker = team.slots[slot];
		if (!marker) return null;
		const p = player(state, marker);
		return p.onPitch ? p : null;
	}
	return null;
};
