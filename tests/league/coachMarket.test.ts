import { describe, expect, it } from "vitest";
import { COACH_POOL_PATIENCE, COACH_RETIRE_KNEE } from "../../src/league/constants";
import { ageCoaches, coachFit, coachPreference, coachReputation, resolveCoachMarket, retireChance } from "../../src/league/coaches";
import { advanceSeason, advanceToPhase } from "../../src/league/engine";
import { strengthShares } from "../../src/league/frontOffice";
import { engine, smallLeague } from "./helpers";
import type { FrontOffice, LeagueCoach, LeagueState } from "../../src/league/types";

const coach = (id: string, over: Partial<LeagueCoach> = {}): LeagueCoach =>
	({
		id,
		name: id,
		tempo: 0.5,
		risk: 0.5,
		twoPoint: 0.5,
		press: 0.5,
		axis: 0.5,
		rotation: 0.5,
		discipline: 0.5,
		adaptability: 50,
		scouting: 0.4,
		favoured: "sweep",
		playbook: {},
		imprint: 0.5,
		hired: 1,
		record: [],
		age: 45,
		born: 1,
		...over,
	}) as LeagueCoach;

const fo = (over: Partial<FrontOffice> = {}): FrontOffice => ({ ambition: 0.5, risk: 0.5, youth: 0.5, loyalty: 0.5, scouting: 0.5, spend: 0.5, window: "retool", ...over }) as FrontOffice;

describe("a coach's record", () => {
	it("reads neutral for a man with no seasons behind him", () => {
		expect(coachReputation(coach("c1"), 20)).toBe(0);
		expect(coachReputation(coach("c1", { record: [{ season: 1, wins: 10, expected: 10 }] }), 20)).toBe(0);
	});

	it("separates a man who beats expectation from one who misses it", () => {
		const good = coach("c1", { record: [{ season: 1, wins: 16, expected: 10 }] });
		const bad = coach("c2", { record: [{ season: 1, wins: 4, expected: 10 }] });
		expect(coachReputation(good, 20)).toBeGreaterThan(0);
		expect(coachReputation(bad, 20)).toBeLessThan(0);
		expect(coachFit(good, fo(), 20)).toBeGreaterThan(coachFit(bad, fo(), 20));
	});

	it("is off when the caller passes no season length, which is what every caller did before", () => {
		const good = coach("c1", { record: [{ season: 1, wins: 16, expected: 10 }] });
		const bad = coach("c2", { record: [{ season: 1, wins: 4, expected: 10 }] });
		expect(coachFit(good, fo())).toBeCloseTo(coachFit(bad, fo()), 12);
	});

	it("caps, so one freak season is not a permanent reputation", () => {
		expect(coachReputation(coach("c1", { record: [{ season: 1, wins: 40, expected: 0 }] }), 20)).toBe(1);
	});
});

describe("what a coach wants", () => {
	it("prefers the stronger roster, all else equal", () => {
		const c = coach("c1");
		expect(coachPreference(c, fo(), 0.9)).toBeGreaterThan(coachPreference(c, fo(), 0.1));
	});

	it("prefers a front office whose appetite for risk matches his own", () => {
		const bold = coach("c1", { risk: 0.9 });
		expect(coachPreference(bold, fo({ risk: 0.9 }), 0.5)).toBeGreaterThan(coachPreference(bold, fo({ risk: 0.1 }), 0.5));
	});

	it("reads a club with no front office as neutral, not as a bad job", () => {
		expect(coachPreference(coach("c1"), undefined, 0.5)).toBeGreaterThan(0);
	});
});

describe("retirement", () => {
	it("leaves the young alone and takes the old", () => {
		expect(retireChance(45)).toBe(0);
		expect(retireChance(COACH_RETIRE_KNEE)).toBeGreaterThan(0);
		expect(retireChance(70)).toBeGreaterThan(retireChance(65));
		// A save from before coaches had ages never ages anyone out.
		expect(retireChance(undefined)).toBe(0);
	});

	it("ages everyone and drops the candidates nobody ever called", () => {
		const s = smallLeague("coachage");
		s.coaches ??= {};
		const before = Object.values(s.coaches).map((c) => c.age ?? 0);
		s.coaches.stale = coach("stale", { born: s.season + 1 - COACH_POOL_PATIENCE });
		s.coachPool = [...(s.coachPool ?? []), "stale"].sort();
		ageCoaches(s);
		const after = Object.values(s.coaches).filter((c) => c.retiredSeason === undefined && c.teamId).map((c) => c.age ?? 0);
		if (before.length > 0 && after.length > 0) expect(Math.max(...after)).toBeGreaterThanOrEqual(Math.max(...before));
		expect(s.coachPool).not.toContain("stale");
	});
});

