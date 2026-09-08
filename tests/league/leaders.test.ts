import { describe, expect, it } from "vitest";
import { LEADER_SPECS, OBSERVED_LEADER_KEYS, SPEC_OF, leaderRound, leaderValue } from "../../src/league/leaders";
import { emptyPlayerTotals } from "../../src/league/stats";
import { LEADER_KEYS } from "../../src/league/types";
import type { PlayerTotals } from "../../src/league/types";

const totals = (over: Partial<PlayerTotals>): PlayerTotals => ({ ...emptyPlayerTotals("p1"), ...over });

describe("leader specs", () => {
	it("cover every leader key exactly once", () => {
		expect(LEADER_SPECS.map((s) => s.key).sort()).toEqual([...LEADER_KEYS].sort());
		expect(new Set(LEADER_SPECS.map((s) => s.key)).size).toBe(LEADER_SPECS.length);
	});

	it("carry the headline set inside the full set", () => {
		for (const k of OBSERVED_LEADER_KEYS) expect(SPEC_OF[k]).toBeDefined();
	});

	it("keep a perfect rate off one attempt off the board", () => {
		const oneOfOne = totals({ gp: 30, wardenOnAxisShotsFaced: 1, wardenOnAxisBlocks: 1 });
		expect(leaderValue("wardenBlockRate", oneOfOne)).toBeNull();
		const real = totals({ gp: 30, wardenOnAxisShotsFaced: 150, wardenOnAxisBlocks: 60 });
		expect(leaderValue("wardenBlockRate", real)).toBeCloseTo(0.4, 6);
	});

	it("scale the qualifier with appearances, not with the season length", () => {
		// Four on-axis shots a match is the bar; the same rate over ten and over forty games both qualify.
		expect(leaderValue("wardenBlockRate", totals({ gp: 10, wardenOnAxisShotsFaced: 40, wardenOnAxisBlocks: 10 }))).toBeCloseTo(0.25, 6);
		expect(leaderValue("wardenBlockRate", totals({ gp: 40, wardenOnAxisShotsFaced: 160, wardenOnAxisBlocks: 40 }))).toBeCloseTo(0.25, 6);
		expect(leaderValue("wardenBlockRate", totals({ gp: 40, wardenOnAxisShotsFaced: 40, wardenOnAxisBlocks: 40 }))).toBeNull();
	});

	it("gate every other rate race on its own denominator", () => {
		expect(leaderValue("conversion2", totals({ gp: 30, shots2: 10, scores2: 10 }))).toBeNull();
		expect(leaderValue("conversion2", totals({ gp: 30, shots2: 120, scores2: 24 }))).toBeCloseTo(0.2, 6);
		expect(leaderValue("passCompletion", totals({ gp: 30, passes: 100, passesComplete: 100 }))).toBeNull();
		expect(leaderValue("passCompletion", totals({ gp: 30, passes: 1500, passesComplete: 1350 }))).toBeCloseTo(0.9, 6);
	});

	it("count counting races without a qualifier", () => {
		expect(leaderValue("points", totals({ gp: 1, points: 3 }))).toBe(3);
		expect(leaderValue("plusMinus", totals({ gp: 1, plusMinus: -4 }))).toBe(-4);
	});

	it("average per appearance, not per second on the pitch", () => {
		expect(leaderValue("pointsPerGame", totals({ gp: 20, points: 50 }))).toBeCloseTo(2.5, 6);
		expect(leaderValue("pointsPerGame", totals({ gp: 0, points: 0 }))).toBeNull();
	});

	it("round to the precision the race reads at", () => {
		expect(leaderRound("points", 12.345)).toBe(12);
		expect(leaderRound("pointsPerGame", 12.345)).toBe(12.3);
		expect(leaderRound("wardenBlockRate", 0.123456)).toBe(0.123);
	});
});
