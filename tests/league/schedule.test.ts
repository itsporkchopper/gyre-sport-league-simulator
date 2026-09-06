import { describe, expect, it } from "vitest";
import { fixturesOn, generateSchedule, matchdayCount } from "../../src/league/schedule";
import { Rng } from "../../src/rng/Rng";

const ids = (n: number): string[] => Array.from({ length: n }, (_, i) => `t${String(i + 1).padStart(2, "0")}`);

describe("league schedule", () => {
	it("16 clubs, two legs: 30 matchdays, 240 fixtures, one match per club per matchday", () => {
		const fx = generateSchedule(new Rng("sched"), { season: 1, teamIds: ids(16) });
		expect(matchdayCount(fx)).toBe(30);
		expect(fx.length).toBe(240);
		for (let md = 1; md <= 30; md++) {
			const day = fixturesOn(fx, md);
			expect(day.length).toBe(8);
			const seen = new Set(day.flatMap((f) => [f.home, f.away]));
			expect(seen.size).toBe(16);
		}
	});

	it("every pair meets twice with venues swapped", () => {
		const fx = generateSchedule(new Rng("sched"), { season: 1, teamIds: ids(16) });
		const key = (a: string, b: string): string => `${a}>${b}`;
		const count = new Map<string, number>();
		for (const f of fx) count.set(key(f.home, f.away), (count.get(key(f.home, f.away)) ?? 0) + 1);
		const teams = ids(16);
		for (const a of teams) for (const b of teams) if (a !== b) expect(count.get(key(a, b))).toBe(1);
	});

	it("an odd club count gets byes and still meets everyone", () => {
		const fx = generateSchedule(new Rng("sched"), { season: 1, teamIds: ids(7) });
		expect(matchdayCount(fx)).toBe(14);
		expect(fx.length).toBe(42);
		expect(fx.every((f) => f.home !== "" && f.away !== "")).toBe(true);
	});

	it("is deterministic by seed and the fixture id is the fork label", () => {
		const a = generateSchedule(new Rng("s"), { season: 3, teamIds: ids(8) });
		const b = generateSchedule(new Rng("s"), { season: 3, teamIds: ids(8) });
		expect(a).toEqual(b);
		expect(a[0]!.id).toBe(`s3:m1:${a[0]!.home}-${a[0]!.away}`);
		const c = generateSchedule(new Rng("other"), { season: 3, teamIds: ids(8) });
		expect(c.map((f) => f.id)).not.toEqual(a.map((f) => f.id));
	});
});
