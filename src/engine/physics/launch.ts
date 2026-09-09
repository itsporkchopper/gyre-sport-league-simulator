/**
 * Launch solve and perturbation.
 *
 * Before this module a flight was built backwards from an outcome already
 * drawn: the engine chose "score" or "miss_wide" and then laid a segment to a
 * point that matched. Here a thrower chooses a target and a speed, the
 * ballistic solve gives the velocity that would hit it, and the execution
 * error (yaw, pitch, speed) is applied to that velocity. Where the ball goes
 * is then a consequence, read by the aperture, the surfaces and the hands.
 * Gravity-only: the TDD 8.3 speed table already absorbs drag, and analytic
 * segments stay sampleable for the film without new draws.
 */

import type { Vec2 } from "../../geometry/angles";
import type { BallTrajectorySegment } from "../positional/state";
import { BALL_GRAVITY } from "../positional/constants";
import { hypot } from "../../geometry/angles";

export interface Vec3 {
	x: number;
	y: number;
	z: number;
}

export interface LaunchErrorSample {
	/** Radians about the vertical, positive to the right of the aim. */
	yaw: number;
	/** Radians of extra elevation. */
	pitch: number;
	/** Fractional speed error: the ball leaves at speed times (1 + speedFrac). */
	speedFrac: number;
}

/**
 * The initial velocity that carries the ball from `from` at height `fromZ`
 * through `to` at height `toZ` at speed `speed`: the flat (lower) of the two
 * ballistic solutions, a jab up close and a shallow lob from range. Null when
 * the speed cannot reach the point.
 */
export const solveLaunch = (from: Vec2, fromZ: number, to: Vec2, toZ: number, speed: number, gravity: number = BALL_GRAVITY): Vec3 | null => {
	const dx = to.x - from.x;
	const dy = to.y - from.y;
	const d = hypot(dx, dy);
	if (d < 1e-9 || speed <= 0) return null;
	const dz = toZ - fromZ;
	const v2 = speed * speed;
	const disc = v2 * v2 - gravity * (gravity * d * d + 2 * dz * v2);
	if (disc < 0) return null;
	const tanTheta = (v2 - Math.sqrt(disc)) / (gravity * d);
	const theta = Math.atan(tanTheta);
	const horizontal = speed * Math.cos(theta);
	return { x: (dx / d) * horizontal, y: (dy / d) * horizontal, z: speed * Math.sin(theta) };
};

/** Apply an execution error to a launch velocity: yaw about the vertical (clockwise positive, the bearing convention), pitch about the horizontal normal, then the speed scale. A zero error returns the velocity bit for bit. */
export const perturbLaunch = (v: Vec3, err: LaunchErrorSample): Vec3 => {
	if (err.yaw === 0 && err.pitch === 0 && err.speedFrac === 0) return { ...v };
	const horizontal = hypot(v.x, v.y);
	const speed = hypot(horizontal, v.z);
	if (speed < 1e-12) return { ...v };
	const heading = Math.atan2(v.x, v.y) + err.yaw;
	const elevation = Math.atan2(v.z, horizontal) + err.pitch;
	const scaled = speed * (1 + err.speedFrac);
	const flat = scaled * Math.cos(elevation);
	return { x: Math.sin(heading) * flat, y: Math.cos(heading) * flat, z: scaled * Math.sin(elevation) };
};

/** The gravity-only segment a velocity produces from `from` at `fromZ`, running from `startT` to `endT`. */
export const segmentFromVelocity = (from: Vec2, fromZ: number, v: Vec3, startT: number, endT: number, gravity: number = BALL_GRAVITY): BallTrajectorySegment => {
	const duration = Math.max(1e-9, endT - startT);
	return {
		from: { ...from },
		to: { x: from.x + v.x * duration, y: from.y + v.y * duration },
		startT,
		endT,
		startHeight: fromZ,
		endHeight: fromZ + v.z * duration - gravity * duration * duration / 2,
		gravity,
	};
};

/** Seconds until a ball launched at height `fromZ` with vertical speed `vz` descends through height `z`, or null if the arc never reaches it. */
export const timeToHeight = (fromZ: number, vz: number, z: number, gravity: number = BALL_GRAVITY): number | null => {
	const disc = vz * vz + 2 * gravity * (fromZ - z);
	if (disc < 0) return null;
	const t = (vz + Math.sqrt(disc)) / gravity;
	return t >= 0 ? t : null;
};

/** A level throw toward `to` at `speed`: the fallback when no ballistic solution reaches the target. */
export const flatThrow = (from: Vec2, to: Vec2, speed: number): Vec3 => {
	const dx = to.x - from.x;
	const dy = to.y - from.y;
	const d = hypot(dx, dy);
	if (d < 1e-9) return { x: 0, y: speed, z: 0 };
	return { x: (dx / d) * speed, y: (dy / d) * speed, z: 0 };
};

/**
 * The height on the coping to aim a wall pass at so that the ball comes off
 * the wall and reaches `receiver` at `arriveZ`: a bisection on the aim
 * height through the reflection law (normal times `corNormal`, tangent times
 * `keepTangent`). Returns the aim height, and the arrival height it actually
 * achieves (below the target when no aim height reaches it).
 */
export const solveWallAim = (
	from: Vec2,
	fromZ: number,
	wall: Vec2,
	receiver: Vec2,
	arriveZ: number,
	speed: number,
	corNormal: number,
	keepTangent: number,
	gravity: number = BALL_GRAVITY,
	maxAimZ = 0.8,
): { aimZ: number; arriveZ: number; legSec: [number, number] } | null => {
	const radius = hypot(wall.x, wall.y) || 1;
	const normal = { x: -wall.x / radius, y: -wall.y / radius };
	const leg2 = hypot(receiver.x - wall.x, receiver.y - wall.y);
	const arrivalFor = (aimZ: number): { z: number; legSec: [number, number] } | null => {
		const v = solveLaunch(from, fromZ, wall, aimZ, speed, gravity);
		if (!v) return null;
		const leg1 = hypot(wall.x - from.x, wall.y - from.y);
		const t1 = leg1 / hypot(v.x, v.y);
		const vz = v.z - gravity * t1;
		const dot = v.x * normal.x + v.y * normal.y;
		const out = { x: (v.x - dot * normal.x) * keepTangent - dot * normal.x * corNormal, y: (v.y - dot * normal.y) * keepTangent - dot * normal.y * corNormal, z: vz * keepTangent };
		const t2 = leg2 / Math.max(1e-6, hypot(out.x, out.y));
		return { z: aimZ + out.z * t2 - gravity * t2 * t2 / 2, legSec: [t1, t2] };
	};
	let lo = 0.2;
	let hi = maxAimZ;
	const atHi = arrivalFor(hi);
	if (!atHi) return null;
	if (atHi.z < arriveZ) return { aimZ: hi, arriveZ: atHi.z, legSec: atHi.legSec };
	let best = atHi;
	for (let i = 0; i < 24; i++) {
		const mid = (lo + hi) / 2;
		const at = arrivalFor(mid);
		if (!at) {
			lo = mid;
			continue;
		}
		best = at;
		if (at.z < arriveZ) lo = mid;
		else hi = mid;
	}
	return { aimZ: hi, arriveZ: best.z, legSec: best.legSec };
};
