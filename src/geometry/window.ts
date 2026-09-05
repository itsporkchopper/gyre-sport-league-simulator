/**
 * The Window in time, TDD sections 8.2 and 9 (figure 9.1).
 *
 * At 6 deg/s a +-36 deg cone passes over a fixed bearing in 12 s and a +-30
 * deg cone in 10 s; every point on the pitch is open for that long in every
 * 60 s. The opening is not simultaneous: the leading edge reaches a bearing
 * 30 deg downstream five seconds later. These helpers are the only geometric
 * facts the tactics layer needs, and they are all pure.
 */

import { bearingFromOffset, offsetFromHeading, wrapDeg, type RotationDir } from "./angles";
import { ROTATION_DEG_PER_SEC } from "./constants";

/** Heading after `elapsedSec` from `startHeading` rotating in `dir`. */
export const headingAt = (
	startHeading: number,
	elapsedSec: number,
	dir: RotationDir,
	rateDegPerSec: number = ROTATION_DEG_PER_SEC,
): number => wrapDeg(startHeading + dir * rateDegPerSec * elapsedSec);

/**
 * Seconds until the leading edge of the cone reaches `bearing`. Zero if the
 * bearing is already inside the cone.
 */
export const timeUntilOpen = (
	bearing: number,
	heading: number,
	dir: RotationDir,
	halfAngleDeg: number,
	rateDegPerSec: number = ROTATION_DEG_PER_SEC,
): number => {
	const offset = offsetFromHeading(bearing, heading, dir);
	if (Math.abs(offset) <= halfAngleDeg) return 0;
	// The heading must advance until offset == +halfAngle, i.e. by (offset - halfAngle) wrapped to [0, 360).
	const advance = wrapDeg(offset - halfAngleDeg);
	return advance / rateDegPerSec;
};

/**
 * Seconds until the trailing edge of the cone leaves `bearing`. Zero if the
 * bearing is not currently inside the cone.
 */
export const timeUntilClose = (
	bearing: number,
	heading: number,
	dir: RotationDir,
	halfAngleDeg: number,
	rateDegPerSec: number = ROTATION_DEG_PER_SEC,
): number => {
	const offset = offsetFromHeading(bearing, heading, dir);
	if (Math.abs(offset) > halfAngleDeg) return 0;
	return (offset + halfAngleDeg) / rateDegPerSec;
};

/** Duration a fixed bearing stays open per revolution, s. */
export const openDurationSec = (halfAngleDeg: number, rateDegPerSec: number = ROTATION_DEG_PER_SEC): number =>
	(2 * halfAngleDeg) / rateDegPerSec;

/**
 * The first open interval [open, close] in seconds for a bearing, from a
 * Turn start at `startHeading`. Matches figure 9.1: a shooter at 3 o'clock in
 * a clockwise Turn from 12 is open from t = 9 s to t = 21 s for a +-36 cone.
 */
export const openInterval = (
	bearing: number,
	startHeading: number,
	dir: RotationDir,
	halfAngleDeg: number,
	rateDegPerSec: number = ROTATION_DEG_PER_SEC,
): [open: number, close: number] => {
	const offset = offsetFromHeading(bearing, startHeading, dir);
	const open = wrapDeg(offset - halfAngleDeg) / rateDegPerSec;
	// If already open at t = 0 the interval starts now and ends when the trailing edge passes.
	if (Math.abs(offset) <= halfAngleDeg) return [0, (offset + halfAngleDeg) / rateDegPerSec];
	return [open, open + openDurationSec(halfAngleDeg, rateDegPerSec)];
};

/** Bearing currently at the leading edge of the cone. */
export const leadingEdgeBearing = (heading: number, dir: RotationDir, halfAngleDeg: number): number =>
	bearingFromOffset(heading, dir, halfAngleDeg);

/** Bearing directly opposite the Window: where the Spout points (section 4). */
export const spoutBearing = (heading: number): number => wrapDeg(heading + 180);
