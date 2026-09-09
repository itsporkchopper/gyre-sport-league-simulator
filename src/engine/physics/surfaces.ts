/**
 * The venue's solid surfaces against an analytic flight.
 *
 * `constrainFlight` carried these intersections inline and read the ball
 * radius from a module constant while the shot model read the ruleset, so a
 * ruleset that changed the ball priced one aperture and vetoed with another.
 * Here every intersection is a pure function of a segment and the resolved
 * ruleset: the drum exterior (matte, below the Halo), the solid roof, and the
 * coping face, with the over-the-coping judgement made at the actual crossing
 * height (TDD 3.3, 3.8, 4.1). Reflection is the restitution on the normal and
 * a retained share of the tangent (section 5).
 */

import { COPING_HEIGHT_M, KEEP_HALO_HEIGHT_M, KEEP_RADIUS_M, KEEP_ROOF_HEIGHT_M } from "../../geometry/constants";
import type { Vec2 } from "../../geometry/angles";
import type { BallTrajectorySegment } from "../positional/state";
import type { Vec3 } from "./launch";
import { hypot } from "../../geometry/angles";

export type SurfaceKind = "drum" | "roof" | "coping";

export interface SurfaceHit {
	kind: SurfaceKind;
	/** Fraction along the segment, in (0, 1). */
	u: number;
	t: number;
	pos: Vec2;
	height: number;
	/** Outward unit normal of the surface at the contact. */
	normal: Vec3;
	/** A coping contact whose ball bottom clears the top of the wall: dead (3.8). */
	overCoping: boolean;
}

export interface SurfaceRuleset {
	pitchRadiusM: number;
	ballDiameterM: number;
}

const EDGE = 1e-6;

/** Position and height at fraction `u`, with the arithmetic of `sampleTrajectory`, so a hit is the point the film shows. */
const sampleAt = (seg: BallTrajectorySegment, u: number, r: number): { pos: Vec2; height: number } => {
	const duration = Math.max(1e-9, seg.endT - seg.startT);
	const time = seg.startT + u * (seg.endT - seg.startT);
	const t = Math.max(0, Math.min(duration, time - seg.startT));
	const vz = (seg.endHeight - seg.startHeight) / duration + seg.gravity * duration / 2;
	const vx = (seg.to.x - seg.from.x) / duration;
	const vy = (seg.to.y - seg.from.y) / duration;
	return {
		pos: t >= duration - 1e-9 ? { ...seg.to } : { x: seg.from.x + vx * t, y: seg.from.y + vy * t },
		height: Math.max(r, seg.startHeight + vz * t - seg.gravity * t * t / 2),
	};
};

/** Both roots of |from + u d|^2 = radius^2 in ascending order. */
const circleRoots = (seg: BallTrajectorySegment, radius: number): number[] => {
	const dx = seg.to.x - seg.from.x;
	const dy = seg.to.y - seg.from.y;
	const a = dx * dx + dy * dy;
	if (a < 1e-12) return [];
	const b = 2 * (seg.from.x * dx + seg.from.y * dy);
	const c = seg.from.x * seg.from.x + seg.from.y * seg.from.y - radius * radius;
	const disc = b * b - 4 * a * c;
	if (disc < 0) return [];
	const root = Math.sqrt(disc);
	return [(-b - root) / (2 * a), (-b + root) / (2 * a)];
};

const radialDot = (seg: BallTrajectorySegment, u: number): number => {
	const dx = seg.to.x - seg.from.x;
	const dy = seg.to.y - seg.from.y;
	return (seg.from.x + u * dx) * dx + (seg.from.y + u * dy) * dy;
};

/** The first solid surface the segment reaches strictly inside its span, or null. */
export const firstSurfaceHit = (seg: BallTrajectorySegment, rs: SurfaceRuleset): SurfaceHit | null => {
	const r = rs.ballDiameterM / 2;
	let best: { u: number; kind: SurfaceKind } | null = null;
	const consider = (u: number, kind: SurfaceKind): void => {
		if (u <= EDGE || u >= 1 - EDGE) return;
		if (best && u >= best.u) return;
		best = { u, kind };
	};
	for (const u of circleRoots(seg, KEEP_RADIUS_M + r)) {
		if (radialDot(seg, u) >= 0) continue; // moving outward: leaving, not striking
		if (sampleAt(seg, u, r).height - r > KEEP_HALO_HEIGHT_M) continue;
		consider(u, "drum");
	}
	for (const u of circleRoots(seg, rs.pitchRadiusM - r)) {
		if (radialDot(seg, u) <= 0) continue; // moving inward: the ball is already inside the coping
		consider(u, "coping");
	}
	if (seg.gravity > 0) {
		const duration = seg.endT - seg.startT;
		const vz = (seg.endHeight - seg.startHeight) / duration + seg.gravity * duration / 2;
		const disc = vz * vz + 2 * seg.gravity * (seg.startHeight - KEEP_ROOF_HEIGHT_M - r);
		if (disc >= 0) {
			const u = (vz + Math.sqrt(disc)) / seg.gravity / duration;
			const dx = seg.to.x - seg.from.x;
			const dy = seg.to.y - seg.from.y;
			if (hypot(seg.from.x + u * dx, seg.from.y + u * dy) <= KEEP_RADIUS_M + r) consider(u, "roof");
		}
	}
	if (!best) return null;
	const { u, kind } = best as { u: number; kind: SurfaceKind };
	const { pos, height } = sampleAt(seg, u, r);
	const radius = hypot(pos.x, pos.y) || 1;
	const normal: Vec3 = kind === "roof" ? { x: 0, y: 0, z: 1 } : kind === "drum" ? { x: pos.x / radius, y: pos.y / radius, z: 0 } : { x: -pos.x / radius, y: -pos.y / radius, z: 0 };
	return { kind, u, t: seg.startT + u * (seg.endT - seg.startT), pos, height, normal, overCoping: kind === "coping" && height - r > COPING_HEIGHT_M };
};

/** Reflect a velocity off a surface: the normal component reversed and scaled by `corNormal`, the tangential component scaled by `keepTangent`. */
export const reflect = (v: Vec3, normal: Vec3, corNormal: number, keepTangent: number): Vec3 => {
	const dot = v.x * normal.x + v.y * normal.y + v.z * normal.z;
	const nx = dot * normal.x;
	const ny = dot * normal.y;
	const nz = dot * normal.z;
	return {
		x: (v.x - nx) * keepTangent - nx * corNormal,
		y: (v.y - ny) * keepTangent - ny * corNormal,
		z: (v.z - nz) * keepTangent - nz * corNormal,
	};
};
