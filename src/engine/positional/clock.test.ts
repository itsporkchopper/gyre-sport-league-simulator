import { describe, expect, it } from "vitest";
import { clockPosture } from "./clock";

const base = { secondsLeftTurn: 600, secondsLeftMatch: 2400, margin: 0, lastPossessionOfMatch: false, timeUntilShelfOpen: 10, tempo: 0.5 };

describe("clock posture", () => {
	it("is zero with a full clock at any margin", () => {
		expect(clockPosture({ ...base, margin: 5 })).toBe(0);
		expect(clockPosture({ ...base, margin: -5 })).toBe(0);
	});

	it("burns when leading late in a Turn only if the opponent could still answer", () => {
		expect(clockPosture({ ...base, secondsLeftTurn: 30, margin: 3, timeUntilShelfOpen: 5 })).toBeLessThan(0);
		expect(clockPosture({ ...base, secondsLeftTurn: 30, margin: 3, timeUntilShelfOpen: 25 })).toBe(0);
	});

	it("hurries when trailing late in a Turn", () => {
		expect(clockPosture({ ...base, secondsLeftTurn: 30, margin: -2 })).toBeGreaterThan(0);
	});

	it("burns fully on the last possession of the match with a narrow lead, and a fast coach burns less", () => {
		expect(clockPosture({ ...base, secondsLeftTurn: 20, secondsLeftMatch: 20, margin: 1, lastPossessionOfMatch: true })).toBe(-1);
		const slow = clockPosture({ ...base, secondsLeftTurn: 30, margin: 3, timeUntilShelfOpen: 5, tempo: 0.2 });
		const fast = clockPosture({ ...base, secondsLeftTurn: 30, margin: 3, timeUntilShelfOpen: 5, tempo: 0.8 });
		expect(slow).toBeLessThan(fast);
	});
});
