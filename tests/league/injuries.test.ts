import { describe, expect, it } from "vitest";
import { INJURY_FRAGILITY_CARRY, INJURY_SEVERITY, INJURY_SITES } from "../../src/league/constants";
import {
	addFragility,
	ageRisk,
	applyInjury,
	drawKind,
	drawSite,
	fragilityRisk,
	injuryPhrase,
	injuryProbability,
	marginalSeverity,
	offseasonRecovery,
	rollInjuries,
} from "../../src/league/injuries";
import { Rng } from "../../src/rng/Rng";
import type { PlayerCareer } from "../../src/league/types";
import type { PlayerStatLine } from "../../src/stats/types";
import { emptyPlayerLine } from "../../src/stats/fold";

const career = (over: Partial<PlayerCareer> = {}): PlayerCareer => ({
	playerId: "p1",
	status: "active",
	growth: 0,
	majorsThisSeason: 0,
	seasons: [],
	awards: [],
	...over,
});

describe("the hazard", () => {
	it("is unchanged when the context knows only robustness", () => {
		// Presence-gated: a context with no age and no fragility must reproduce the
		// model from before either existed.
		expect(ageRisk(undefined)).toBe(1);
		expect(fragilityRisk(undefined)).toBe(1);
		expect(injuryProbability(2700, { robustness: 50 })).toBeCloseTo(injuryProbability(2700, { robustness: 50, fragility: 0 }), 12);
	});

	it("leaves the twenties flat and rises after the age athletic attributes start to go", () => {
		expect(ageRisk(22)).toBe(1);
		expect(ageRisk(28)).toBe(1);
		expect(ageRisk(29)).toBeGreaterThan(1);
		expect(ageRisk(35)).toBeGreaterThan(ageRisk(31));
	});

	it("charges a body for what it remembers", () => {
		expect(fragilityRisk(0)).toBe(1);
		expect(fragilityRisk(1)).toBeGreaterThan(fragilityRisk(0.5));
		// The cap holds: no amount of history doubles the risk twice over.
		expect(fragilityRisk(4)).toBe(fragilityRisk(1));
	});

	it("still scales with minutes and with robustness the way it always did", () => {
		expect(injuryProbability(0, { robustness: 50 })).toBe(0);
		expect(injuryProbability(2700, { robustness: 80 })).toBeLessThan(injuryProbability(2700, { robustness: 20 }));
		expect(injuryProbability(1350, { robustness: 50 })).toBeCloseTo(injuryProbability(2700, { robustness: 50 }) / 2, 12);
	});
});

