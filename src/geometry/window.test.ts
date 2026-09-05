import { describe, expect, it } from "vitest";
import { headingAt, openDurationSec, openInterval, timeUntilClose, timeUntilOpen } from "./window";

describe("the window in time (TDD 8.2, figure 9.1)", () => {
	it("advances 6 degrees per second in either direction", () => {
		expect(headingAt(0, 10, 1)).toBe(60);
		expect(headingAt(0, 10, -1)).toBe(300);
		expect(headingAt(350, 5, 1)).toBe(20);
	});

	it("opens a shooter at 3 o'clock from 9 s to 21 s in a clockwise Turn from 12", () => {
		const [open, close] = openInterval(90, 0, 1, 36);
		expect(open).toBeCloseTo(9, 6);
		expect(close).toBeCloseTo(21, 6);
	});

	it("open intervals are 12.0 s for the limit cone and 10.0 s for the practical cone", () => {
		expect(openDurationSec(36)).toBeCloseTo(12, 6);
		expect(openDurationSec(30)).toBeCloseTo(10, 6);
	});

	it("a bearing 30 degrees downstream opens 5 s later", () => {
		expect(timeUntilOpen(120, 0, 1, 30) - timeUntilOpen(90, 0, 1, 30)).toBeCloseTo(5, 6);
		expect(timeUntilOpen(240, 0, -1, 30) - timeUntilOpen(270, 0, -1, 30)).toBeCloseTo(5, 6);
	});

	it("time until open is zero inside the cone and time until close is zero outside it", () => {
		expect(timeUntilOpen(10, 0, 1, 30)).toBe(0);
		expect(timeUntilClose(10, 0, 1, 30)).toBeCloseTo(40 / 6, 6);
		expect(timeUntilClose(100, 0, 1, 30)).toBe(0);
		// Just past the trailing edge: nearly a full revolution to reopen.
		expect(timeUntilOpen(329, 0, 1, 30)).toBeCloseTo((329 - 30) / 6, 6);
	});
});
