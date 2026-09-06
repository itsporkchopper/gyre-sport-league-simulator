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
	const d = Math.hypot(dx, dy);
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
	const horizontal = Math.hypot(v.x, v.y);
	const speed = Math.hypot(horizontal, v.z);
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
