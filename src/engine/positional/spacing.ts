/**
 * Spacing: where an off-ball attacker stands, given who else is there.
 *
 * Before this module every attacker who was not the carrier, a chaser, a
 * receiver on a flight or a marked shooter cutting on the rush walked to a
 * fixed polar point and stood on it whoever else was standing there. Nobody
 * moved to open a passing lane from the carrier, nobody gave a crowded
 * teammate room, and the disc separation in the integrator settled the
 * argument a tick at a time. Here a player chooses among five points along
 * his arc, valued by the pull of the formation, the room around him, a clear
 * lane from the ball and the nearest opponent. RNG-free; the crowding and
 * lane weights swing on laneReading and vision and are the base weights at
 * the measured role centres.
 */

import { centerOf, type CenterRole } from "../../attributes/centers";
import { clamp, z50 } from "../../attributes/scale";
import { bearingFromOffset, type Polar, type RotationDir, hypot } from "../../geometry/angles";
import {
	FORMATION_PULL,
	LANE_SWING,
	LANE_W,
	LANE_WIDTH_M,
	MARK_AVOID,
	MARK_RANGE_M,
	SPACING_HYSTERESIS,
	SPACING_M,
	SPACING_SWING,
	SPACING_W,
} from "./constants";
import { dist, vecOf, type Vec2 } from "./state";
import { laneClearsKeep } from "./values";

/**
 * A chosen point along the arc, and whether it is the one the athlete was already
 * running. The hysteresis below is the only thing that knows, and it used to throw the
 * answer away: `movement.ts` then stamped a fresh instant on every evaluation, so the
 * record said when a point was last reconsidered and not when it was last committed to,
 * and the presentation had nothing to tell a break from a stride (`live.ts`).
 */
export interface ArcChoice {
	at: Polar;
	/** True when the hysteresis kept the current point: nothing was committed here. */
	held: boolean;
}

export interface SpacingInput {
	formation: Polar;
	/** The point currently being run, if any: kept unless another is clearly better. */
	current: Polar | null;
	tolDeg: number;
	dir: RotationDir;
	/** Where the ball is when a teammate holds it; null when there is no lane to keep. */
	carrier: Vec2 | null;
	/** The other attackers, at the points they are running to. */
	teammates: readonly Vec2[];
	opponents: readonly Vec2[];
	laneReading: number;
	vision: number;
	role: CenterRole;
}

/** An opponent within LANE_WIDTH_M of the segment, between its ends, is a hand in the lane. */
export const laneOccluded = (from: Vec2, to: Vec2, opponents: readonly Vec2[]): boolean => {
	if (!laneClearsKeep(from, to)) return true;
	const dx = to.x - from.x;
	const dy = to.y - from.y;
	const len2 = dx * dx + dy * dy;
	if (len2 < 1e-9) return false;
	for (const o of opponents) {
		const along = ((o.x - from.x) * dx + (o.y - from.y) * dy) / len2;
		if (along <= 0 || along >= 1) continue;
		const px = from.x + along * dx;
		const py = from.y + along * dy;
		if (hypot(o.x - px, o.y - py) < LANE_WIDTH_M) return true;
	}
	return false;
};

const crowding = (at: Vec2, teammates: readonly Vec2[]): number => {
	let sum = 0;
	for (const t of teammates) {
		const short = 1 - dist(at, t) / SPACING_M;
		if (short > 0) sum += short * short;
	}
	return sum;
};

const nearestOf = (at: Vec2, bodies: readonly Vec2[]): number => {
	let best = Number.POSITIVE_INFINITY;
	for (const b of bodies) best = Math.min(best, dist(at, b));
	return best;
};

/** The value of standing at `p`, `delta` degrees off the formation point. Higher is better; the formation point with nobody near it scores zero. */
export const spacingScore = (i: SpacingInput, p: Polar, delta: number): number => {
	const at = vecOf(p);
	const wSpace = SPACING_W * (1 + SPACING_SWING * z50(i.laneReading, centerOf("laneReading", i.role)));
	const wLane = LANE_W * (1 + LANE_SWING * z50(i.vision, centerOf("vision", i.role)));
	const pull = i.tolDeg > 0 ? FORMATION_PULL * (delta / i.tolDeg) ** 2 : 0;
	const lane = i.carrier && laneOccluded(i.carrier, at, i.opponents) ? 1 : 0;
	const marked = MARK_AVOID * Math.max(0, 1 - nearestOf(at, i.opponents) / MARK_RANGE_M);
	return -pull - wSpace * crowding(at, i.teammates) - wLane * lane - marked;
};

/** Five points along the arc: the formation point and half and full tolerance either way. */
export const spacingCandidates = (formation: Polar, tolDeg: number, dir: RotationDir): { p: Polar; delta: number }[] =>
	[0, tolDeg / 2, -tolDeg / 2, tolDeg, -tolDeg].map((delta) => ({
		p: { r: formation.r, bearing: bearingFromOffset(formation.bearing, dir, delta) },
		delta,
	}));

/** The point an off-ball attacker runs to; ties fall to the formation point, then the earlier candidate. */
export const chooseSpacing = (i: SpacingInput): ArcChoice => {
	const candidates = spacingCandidates(i.formation, clamp(i.tolDeg, 0, 90), i.dir);
	let best = candidates[0]!;
	let bestValue = spacingScore(i, best.p, best.delta);
	for (let k = 1; k < candidates.length; k++) {
		const c = candidates[k]!;
		const v = spacingScore(i, c.p, c.delta);
		if (v > bestValue) {
			best = c;
			bestValue = v;
		}
	}
	if (i.current) {
		const held = candidates.find((c) => Math.abs(c.p.bearing - i.current!.bearing) < 1e-6 && Math.abs(c.p.r - i.current!.r) < 1e-6);
		if (held && bestValue - spacingScore(i, held.p, held.delta) <= SPACING_HYSTERESIS) return { at: held.p, held: true };
	}
	return { at: best.p, held: false };
};
