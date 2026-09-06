import { describe, expect, it } from "vitest";
import { mergeShards } from "./parallel";
import { pairedT } from "./stats";
import { KNOWN_DEAD, LIVENESS, LIVENESS_KEYS, band, edgeMargin, evaluateBand, nearEdge, overallStatus, summarizeReport, type CalibrationReport } from "./targets";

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

	it("a registered dead law never sets the run's status", () => {
		// PENDING means "no data". A law the engine declares and does not enforce is
		// a different statement, and if it shared the status every clean run would
		// report PENDING for a reason that has nothing to do with the sample.
		const clean: CalibrationReport = {
			name: "t",
			seed: "s",
			sampleSize: 400,
			results: [evaluateBand("a", 1, [0, 2])],
			dead: [{ label: "a dead law", value: 0, band: [0.02, 1], unit: "", source: "known dead", status: "PENDING" }],
			notes: [],
		};
		expect(overallStatus(clean)).toBe("PASS");
		expect(summarizeReport(clean)).toContain("NOT ENFORCED");
	});

	it("the known-dead register names every law and why, and is not a place to park failures", () => {
		// Entries here are reported PENDING, never PASS: a law nothing enforces is
		// not a passing law. Adding one is a deliberate act with a stated reason.
		expect(Object.keys(KNOWN_DEAD)).toEqual(["Warden-contact majors", "crowding majors", "steps turnovers"]);
		for (const [label, dead] of Object.entries(KNOWN_DEAD)) {
			expect(dead.why.length, `${label} needs a reason`).toBeGreaterThan(40);
			expect(dead.band[0], `${label} needs the band it gets on promotion`).toBeGreaterThan(0);
		}
	});

	it("warns when a band passes on its edge instead of only when it breaks", () => {
		// Spout retention sat on its upper bound for two releases and flipped from
		// PASS to FAIL without the engine changing. A gate that only speaks when it
		// breaks tells you nothing while it is drifting.
		const centred = evaluateBand("centred", 5, [0, 10]);
		const onEdge = evaluateBand("on the edge", 9.9, [0, 10]);
		const justInside = evaluateBand("just inside", 0.1, [0, 10]);
		expect(edgeMargin(centred)).toBeCloseTo(0.5, 6);
		expect(edgeMargin(onEdge)).toBeCloseTo(0.01, 6);
		const report: CalibrationReport = { name: "t", seed: "s", sampleSize: 9, results: [centred, onEdge, justInside], notes: [] };
		expect(nearEdge(report).map((r) => r.label)).toEqual(["on the edge", "just inside"]);
		const text = summarizeReport(report);
		expect(text).toContain("sits on its upper bound");
		expect(text).toContain("sits on its lower bound");
		expect(text).not.toContain("centred passes but");
		// A failing band is already loud; it is not also "near the edge".
		expect(nearEdge({ ...report, results: [evaluateBand("broken", 11, [0, 10])] })).toEqual([]);
	});

	it("paired t and shard merging behave", () => {
		expect(pairedT([1, 1, 1, 1])).toBe(Number.POSITIVE_INFINITY);
		expect(pairedT([1, -1, 1, -1])).toBe(0);
		expect(mergeShards([[0, 2, 4], [1, 3]])).toEqual([0, 1, 2, 3, 4]);
	});
});
