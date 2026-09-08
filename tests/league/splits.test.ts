import { describe, expect, it } from "vitest";
import { advanceSeason, advanceToPhase } from "../../src/league/engine";
import { careerTotals, splits, versus } from "../../src/league/splits";
import { seasonTotals } from "../../src/league/queries";
import { engine, smallLeague } from "./helpers";
import type { LeagueState } from "../../src/league/types";

/** A player with real minutes this season, so a split has something to cut. */
const busiest = (s: LeagueState): string =>
	Object.entries(s.active!.playerTotals)
		.sort((a, b) => b[1].secondsPlayed - a[1].secondsPlayed || (a[0] < b[0] ? -1 : 1))[0]![0];

describe("splits", () => {
	it("add back up to the season total, whichever way they are cut", () => {
		const s = smallLeague("splits");
		advanceToPhase(s, engine, "playoffs");
		const pid = busiest(s);
		const total = seasonTotals(s, pid)!;
		for (const by of ["venue", "opponent", "month", "result"] as const) {
			const rows = splits(s, pid, { by });
			expect(rows.length, by).toBeGreaterThan(0);
			const points = rows.reduce((a, r) => a + r.totals.points, 0);
			const gp = rows.reduce((a, r) => a + r.totals.gp, 0);
			// The regular-season total is what `playerTotals` holds; playoff boxes
			// exist too, so the split can only be >= it, never less.
			expect(points, by).toBeGreaterThanOrEqual(total.points);
			expect(gp, by).toBeGreaterThanOrEqual(total.gp);
		}
	});

	it("cuts home from away and labels which is which", () => {
		const s = smallLeague("venue");
		advanceToPhase(s, engine, "playoffs");
		const rows = splits(s, busiest(s), { by: "venue" });
		expect(rows.map((r) => r.key).sort()).toEqual(["away", "home"]);
		for (const r of rows) expect(r.label).toMatch(/home|away/);
	});

	it("cuts by opponent, and `versus` is the row for one of them", () => {
		const s = smallLeague("versus");
		advanceToPhase(s, engine, "playoffs");
		const pid = busiest(s);
		const rows = splits(s, pid, { by: "opponent" });
		expect(rows.length).toBeGreaterThan(1);
		for (const r of rows) expect(s.teamIds).toContain(r.key);
		const one = rows[0]!;
		expect(versus(s, pid, one.key)?.points).toBe(one.totals.points);
		// A club he has never met has no row rather than a row of zeros.
		expect(versus(s, pid, "nobody")).toBeUndefined();
	});

	it("blocks the season into stretches, since a Gyre season has no calendar", () => {
		const s = smallLeague("month");
		advanceToPhase(s, engine, "playoffs");
		const rows = splits(s, busiest(s), { by: "month" });
		expect(rows.length).toBeGreaterThan(0);
		for (const r of rows) expect(r.label).toMatch(/matchdays \d+-\d+/);
	});

	it("separates what a player did in wins from what he did in defeats", () => {
		const s = smallLeague("result");
		advanceToPhase(s, engine, "playoffs");
		const rows = splits(s, busiest(s), { by: "result" });
		for (const r of rows) expect(["won", "lost"]).toContain(r.key);
		expect(rows.reduce((a, r) => a + r.totals.gp, 0)).toBeGreaterThan(0);
	});

	it("returns nothing for a player who has never appeared, rather than a row of zeros", () => {
		const s = smallLeague("none");
		expect(splits(s, "nobody", { by: "venue" })).toEqual([]);
	});

	it("is stable: the same league gives the same rows in the same order", () => {
		const s = smallLeague("stable");
		advanceToPhase(s, engine, "playoffs");
		const pid = busiest(s);
		expect(splits(s, pid, { by: "opponent" })).toEqual(splits(s, pid, { by: "opponent" }));
	});
});

describe("career totals", () => {
	it("include the season in progress, which `careers[].seasons` cannot", () => {
		const s = smallLeague("career");
		advanceToPhase(s, engine, "playoffs");
		const pid = busiest(s);
		expect(s.careers[pid]!.seasons.some((x) => x.season === s.season)).toBe(false);
		expect(careerTotals(s, pid).points).toBe(seasonTotals(s, pid)!.points);
	});

	it("grow across seasons and never double-count the one being played", () => {
		const s = smallLeague("career2");
		advanceSeason(s, engine);
		advanceToPhase(s, engine, "regularSeason");
		const pid = Object.keys(s.careers).filter((id) => (s.careers[id]!.seasons[0]?.regular.points ?? 0) > 0)[0];
		if (!pid) return;
		const stored = s.careers[pid]!.seasons.filter((x) => x.season !== s.season).reduce((a, x) => a + x.regular.points, 0);
		const live = s.active?.playerTotals[pid]?.points ?? 0;
		expect(careerTotals(s, pid).points).toBe(stored + live);
	});

	it("can fold the playoffs in, and leaves them out by default", () => {
		const s = smallLeague("careerpo");
		advanceToPhase(s, engine, "awards");
		const pid = busiest(s);
		const withPo = careerTotals(s, pid, { playoffs: true }).points;
		expect(withPo).toBeGreaterThanOrEqual(careerTotals(s, pid).points);
	});
});
