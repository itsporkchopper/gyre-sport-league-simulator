import { describe, expect, it } from "vitest";
import { acceptanceHalfAngle, passesAt, practicalHalfAngle, projectedWidth } from "./cone";

describe("acceptance cone (TDD 8.1)", () => {
	it("reproduces the projected-width table", () => {
		const table: ReadonlyArray<readonly [number, number, boolean]> = [
			[0, 0.45, true],
			[15, 0.357, true],
			[25, 0.281, true],
			[30, 0.24, true],
			[35, 0.197, true],
			[36.5, 0.18, true],
			[40, 0.152, false],
		];
		for (const [alpha, width, passes] of table) {
			expect(projectedWidth(alpha)).toBeCloseTo(width, 2);
			expect(passesAt(alpha)).toBe(passes);
		}
	});

	it("solves the limit half-angle near 36.5 degrees", () => {
		expect(acceptanceHalfAngle()).toBeGreaterThan(36.3);
		expect(acceptanceHalfAngle()).toBeLessThan(37.0);
		expect(practicalHalfAngle()).toBeCloseTo(30, 5);
	});

	it("throat depth moves the cone the way section 14 expects", () => {
		const deeper = acceptanceHalfAngle({ windowWidthM: 0.45, throatDepthM: 0.35, ballDiameterM: 0.18 });
		const shallower = acceptanceHalfAngle({ windowWidthM: 0.45, throatDepthM: 0.25, ballDiameterM: 0.18 });
		expect(deeper).toBeLessThan(acceptanceHalfAngle());
		expect(shallower).toBeGreaterThan(acceptanceHalfAngle());
	});
});
