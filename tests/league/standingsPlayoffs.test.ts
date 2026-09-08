import { describe, expect, it } from "vitest";
import { bracketOrder, createBracket, isBracketComplete, nextGames, recordSeriesResult, roundName } from "../../src/league/playoffs";
import { pythagoreanWinPct, standingsTable, type CompletedResult } from "../../src/league/standings";

const result = (matchday: number, home: string, away: string, homePts: number, awayPts: number): CompletedResult => ({
	fixtureId: `s1:m${matchday}:${home}-${away}`,
	season: 1,
	matchday,
	home,
	away,
	homePts,
	awayPts,
	method: "regulation",
});

describe("standings", () => {
	it("folds wins, losses, splits, streaks and points", () => {
		const rows = standingsTable(["a", "b", "c"], [result(1, "a", "b", 20, 10), result(2, "b", "a", 15, 18), result(3, "c", "a", 9, 8)]);
		const a = rows.find((r) => r.teamId === "a")!;
		expect(a.played).toBe(3);
		expect(a.wins).toBe(2);
		expect(a.awayWins).toBe(1);
		expect(a.homeWins).toBe(1);
		expect(a.streak).toBe(-1);
		expect(a.last5).toEqual(["W", "W", "L"]);
		expect(a.pointsFor).toBe(46);
		expect(a.margin).toBe(46 - 34);
		// c is 1-0 (1.000) against a's 2-1 (.667): the table is ordered by win
		// percentage, so the club that has played once leads the club that has
		// played three times. See the unequal-games case below.
		expect(rows[0]!.teamId).toBe("c");
	});

	it("orders by win percentage, not by raw wins, when clubs have played a different number of matches", () => {
		// A bye (any odd club count) or any mid-season read leaves games played
		// uneven. Bucketing on wins first made win percentage unable to reorder
		// anything, so the club with more wins and more losses came first.
		const rows = standingsTable(["unbeaten", "busy", "x"], [
			result(1, "unbeaten", "x", 20, 10),
			result(2, "unbeaten", "x", 20, 10),
			result(3, "busy", "x", 20, 10),
			result(4, "busy", "x", 20, 10),
			result(5, "busy", "x", 20, 10),
			result(6, "x", "busy", 20, 10),
			result(7, "x", "busy", 20, 10),
		]);
		const unbeaten = rows.find((r) => r.teamId === "unbeaten")!;
		const busy = rows.find((r) => r.teamId === "busy")!;
		expect([unbeaten.wins, unbeaten.losses, unbeaten.winPct]).toEqual([2, 0, 1]);
		expect([busy.wins, busy.losses, busy.winPct]).toEqual([3, 2, 0.6]);
		expect(rows[0]!.teamId).toBe("unbeaten");
	});

	it("breaks ties by head-to-head before margin, then points for, then id", () => {
		// a and b both 1-1; b beat a head to head despite a's better margin.
		const rows = standingsTable(["a", "b", "c", "d"], [
			result(1, "a", "c", 30, 5),
			result(1, "b", "a", 12, 11),
			result(2, "c", "b", 20, 10),
			result(2, "d", "c", 10, 9),
			result(3, "a", "d", 10, 9),
			result(3, "b", "d", 10, 9),
		]);
		const order = rows.map((r) => r.teamId);
		expect(order.indexOf("b")).toBeLessThan(order.indexOf("a"));
	});
});

