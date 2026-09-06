import { describe, expect, it } from "vitest";
import { gyreEngine } from "../src/engine/engine";
import { Rng } from "../src/rng/Rng";
import { fixtureRequest } from "./fixtures/teams";

describe("possession phases", () => {
	const result = gyreEngine.simulate(fixtureRequest("recall"), new Rng("recall"));
	const plays = result.events!.filter((e) => e.kind === "play");

	it("re-calls the play when the Window passes the formation without a shot", () => {
		const resets = plays.filter((e) => e.kind === "play" && e.phase === "reset");
		expect(resets.length).toBeGreaterThan(0);
		expect(resets.length).toBeLessThan(plays.length / 2);
	});

	it("folds re-calls apart from opening calls", () => {
		const opening = plays.filter((e) => e.kind === "play" && !e.phase).length;
		const resets = plays.length - opening;
		const called = (side: "home" | "away"): number => Object.values(result[side].playsCalled).reduce((a, b) => a + b, 0);
		expect(called("home") + called("away")).toBe(opening);
		expect(result.home.recalls + result.away.recalls).toBe(resets);
	});
});
