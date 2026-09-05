import { describe, expect, it } from "vitest";
import { gyreEngine } from "../src/engine/engine";
import { GyreVariantNotImplemented, resolveRuleset } from "../src/engine/ruleset";
import { Rng } from "../src/rng/Rng";
import { fixtureRequest } from "./fixtures/teams";

describe("the frozen seam", () => {
	const result = gyreEngine.simulate(fixtureRequest(), new Rng("seam"));

	it("produces a value-only result that round-trips through JSON", () => {
		expect(JSON.parse(JSON.stringify(result))).toEqual(result);
		expect(result.engine).toBe(gyreEngine.name);
	});

	it("carries a consistent winner, method and Turn count", () => {
		expect(result.winner).toBe(result.score.home > result.score.away ? "home" : "away");
		expect(result.score.home).not.toBe(result.score.away);
		expect(result.byTurn.length).toBe(result.method === "regulation" ? 3 : result.method === "suddenTurn" ? 4 : 5);
		expect(result.durationSec).toBeGreaterThanOrEqual(2700);
	});

	it("drops only the events array when options.events is false", () => {
		const bare = gyreEngine.simulate(fixtureRequest("fixture", { events: false }), new Rng("seam"));
		expect(bare.events).toBeUndefined();
		const { events: _e, ...rest } = result;
		void _e;
		expect(bare).toEqual(rest);
	});

	it("treats an absent ruleset and an empty one identically", () => {
		expect(resolveRuleset(undefined)).toEqual(resolveRuleset({}));
		const a = gyreEngine.simulate(fixtureRequest("r", { ruleset: {} }), new Rng("seam"));
		expect(a).toEqual(gyreEngine.simulate(fixtureRequest("r"), new Rng("seam")));
	});

	it("refuses unimplemented variants at resolve time", () => {
		expect(() => resolveRuleset({ variant: "street" })).toThrow(GyreVariantNotImplemented);
		expect(() => gyreEngine.simulate(fixtureRequest("v", { ruleset: { variant: "fast" } }), new Rng("seam"))).toThrow();
	});

	it("honours ruleset knobs (a faster Keep opens more windows)", () => {
		const fast = resolveRuleset({ rotationRpm: 1.5 });
		expect(fast.rotationDegPerSec).toBeCloseTo(9, 9);
		const deep = resolveRuleset({ throatDepthM: 0.35 });
		expect(deep.limitHalfAngleDeg).toBeLessThan(resolveRuleset().limitHalfAngleDeg);
	});
});
