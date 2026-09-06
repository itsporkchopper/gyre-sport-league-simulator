import { describe, expect, it } from "vitest";
import { createMatchIntel, mostBeaten, recordBeaten, recordOppShot, shooterTendency } from "./intel";

describe("intel: shooter tendency", () => {
	it("is neutral below the sample floor and positive for a leading-edge shooter", () => {
		const intel = createMatchIntel();
		recordOppShot(intel, 12, 9.5, "s1");
		recordOppShot(intel, 8, 9.5, "s1");
		recordOppShot(intel, -5, 9.5, "s1");
		expect(shooterTendency(intel, "s1")).toBe(0);
		recordOppShot(intel, 20, 9.5, "s1");
		expect(shooterTendency(intel, "s1")).toBeCloseTo(0.5, 6);
		expect(shooterTendency(undefined, "s1")).toBe(0);
		expect(shooterTendency(intel, "nobody")).toBe(0);
	});
});

describe("intel: beaten defenders", () => {
	it("tallies and names the most-beaten defender, ties by id", () => {
		const intel = createMatchIntel();
		expect(mostBeaten(intel, ["a", "b"])).toEqual({ id: null, beaten: 0 });
		recordBeaten(intel, "b");
		recordBeaten(intel, "b");
		recordBeaten(intel, "a");
		expect(mostBeaten(intel, ["a", "b"])).toEqual({ id: "b", beaten: 2 });
		recordBeaten(intel, "a");
		expect(mostBeaten(intel, ["a", "b"])).toEqual({ id: "a", beaten: 2 });
		expect(mostBeaten(undefined, ["a"])).toEqual({ id: null, beaten: 0 });
	});
});

describe("intel: prior", () => {
	it("seeds the bandits with pseudo-possessions and stays empty without one", () => {
		const empty = createMatchIntel();
		expect(empty.ownPpr.size).toBe(0);
		const seeded = createMatchIntel({ ppr: { meet: { pts: 20, poss: 20 } }, conceded: { spoutPress: { pts: 4, poss: 20 } }, weight: 4 });
		expect(seeded.ownPpr.get("meet")).toEqual({ pts: 4, poss: 4 });
		expect(seeded.oppConcededByPlay.get("spoutPress")).toEqual({ pts: 0.8, poss: 4 });
		expect(seeded.ownPpr.has("trail")).toBe(false);
	});
});
