import { describe, expect, it } from "vitest";
import { ballSpeedForDistance, flightTimeSec, windowMovesDeg } from "./lead";

describe("leading the window (TDD 8.3)", () => {
	it("reproduces the flight-time and lead table", () => {
		const table: ReadonlyArray<readonly [number, number, number, number]> = [
			[4, 10, 0.4, 2.4],
			[8, 14, 0.57, 3.4],
			[12, 15, 0.8, 4.8],
			[16, 16, 1.0, 6.0],
		];
		for (const [d, speed, t, lead] of table) {
			expect(ballSpeedForDistance(d)).toBeCloseTo(speed, 6);
			expect(flightTimeSec(d)).toBeCloseTo(t, 1);
			expect(windowMovesDeg(d)).toBeCloseTo(lead, 0);
		}
	});
});
