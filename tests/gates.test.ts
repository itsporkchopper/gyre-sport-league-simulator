import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { gyreEngine } from "../src/engine/engine";
import { Rng } from "../src/rng/Rng";
import { labels } from "../src/rng/labels";
import { NEUTRAL_COACH, generateCoach } from "../src/tactics/coach";
import { fixtureRequest } from "./fixtures/teams";

const walk = (dir: string, out: string[] = []): string[] => {
	for (const name of readdirSync(dir)) {
		const p = join(dir, name);
		if (statSync(p).isDirectory()) walk(p, out);
		else if (p.endsWith(".ts")) out.push(p);
	}
	return out;
};

describe("presence gates", () => {
	it("telemetry-on is bit-identical to telemetry-off", () => {
		const off = gyreEngine.simulate(fixtureRequest(), new Rng("gate"));
		const on = gyreEngine.simulateDetailed!(fixtureRequest(), new Rng("gate"));
		expect(on.result).toEqual(off);
		expect(on.telemetry.ticks).toBeGreaterThan(1000);
	});

	it("tactics config absent equals tactics config {}", () => {
		const a = gyreEngine.simulate(fixtureRequest("g"), new Rng("gate"));
		const b = gyreEngine.simulate(fixtureRequest("g", { home: { tacticsConfig: {} }, away: { tacticsConfig: {} } }), new Rng("gate"));
		expect(b).toEqual(a);
	});

	it("the neutral coach is byte-identical to no coach", () => {
		const a = gyreEngine.simulate(fixtureRequest("g"), new Rng("gate"));
		const b = gyreEngine.simulate(fixtureRequest("g", { home: { coach: { identity: NEUTRAL_COACH } }, away: { coach: { identity: NEUTRAL_COACH } } }), new Rng("gate"));
		expect(b).toEqual(a);
		const c = gyreEngine.simulate(fixtureRequest("g", { home: { coach: { identity: generateCoach(new Rng("gate").fork(labels.genCoach("c")), "c") } } }), new Rng("gate"));
		expect(c).not.toEqual(a);
	});

	it("an empty tactics override is inert", () => {
		const a = gyreEngine.simulate(fixtureRequest("g"), new Rng("gate"));
		const b = gyreEngine.simulate(fixtureRequest("g", { home: { tactics: {} }, away: { tactics: {} } }), new Rng("gate"));
		expect(b).toEqual(a);
	});

	it("an empty plan override is inert and a pinned exploit is not", () => {
		const a = gyreEngine.simulate(fixtureRequest("g"), new Rng("gate"));
		const b = gyreEngine.simulate(fixtureRequest("g", { home: { tactics: { plan: {} } }, away: { tactics: { plan: {} } } }), new Rng("gate"));
		expect(b).toEqual(a);
		const c = gyreEngine.simulate(fixtureRequest("g", { home: { tactics: { plan: { exploit: "S2", press: "always" } } } }), new Rng("gate"));
		expect(c).not.toEqual(a);
	});

	it("no injury events without the injury layer", () => {
		const r = gyreEngine.simulate(fixtureRequest(), new Rng("gate"));
		expect(r.events!.some((e) => e.kind === "injury")).toBe(false);
	});
});

/** Entry points that talk to a terminal: demos, calibration runners and the GM driver. */
const isCli = (f: string): boolean => f.startsWith("src/demo/") || f.startsWith("src/cli/") || /src\/calibrate\/(run|probe)/.test(f);

describe("source gates", () => {
	const files = walk("src");

	it("nothing in src/ uses Math.random, Date.now or new Date (CLIs may time themselves)", () => {
		for (const f of files) {
			if (isCli(f)) continue;
			// Strip comments: the RNG substrate's header names Math.random as the thing it replaces.
			const src = readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
			expect(src.includes("Math.random"), f).toBe(false);
			expect(/\bDate\.now\(/.test(src), f).toBe(false);
			expect(/new Date\(/.test(src), f).toBe(false);
		}
	});

	it("RNG-free modules never construct or draw from a generator", () => {
		const rngFree = [
			"src/geometry", "src/rules", "src/stats", "src/pbp", "src/replay", "src/attributes",
			"src/engine/types.ts", "src/engine/events.ts", "src/engine/telemetry.ts", "src/engine/ruleset.ts",
			// The physics layer is geometry and closed forms; the loop draws, it never does.
			"src/engine/physics",
			"src/calibrate/targets.ts", "src/calibrate/measure.ts", "src/calibrate/stats.ts", "src/calibrate/sample.ts",
			// League layer: everything that folds, ranks, values or validates reads resolved state only.
			"src/league/standings.ts", "src/league/playoffs.ts", "src/league/constants.ts", "src/league/config.ts",
			"src/league/types.ts", "src/league/phases.ts", "src/league/guards.ts", "src/league/stats.ts",
			"src/league/records.ts", "src/league/roster.ts", "src/league/availability.ts", "src/league/request.ts",
			"src/league/discipline.ts", "src/league/value.ts", "src/league/contracts.ts", "src/league/awards.ts",
			"src/league/serialize.ts", "src/league/invariants.ts", "src/league/queries.ts", "src/league/control",
		];
		for (const f of files) {
			if (f.endsWith(".test.ts")) continue;
			if (!rngFree.some((d) => f === d || f.startsWith(`${d}/`))) continue;
			const src = readFileSync(f, "utf8");
			expect(src.includes("new Rng("), f).toBe(false);
			expect(/\brng\.(next|chance|pick|weightedPick|gauss|int|uniform)\(/.test(src), f).toBe(false);
		}
	});

	it("only the CLIs log to the console", () => {
		for (const f of files) {
			if (f.endsWith(".test.ts")) continue;
			if (isCli(f)) continue;
			const src = readFileSync(f, "utf8");
			expect(src.includes("console.log"), f).toBe(false);
		}
	});

	it("package.json declares no runtime dependencies", () => {
		const pkg = JSON.parse(readFileSync("package.json", "utf8")) as Record<string, unknown>;
		expect(pkg.dependencies).toBeUndefined();
	});
});