describe("where it happened", () => {
	it("keeps the site weights a distribution", () => {
		expect(INJURY_SITES.reduce((a, s) => a + s.weight, 0)).toBeCloseTo(1, 9);
		expect(new Set(INJURY_SITES.map((s) => s.id)).size).toBe(INJURY_SITES.length);
		for (const s of INJURY_SITES) expect(s.knocks.length).toBeGreaterThan(0);
	});

	it("decides where the league loses players, not how many", () => {
		// The authored multipliers do not average to one and are not meant to; the
		// normaliser makes the marginal mix reproduce INJURY_SEVERITY exactly, so a
		// site table can be edited for flavour without moving the league's rate.
		const mix = marginalSeverity();
		for (const k of ["knock", "minor", "major"] as const) expect(mix[k]).toBeCloseTo(INJURY_SEVERITY[k], 6);
	});

	it("makes a knee serious and an ankle something you play through", () => {
		const knee = INJURY_SITES.find((s) => s.id === "knee")!;
		const ankle = INJURY_SITES.find((s) => s.id === "ankle")!;
		const share = (site: typeof knee, kind: "knock" | "major"): number => {
			let n = 0;
			for (let i = 0; i < 3000; i++) if (drawKind(new Rng(`k:${site.id}:${i}`), site) === kind) n += 1;
			return n / 3000;
		};
		expect(share(knee, "major")).toBeGreaterThan(share(ankle, "major") * 2);
		expect(share(ankle, "knock")).toBeGreaterThan(share(knee, "knock"));
	});

	it("drags the composites the site is attached to, not one fixed trio", () => {
		const lines: PlayerStatLine[] = [{ ...emptyPlayerLine("p1", "home", true), secondsPlayed: 2700 }];
		const seen = new Set<string>();
		for (let i = 0; i < 400; i++) {
			for (const roll of rollInjuries(new Rng(`r:${i}`), lines, () => ({ robustness: 1 }), 1, "f1")) {
				expect(roll.injury.site).toBeDefined();
				const site = INJURY_SITES.find((s) => s.id === roll.injury.site)!;
				if (roll.injury.knocks) expect(Object.keys(roll.injury.knocks).sort()).toEqual([...site.knocks].sort());
				seen.add(roll.injury.site!);
			}
		}
		expect(seen.size).toBeGreaterThan(3);
	});

	it("names the injury in a line a reader can act on", () => {
		expect(injuryPhrase({ kind: "knock", site: "ankle", matchesOut: 0, season: 1, fixtureId: "f" })).toBe("an ankle knock");
		expect(injuryPhrase({ kind: "major", site: "knee", matchesOut: 8, season: 1, fixtureId: "f" })).toBe("a knee major injury");
		// A save written before sites existed falls back rather than inventing one.
		expect(injuryPhrase({ kind: "minor", matchesOut: 2, season: 1, fixtureId: "f" })).toBe("a minor injury");
	});

	it("lets the heavier injury decide what a merged one is called and where it is", () => {
		const c = career({ injury: { kind: "major", site: "knee", matchesOut: 8, season: 1, fixtureId: "f1" } });
		applyInjury(c, { kind: "knock", site: "wrist", matchesOut: 0, knocks: { handling: 0.94 }, season: 1, fixtureId: "f2" });
		expect(c.injury!.kind).toBe("major");
		expect(c.injury!.site).toBe("knee");
		expect(c.injury!.matchesOut).toBe(8);
		expect(c.injury!.knocks).toEqual({ handling: 0.94 });
	});
});

describe("what a body remembers", () => {
	it("accrues with every injury, more for the bad ones", () => {
		const a = career();
		addFragility(a, "knock");
		const afterKnock = a.fragility!;
		const b = career();
		addFragility(b, "major");
		expect(b.fragility!).toBeGreaterThan(afterKnock);
	});

	it("decays over the summer without resetting", () => {
		const c = career({ fragility: 0.4 });
		offseasonRecovery(c);
		expect(c.fragility).toBeCloseTo(0.4 * INJURY_FRAGILITY_CARRY, 3);
		expect(c.fragility!).toBeGreaterThan(0);
	});

	it("clears once it is down to nothing, so a clean career carries no field", () => {
		const c = career({ fragility: 0.001 });
		offseasonRecovery(c);
		expect(c.fragility).toBeUndefined();
	});

	it("never runs away past its cap", () => {
		const c = career();
		for (let i = 0; i < 50; i++) addFragility(c, "major");
		expect(c.fragility).toBe(1);
	});
});

describe("who gets hurt", () => {
	it("hurts the old and the brittle more often than the young and the sound", () => {
		const lines: PlayerStatLine[] = [{ ...emptyPlayerLine("p1", "home", true), secondsPlayed: 2700 }];
		const rate = (ctx: { robustness: number; age?: number; fragility?: number }): number => {
			let n = 0;
			for (let i = 0; i < 3000; i++) n += rollInjuries(new Rng(`w:${i}`), lines, () => ctx, 1, "f1").length;
			return n / 3000;
		};
		const young = rate({ robustness: 50, age: 24 });
		const old = rate({ robustness: 50, age: 35 });
		const brittle = rate({ robustness: 50, age: 24, fragility: 1 });
		expect(old).toBeGreaterThan(young);
		expect(brittle).toBeGreaterThan(young);
	});
});

describe("drawSite", () => {
	it("reaches every site over enough draws", () => {
		const seen = new Set(Array.from({ length: 5000 }, (_, i) => drawSite(new Rng(`s:${i}`)).id));
		expect(seen.size).toBe(INJURY_SITES.length);
	});
});
