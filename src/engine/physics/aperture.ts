/**
 * The rotating aperture against an analytic flight, one tick at a time.
 *
 * `canEnterWindow` judged a whole flight against one heading supplied by the
 * caller and read the Window from module constants. The loop now asks, for
 * the part of a segment that this tick covers, whether the ball reaches the
 * drum face and, if it does, what the Window looks like at that instant:
 * the heading is evaluated at the crossing time, so a ball in the air while
 * the Keep turns is judged against where the opening actually is (TDD 8.3).
 * Every dimension comes from the resolved ruleset, so a ruleset that changes
 * the aperture prices and resolves with the same one.
 */

import { toVec, hypot } from "../../geometry/angles";
import { KEEP_RADIUS_M, WINDOW_HEIGHT_M, WINDOW_SILL_M } from "../../geometry/constants";
import type { BallTrajectorySegment } from "../positional/state";

export interface ApertureRuleset {
	windowWidthM: number;
	throatDepthM: number;
	ballDiameterM: number;
}

export type Crossing =
	/** The whole ball passes the Window plane and the Throat: a score (4.1). */
	| { kind: "score"; t: number; entryHeading: number; lateralM: number; heightM: number }
	/** Part of the ball overlaps the opening but it cannot fit: it clips the Throat wall and rebounds dead. */
	| { kind: "throat"; t: number; entryHeading: number; lateralM: number; heightM: number }
	/** The ball reaches the drum face outside the opening. */
	| { kind: "drum"; t: number; entryHeading: number; lateralM: number; heightM: number }
	| null;

const EDGE = 1e-9;

/**
 * The first inward arrival at the drum face on `seg` within (t0, t1], judged
 * against the Window at the heading it has at that instant. Null when the
 * ball does not reach the face in the interval or is moving away from it.
 */
export const windowCrossing = (seg: BallTrajectorySegment, t0: number, t1: number, headingAtT: (t: number) => number, rs: ApertureRuleset): Crossing => {
	const r = rs.ballDiameterM / 2;
	const duration = seg.endT - seg.startT;
	if (duration <= 0) return null;
	const dx = seg.to.x - seg.from.x;
	const dy = seg.to.y - seg.from.y;
	const a = dx * dx + dy * dy;
	if (a < 1e-12) return null;
	const radius = KEEP_RADIUS_M + r;
	const b = 2 * (seg.from.x * dx + seg.from.y * dy);
	const c = seg.from.x * seg.from.x + seg.from.y * seg.from.y - radius * radius;
	const disc = b * b - 4 * a * c;
	if (disc < 0) return null;
	// The inward crossing is the smaller root; the larger is where the ball would leave the cylinder.
	const u = (-b - Math.sqrt(disc)) / (2 * a);
	const t = seg.startT + u * duration;
	if (u < 0 || u > 1 + EDGE || t <= t0 || t > t1 + EDGE) return null;
	const px = seg.from.x + u * dx;
	const py = seg.from.y + u * dy;
	if (px * dx + py * dy >= 0) return null;
	const heading = headingAtT(t);
	const normal = toVec({ r: 1, bearing: heading });
	const tangent = { x: normal.y, y: -normal.x };
	const vx = dx / duration;
	const vy = dy / duration;
	const vn = vx * normal.x + vy * normal.y;
	const vz = (seg.endHeight - seg.startHeight) / duration + seg.gravity * duration / 2;
	const elapsed = u * duration;
	const heightHere = seg.startHeight + vz * elapsed - seg.gravity * elapsed * elapsed / 2;
	const lateralHere = px * tangent.x + py * tangent.y;
	const drum = { kind: "drum" as const, t, entryHeading: heading, lateralM: lateralHere, heightM: heightHere };
	if (vn >= 0) return drum;
	const fromN = seg.from.x * normal.x + seg.from.y * normal.y;
	if (fromN <= KEEP_RADIUS_M + r) return drum;
	// Vertical acceptance is checked at the plane and at the Throat depth (8.4: generous, but a sill is a sill).
	for (const depth of [0, rs.throatDepthM]) {
		const time = (KEEP_RADIUS_M - depth - fromN) / vn;
		if (time < 0) return drum;
		const height = seg.startHeight + vz * time - seg.gravity * time * time / 2;
		if (height - r < WINDOW_SILL_M || height + r > WINDOW_SILL_M + WINDOW_HEIGHT_M) return drum;
	}
	// Lateral acceptance is TDD 8.1: seen along the travel direction the Throat is a slot of width
	// w cos(alpha) - t sin(alpha) centred on the Throat axis, and the ball must fit inside it.
	const speed = hypot(vx, vy);
	const ux = vx / speed;
	const uy = vy / speed;
	const cosA = -(ux * normal.x + uy * normal.y);
	const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));
	const clear = rs.windowWidthM * cosA - rs.throatDepthM * sinA;
	if (clear <= 0) return drum;
	const centreDepth = KEEP_RADIUS_M - rs.throatDepthM / 2;
	const cx = normal.x * centreDepth;
	const cy = normal.y * centreDepth;
	const offAxis = Math.abs((px - cx) * uy - (py - cy) * ux);
	if (offAxis + r <= clear / 2 + 1e-9) return { kind: "score", t, entryHeading: heading, lateralM: lateralHere, heightM: heightHere };
	if (offAxis - clear / 2 < r) return { kind: "throat", t, entryHeading: heading, lateralM: lateralHere, heightM: heightHere };
	return drum;
};
