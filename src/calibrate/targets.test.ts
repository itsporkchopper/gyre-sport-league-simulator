import { describe, expect, it } from "vitest";
import { mergeShards } from "./parallel";
import { pairedT } from "./stats";
import { band, evaluateBand, overallStatus, summarizeReport, type CalibrationReport } from "./targets";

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

	it("paired t and shard merging behave", () => {
		expect(pairedT([1, 1, 1, 1])).toBe(Number.POSITIVE_INFINITY);
		expect(pairedT([1, -1, 1, -1])).toBe(0);
		expect(mergeShards([[0, 2, 4], [1, 3]])).toEqual([0, 1, 2, 3, 4]);
	});
});
