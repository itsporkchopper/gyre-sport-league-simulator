import { describe, expect, it } from "vitest";
import { FA_LOYALTY_FULL_SEASONS, FA_PREF_OPPORTUNITY, PRESTIGE_CHAMPION } from "../../src/league/constants";
import { appealOf, clubPrestige, coachDraw, decidingTerm, incumbentOf, seasonPrestige } from "../../src/league/appeal";
import { advanceToPhase } from "../../src/league/engine";
import { engine, smallLeague } from "./helpers";
import type { AppealInputs } from "../../src/league/appeal";
import type { FranchiseSeasonLine } from "../../src/league/types";

const base: AppealInputs = { amount: 10, strengthAboveMean: 0, starts: false, prestigeAboveMean: 0, coachAboveMean: 0, taste: 0 };
const line = (over: Partial<FranchiseSeasonLine>): FranchiseSeasonLine => ({ season: 1, wins: 10, losses: 10, rank: 4, champion: false, runnerUp: false, ...over });

describe("appeal", () => {
	it("reproduces the old market when the league has no history and no coaches", () => {
		// Every new term is a deviation from the league mean, so a first offseason
		// -- no club has played a season, no coach has a record -- must price an
		// offer exactly as money, strength, opportunity and taste alone.
		const a = appealOf({ ...base, strengthAboveMean: 3, starts: true, taste: 0.4 });
		expect(a.loyalty).toBe(0);
		expect(a.winning).toBe(0);
		expect(a.coach).toBe(0);
		expect(a.total).toBeCloseTo(a.money + a.strength + a.opportunity + a.taste, 12);
	});

	it("prices staying put below a starting job, and only for a player who has been there", () => {
		const settled = appealOf({ ...base, incumbentSeasons: FA_LOYALTY_FULL_SEASONS, loyaltyLean: 0.5 });
		const arrived = appealOf({ ...base, incumbentSeasons: 1, loyaltyLean: 0.5 });
		expect(settled.loyalty).toBeGreaterThan(arrived.loyalty);
		expect(settled.loyalty).toBeLessThan(FA_PREF_OPPORTUNITY);
		expect(appealOf({ ...base, incumbentSeasons: 4 }).loyalty).toBe(0);
	});

	it("lets a club that holds on to its own hold on harder", () => {
		const loyal = appealOf({ ...base, incumbentSeasons: 4, loyaltyLean: 1 });
		const cold = appealOf({ ...base, incumbentSeasons: 4, loyaltyLean: 0 });
		expect(loyal.loyalty).toBeGreaterThan(cold.loyalty);
	});

	it("caps tenure so a fifteen-year man is not fifteen times more attached", () => {
		expect(appealOf({ ...base, incumbentSeasons: 15, loyaltyLean: 0.5 }).loyalty).toBe(appealOf({ ...base, incumbentSeasons: FA_LOYALTY_FULL_SEASONS, loyaltyLean: 0.5 }).loyalty);
	});

	it("reads a record book the way a recruit would", () => {
		expect(seasonPrestige(line({ champion: true }))).toBe(PRESTIGE_CHAMPION);
		expect(seasonPrestige(line({ runnerUp: true }))).toBeLessThan(PRESTIGE_CHAMPION);
		expect(seasonPrestige(line({ playoffRound: 2 }))).toBeGreaterThan(seasonPrestige(line({ playoffRound: 1 })));
		expect(seasonPrestige(line({}))).toBe(0);
	});

	it("explains the choice with the term that separated it, never with the money", () => {
		expect(decidingTerm(appealOf({ ...base, starts: true })).name).toBe("the chance to start");
		expect(decidingTerm(appealOf({ ...base, prestigeAboveMean: 5 })).name).toBe("the club's recent record");
		// Nothing else moved: money is the only honest answer left.
		expect(decidingTerm(appealOf(base)).name).toBe("the money");
	});
});

describe("appeal in a played league", () => {
	it("finds the club a free agent has just left and how long he was there", () => {
		const s = smallLeague("incumbent");
		advanceToPhase(s, engine, "playoffs");
		const pid = Object.keys(s.active!.playerTotals)[0]!;
		const inc = incumbentOf(s, pid);
		if (inc) {
			expect(s.teamIds).toContain(inc.teamId);
			expect(inc.seasons).toBeGreaterThanOrEqual(1);
		}
		// A player who has never taken the pitch has no incumbent to be loyal to.
		expect(incumbentOf(s, "nobody")).toBeUndefined();
	});

	it("gives a club with no history and no coach nothing to sell", () => {
		const s = smallLeague("fresh");
		for (const t of s.teamIds) {
			expect(clubPrestige(s, t)).toBe(0);
			expect(coachDraw(s, t)).toBe(0);
		}
	});
});