describe("playoffs", () => {
	it("orders an eight-club bracket 1v8, 4v5, 2v7, 3v6", () => {
		expect(bracketOrder(8)).toEqual([0, 7, 3, 4, 1, 6, 2, 5]);
	});

	it("plays a 3-5-7 bracket to a champion with the higher seed hosting odd games", () => {
		const seeds = ["s1", "s2", "s3", "s4", "s5", "s6", "s7", "s8"];
		const b = createBracket({ season: 1, seeds, bestOf: [3, 5, 7] });
		expect(roundName(b, 1)).toBe("Quarter-finals");
		expect(roundName(b, 3)).toBe("Final");
		let games = 0;
		while (!isBracketComplete(b)) {
			const next = nextGames(b);
			expect(next.length).toBeGreaterThan(0);
			for (const g of next) {
				const series = b.rounds[g.round - 1]!.find((s) => s.id === g.seriesId)!;
				if (g.gameNumber % 2 === 1) expect(g.home).toBe(series.high);
				else expect(g.home).toBe(series.low);
				// The higher seed always wins, so the 1 seed takes the title.
				recordSeriesResult(b, g.seriesId, `g${games++}`, series.high);
			}
		}
		expect(b.champion).toBe("s1");
		expect(b.runnerUp).toBe("s2");
		expect(b.rounds.length).toBe(3);
		expect(games).toBe(4 * 2 + 2 * 3 + 4);
	});

	it("rejects a non-power-of-two field and an even best-of", () => {
		expect(() => createBracket({ season: 1, seeds: ["a", "b", "c"], bestOf: [3, 3] })).toThrow();
		expect(() => createBracket({ season: 1, seeds: ["a", "b"], bestOf: [4] })).toThrow();
	});
});

describe("table context", () => {
	it("reports scoring rates so clubs with unequal games played compare", () => {
		const rows = standingsTable(["a", "b"], [result(1, "a", "b", 20, 10), result(2, "a", "b", 24, 14)]);
		const a = rows.find((r) => r.teamId === "a")!;
		expect(a.pointsForPerGame).toBeCloseTo(22, 6);
		expect(a.pointsAgainstPerGame).toBeCloseTo(12, 6);
	});

	it("says what the points deserved, not just what the record was", () => {
		// A club outscored two to one has a Pythagorean win share of 8/9 whatever its luck.
		const rows = standingsTable(["a", "b"], [result(1, "a", "b", 20, 10), result(2, "b", "a", 20, 10)]);
		const a = rows.find((r) => r.teamId === "a")!;
		expect(a.winPct).toBeCloseTo(0.5, 6);
		expect(a.pythagoreanWinPct).toBeCloseTo(0.5, 6);
		expect(pythagoreanWinPct(40, 20)).toBeCloseTo(8 / 9, 6);
		expect(pythagoreanWinPct(0, 0)).toBe(0);
	});

	it("counts games behind in halves and gives the leader none", () => {
		const rows = standingsTable(["a", "b", "c"], [
			result(1, "a", "b", 20, 10),
			result(2, "a", "c", 20, 10),
			result(3, "b", "c", 20, 10),
		]);
		expect(rows[0]!.teamId).toBe("a");
		expect(rows[0]!.gamesBehind).toBe(0);
		// b is 1-1 against a's 2-0: one win behind and one loss ahead.
		expect(rows.find((r) => r.teamId === "b")!.gamesBehind).toBe(1);
		expect(rows.find((r) => r.teamId === "c")!.gamesBehind).toBe(2);
	});

	it("does not let a club depress the record of the very teams it beat", () => {
		// `a` beats `b` twice; `b` beats `c` twice. Read naively, a's schedule looks
		// even because b finished 2-2. With a's own results removed, b is 2-0
		// against the rest and a's schedule reads as the hardest in the league;
		// c, whose only opponent was 0-2 against everyone else, played the easiest.
		const rows = standingsTable(["a", "b", "c"], [
			result(1, "a", "b", 20, 10),
			result(2, "a", "b", 20, 10),
			result(3, "b", "c", 20, 10),
			result(4, "b", "c", 20, 10),
		]);
		expect(rows.find((r) => r.teamId === "a")!.strengthOfSchedule).toBeCloseTo(1, 6);
		expect(rows.find((r) => r.teamId === "c")!.strengthOfSchedule).toBeCloseTo(0, 6);
		// Every one of b's opponents played b and nobody else: no evidence, so .500.
		expect(rows.find((r) => r.teamId === "b")!.strengthOfSchedule).toBeCloseTo(0.5, 6);
	});
});
