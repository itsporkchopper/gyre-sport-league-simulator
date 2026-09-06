import { describe, expect, it } from "vitest";
import { mergeShards } from "./parallel";
import { pairedT } from "./stats";
import { KNOWN_DEAD, LIVENESS, LIVENESS_KEYS, band, evaluateBand, overallStatus, summarizeReport, type CalibrationReport } from "./targets";

describe("calibration primitives", () => {
	it("evaluates PASS, FAIL and PENDING", () => {
		expect(evaluateBand("x", 5, [4, 6]).status).toBe("PASS");
		expect(evaluateBand("x", 7, [4, 6]).status).toBe("FAIL");
		expect(evaluateBand("x", null, [4, 6]).status).toBe("PENDING");
		expect(band(10, 2)).toEqual([8, 12]);
	});

	it("reports overall status and prints a table", () => {
		const report: CalibrationReport = {
			name: "t",
			seed: "s",
			sampleSize: 3,
			results: [evaluateBand("a", 1, [0, 2], "", "9.1"), evaluateBand("b", null, [0, 1], "%")],
			notes: ["n"],
		};
		expect(overallStatus(report)).toBe("PENDING");
		expect(summarizeReport(report)).toContain("PENDING");
		expect(summarizeReport(report)).toContain("9.1");
	});

	it("every liveness key has a two-sided band that cannot be satisfied by zero", () => {
		// The point of the gate: a mechanic that stops happening must FAIL. A lower
		// bound of zero is what let the Warden-contact major die unnoticed.
		for (const key of LIVENESS_KEYS) {
			const [lo, hi] = LIVENESS[key].band;
			expect(lo, `${key} lower bound`).toBeGreaterThan(0);
			expect(hi, `${key} upper bound`).toBeGreaterThan(lo);
			expect(evaluateBand(key, 0, LIVENESS[key].band).status, `${key} at zero`).toBe("FAIL");
		}
	});

	it("the known-dead register names every law and why, and is not a place to park failures", () => {
		// Entries here are reported PENDING, never PASS: a law nothing enforces is
		// not a passing law. Adding one is a deliberate act with a stated reason.
		expect(Object.keys(KNOWN_DEAD)).toEqual(["Warden-contact majors"]);
		for (const [label, dead] of Object.entries(KNOWN_DEAD)) {
			expect(dead.why.length, `${label} needs a reason`).toBeGreaterThan(40);
			expect(dead.band[0], `${label} needs the band it gets on promotion`).toBeGreaterThan(0);
		}
	});

	it("paired t and shard merging behave", () => {
		expect(pairedT([1, 1, 1, 1])).toBe(Number.POSITIVE_INFINITY);
		expect(pairedT([1, -1, 1, -1])).toBe(0);
		expect(mergeShards([[0, 2, 4], [1, 3]])).toEqual([0, 1, 2, 3, 4]);
	});
});
