/**
 * The pins for `probe:physics`. A grid cell that moves by more than eight
 * points is a change in what a shot or a pass physically is, and has to be
 * argued for; these catch it without a 400-match run. The estimator columns
 * are pinned separately, because the price and the physics are different code
 * and the probe exists to say by how much they differ.
 */

import { describe, expect, it } from "vitest";
import { probePasses, probeShots, PASS_GRID, SHOT_GRID } from "./probePhysics";

const N = 150;
const near = (a: number, b: number, tol = 0.08): void => expect(Math.abs(a - b)).toBeLessThanOrEqual(tol);

describe("probe:physics", () => {
	const shot = (distanceM: number, warden: boolean) => probeShots({ distanceM, offsetDeg: 0, wardenGapDeg: 0, warden }, N, `pin:shot:${distanceM}:${warden}`);

	it("the resolver holds the shot ladder: a jab beats a shelf shot beats a lob", () => {
		const jab = shot(4, true);
		const shelf = shot(9, true);
		const lob = shot(14, true);
		near(jab.pScore, 0.32);
		near(shelf.pScore, 0.167);
		near(lob.pScore, 0.093);
		expect(jab.pScore).toBeGreaterThan(shelf.pScore);
		expect(shelf.pScore).toBeGreaterThan(lob.pScore);
	});

	it("an empty Ring is the open anchor and the Warden costs about half of it", () => {
		const open = shot(9, false);
		near(open.pScore, 0.413);
		expect(open.pBlock).toBe(0);
		expect(shot(9, true).pScore).toBeLessThan(open.pScore * 0.6);
	});

	it("the price tracks the physics on an open shot and on a pass", () => {
		const open = shot(9, false);
		near(open.pScore, open.estScore);
		const pass = probePasses({ distanceM: 10, lanePerpM: 0.3 }, N, "pin:pass:10:0.3");
		near(pass.pComplete, 0.933);
		near(pass.pComplete, pass.estComplete);
	});

	it("the price overstates a shot the Warden can reach, by about the fingertip it ignores", () => {
		// `shotProbabilities` subtracts the palm and not the tip, so it prices a
		// contested shot high by roughly `pTip`: measured 21 points at 4 m and 7
		// at 9 m on 2026-09-06. Asserted, not accepted: the fix is to carry the
		// deflected flight into the lateral gate, and it re-opens the calibration.
		const jab = shot(4, true);
		expect(jab.estScore - jab.pScore).toBeGreaterThan(0.1);
		expect(jab.estScore - jab.pScore).toBeLessThan(0.32);
		const shelf = shot(9, true);
		expect(shelf.estScore).toBeGreaterThan(shelf.pScore);
	});

	it("the grids cover the postures the design names", () => {
		expect(SHOT_GRID).toHaveLength(14);
		expect(SHOT_GRID.filter((c) => !c.warden)).toHaveLength(2);
		expect(PASS_GRID).toHaveLength(4);
	});
});
