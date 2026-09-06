/**
 * The 60-match calibration gate against the loose bands. The full bands are
 * enforced by `calibrate:match`; this keeps a regression from landing
 * unnoticed in a unit-test run.
 */
import { describe, expect, it } from "vitest";
import { collectMatches } from "../src/calibrate/collect";
import { mergeShards } from "../src/calibrate/parallel";
import { measure } from "../src/calibrate/measure";
import { GYRE_TARGETS, summarizeReport } from "../src/calibrate/targets";

describe("calibration (loose bands, 60 matches)", () => {
	const samples = collectMatches({ seed: "gyre-calib", n: 60, teams: 8, spreadSd: 0.12 });
	const report = measure(samples, GYRE_TARGETS.loose, "gyre-calib", "loose gate");

	it("has no failing band", () => {
		const failing = report.results.filter((r) => r.status === "FAIL");
		expect(failing.map((r) => `${r.label}=${r.value}`), summarizeReport(report)).toEqual([]);
	});

	it("a sharded collect is the sequential one, sample for sample", () => {
		// parallel.ts claims determinism is preserved "EXACTLY, not approximately",
		// and only mergeShards' interleaving was ever tested. Every calibration
		// number in the README came off a sharded run, so the claim carries them.
		const args = { seed: "shard-gate", n: 8, teams: 8, spreadSd: 0.12 } as const;
		const sequential = collectMatches(args);
		const sharded = mergeShards([0, 1, 2, 3].map((index) => collectMatches(args, { index, count: 4 })));
		expect(sharded.length).toBe(sequential.length);
		expect(sharded).toEqual(sequential);
	});

	it("respects talent: the stronger roster wins most gapped pairings", () => {
		const row = report.results.find((r) => r.label === "stronger roster win share");
		expect(row?.value ?? 1).toBeGreaterThanOrEqual(0.55);
	});
});
