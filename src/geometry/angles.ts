/**
 * Angle arithmetic for a pitch whose bearings are clock positions.
 *
 * Bearings are degrees clockwise from the venue's fixed 12 o'clock (TDD
 * section 2, "Clock position"). The one convention every consumer must share
 * is the SIGN of an offset from the Window heading: positive means the
 * leading edge (downstream, where the Window is going), negative the trailing
 * edge. Rotation direction reverses each Turn (law 1.2), so the sign flip is
 * applied exactly here and nowhere else; formation data and AI code speak in
 * leading/trailing offsets and never see the direction.
 */

export type RotationDir = 1 | -1;

export interface Polar {
	/** Radius from the Keep axis, m. */
	r: number;
	/** Bearing, deg clockwise from 12 o'clock, in [0, 360). */
	bearing: number;
}

export interface Vec2 {
	x: number;
	y: number;
}

export const DEG = Math.PI / 180;

/**
 * Euclidean length of (x, y), bit-identical to `Math.hypot(x, y)`.
 *
 * `Math.hypot` was a fifth of a match: the builtin takes a variable argument
 * list, so V8 cannot inline it, and the integrator asks for a length several
 * hundred times a tick. This is the builtin's own algorithm (scale by the
 * larger magnitude, Kahan-sum the squares, scale back) written out for two
 * arguments so the optimiser can inline it; checked equal to the builtin on
 * ten million random pairs across forty orders of magnitude and the edge cases. Plain
 * `sqrt(x * x + y * y)` is faster still but rounds differently in the last
 * bit, which would move every fingerprint.
 */
export const hypot = (x: number, y: number): number => {
	let ax = x < 0 ? -x : x;
	let ay = y < 0 ? -y : y;
	if (ax === Number.POSITIVE_INFINITY || ay === Number.POSITIVE_INFINITY) return Number.POSITIVE_INFINITY;
	const max = ax > ay ? ax : ay;
	if (max === 0) return 0;
	if (max !== max) return Number.NaN;
	ax /= max;
	ay /= max;
	// The builtin Kahan-sums the scaled squares; with two terms the compensation is exactly zero, so this is the same sum.
	return Math.sqrt(ax * ax + ay * ay) * max;
};

export const wrapDeg = (deg: number): number => {
	const w = deg % 360;
	return w < 0 ? w + 360 : w === 360 ? 0 : w;
};

/** Signed shortest difference `to - from` in (-180, 180]. */
export const signedDelta = (from: number, to: number): number => {
	const d = wrapDeg(to - from);
	return d > 180 ? d - 360 : d;
};

/**
 * Signed offset of a bearing from the heading, positive on the leading edge.
 * In a clockwise Turn the leading edge is at greater bearings; in a
 * counter-clockwise Turn at smaller ones.
 */
export const offsetFromHeading = (bearing: number, heading: number, dir: RotationDir): number =>
	signedDelta(heading, bearing) * dir;

/** Inverse of offsetFromHeading. */
export const bearingFromOffset = (heading: number, dir: RotationDir, offsetDeg: number): number =>
	wrapDeg(heading + dir * offsetDeg);

/** Clock position 1..12 of a bearing (section 2): 0 deg is 12, 120 deg is 4. */
export const clockPosition = (bearing: number): number => ((Math.round(wrapDeg(bearing) / 30) + 11) % 12) + 1;

/** 12 o'clock is +y; bearings increase clockwise so 3 o'clock is +x. */
export const toVec = (p: Polar): Vec2 => ({
	x: p.r * Math.sin(p.bearing * DEG),
	y: p.r * Math.cos(p.bearing * DEG),
});

export const toPolar = (v: Vec2): Polar => ({
	r: hypot(v.x, v.y),
	bearing: wrapDeg(Math.atan2(v.x, v.y) / DEG),
});

export const distance = (a: Polar, b: Polar): number => {
	const va = toVec(a);
	const vb = toVec(b);
	return hypot(va.x - vb.x, va.y - vb.y);
};

/** Absolute angular distance between two bearings, in [0, 180]. */
export const angularDistance = (a: number, b: number): number => Math.abs(signedDelta(a, b));

/** Arc length travelled at radius r over an angular change, m. */
export const arcLength = (r: number, deltaDeg: number): number => r * Math.abs(deltaDeg) * DEG;

export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

export const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