describe("the market is a match, not a queue", () => {
	const seeded = (): LeagueState => {
		const s = smallLeague("market");
		s.coaches ??= {};
		for (const id of ["m1", "m2", "m3"]) s.coaches[id] = coach(id);
		s.coachPool = ["m1", "m2", "m3"];
		return s;
	};

	it("never gives one coach to two clubs, nor two coaches to one club", () => {
		const s = seeded();
		const openings = s.teamIds.slice(0, 3).map((teamId) => ({ teamId }));
		const hires = resolveCoachMarket(s, openings);
		expect(new Set(hires.values()).size).toBe(hires.size);
		for (const teamId of hires.keys()) expect(openings.some((o) => o.teamId === teamId)).toBe(true);
	});

	it("honours the exclusion, so a club cannot re-take the man it has just sacked", () => {
		const s = seeded();
		const teamId = s.teamIds[0]!;
		const hires = resolveCoachMarket(s, [{ teamId, exclude: "m1" }]);
		expect(hires.get(teamId)).not.toBe("m1");
	});

	it("fills what it can when there are more vacancies than candidates", () => {
		const s = seeded();
		const openings = s.teamIds.map((teamId) => ({ teamId }));
		const hires = resolveCoachMarket(s, openings);
		expect(hires.size).toBe(3);
	});

	it("is stable: no club and candidate would both rather have had each other", () => {
		const s = seeded();
		const openings = s.teamIds.slice(0, 3).map((teamId) => ({ teamId }));
		const hires = resolveCoachMarket(s, openings);
		const matches = s.active?.regularMatchdays ?? 0;
		const shares = strengthShares(s);
		const clubOf = new Map([...hires].map(([t, c]) => [c, t]));
		const clubRates = (teamId: string, coachId: string): number => coachFit(s.coaches![coachId]!, s.teams[teamId]!.frontOffice!, matches);
		const coachRates = (coachId: string, teamId: string): number => coachPreference(s.coaches![coachId]!, s.teams[teamId]!.frontOffice, shares.get(teamId) ?? 0.5);
		for (const { teamId } of openings) {
			const have = hires.get(teamId);
			for (const coachId of ["m1", "m2", "m3"]) {
				if (coachId === have) continue;
				const clubWouldSwap = have === undefined || clubRates(teamId, coachId) > clubRates(teamId, have) + 1e-9;
				const hisClub = clubOf.get(coachId);
				const coachWouldSwap = hisClub === undefined || coachRates(coachId, teamId) > coachRates(coachId, hisClub) + 1e-9;
				// A blocking pair is the definition of an unstable match.
				expect(clubWouldSwap && coachWouldSwap, `${teamId} and ${coachId} would both rather have each other`).toBe(false);
			}
		}
	});

	it("returns nothing when there is nobody to hire", () => {
		const s = smallLeague("empty");
		s.coachPool = [];
		expect(resolveCoachMarket(s, [{ teamId: s.teamIds[0]! }]).size).toBe(0);
	});
});

describe("across seasons", () => {
	it("keeps every club coached and never hands one coach two jobs", () => {
		const s = smallLeague("coachyears");
		for (let i = 0; i < 3; i++) advanceSeason(s, engine);
		advanceToPhase(s, engine, "regularSeason");
		const byCoach = new Map<string, string[]>();
		for (const teamId of s.teamIds) {
			const id = s.teams[teamId]!.coachId;
			expect(id, teamId).toBeDefined();
			expect(s.coaches![id!]!.retiredSeason).toBeUndefined();
			byCoach.set(id!, [...(byCoach.get(id!) ?? []), teamId]);
		}
		for (const [id, teams] of byCoach) expect(teams.length, id).toBe(1);
	});
});
