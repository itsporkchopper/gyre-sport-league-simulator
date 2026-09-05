/**
 * Leading the Window, TDD section 8.3.
 *
 * A thrown ball takes time to cross the pitch and the Window moves in the
 * meantime. The TDD table (4 m at 10 m/s -> 0.40 s -> 2.4 deg; 16 m at 16 m/s
 * -> 1.00 s -> 6.0 deg) is reproduced by interpolating release speed on
 * distance. The required lead is small at the centre of the cone and decisive
 * at its trailing edge, which is why shooters should shoot early into the cone.
 */

import { ROTATION_DEG_PER_SEC } from "./constants";

/** Typical release speed for a shot of this distance, m/s (section 8.3 table). */
export const ballSpeedForDistance = (distanceM: number): number => {
	const table: ReadonlyArray<readonly [number, number]> = [
		[4, 10],
		[8, 14],
		[12, 15],
		[16, 16],
	];
	const first = table[0]!;
	const last = table[table.length - 1]!;
	if (distanceM <= first[0]) return first[1];
	if (distanceM >= last[0]) return last[1];
	for (let i = 1; i < table.length; i++) {
		const [d1, s1] = table[i]!;
		const [d0, s0] = table[i - 1]!;
		if (distanceM <= d1) return s0 + ((distanceM - d0) / (d1 - d0)) * (s1 - s0);
	}
	return last[1];
};

export const flightTimeSec = (distanceM: number, speedMps: number = ballSpeedForDistance(distanceM)): number =>
	distanceM / speedMps;

/** Degrees the Window rotates during the flight. */
export const windowMovesDeg = (
	distanceM: number,
	speedMps: number = ballSpeedForDistance(distanceM),
	rateDegPerSec: number = ROTATION_DEG_PER_SEC,
): number => flightTimeSec(distanceM, speedMps) * rateDegPerSec;
