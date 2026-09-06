import { describe, expect, it } from "vitest";
import { advancePhase, advanceSeason, advanceSeasons } from "../../src/league/engine";
import { engine, smallLeague } from "./helpers";

describe("a CPU season", () => {
	const s = smallLeague("season");
	const r = advanceSeasons(s, engine, 3);

	it("rolls three seasons with invariants on and lands in preseason of season 4", () => {
		expect(r.kind).toBe("completed");
		expect(s.season).toBe(4);
		expect(s.phase.phase).toBe("preseason");
		expect(s.history.seasons.length).toBe(3);
		expect(s.history.champions.length).toBe(3);
		expect(s.history.awards.length).toBe(3);
		expect(s.history.drafts.length).toBe(3);
	});

	it("crowns a champion from the top eight and records awards with seven distinct All-League names", () => {
		for (const rec of s.history.seasons) {
			expect(rec.table.slice(0, 4).map((r) => r.teamId)).toContain(rec.champion);
			const a = s.history.awards.find((x) => x.season === rec.season)!;
			expect(new Set(Object.values(a.allLeague)).size).toBe(7);
			expect(a.mvp).toBeTruthy();
			expect(a.leaders.points.length).toBeGreaterThan(0);
		}
	});

	it("mints a class each year, drafts every pick once, and rosters stay in band", () => {
		for (const d of s.history.drafts) {
			expect(d.picks.length).toBe(2 * 8);
			expect(new Set(d.picks.map((p) => p.playerId)).size).toBe(16);
		}
		for (const t of s.teamIds) {
			const n = s.teams[t]!.roster.length;
			expect(n).toBeGreaterThanOrEqual(s.config.rosterMin);
			expect(n).toBeLessThanOrEqual(s.config.rosterMax);
		}
	});

	it("ages every active player once per development and sees injuries and retirements", () => {
		for (const c of Object.values(s.careers)) if (c.status === "active") expect(c.lastDeveloped).toBe(4);
		expect(s.transactions.some((t) => t.kind === "injury")).toBe(true);
		expect(s.transactions.some((t) => t.kind === "retire")).toBe(true);
		expect(s.transactions.some((t) => t.kind === "trade")).toBe(true);
	});

	it("keeps season lines whose points reconcile with the team totals, and stores no events", () => {
		const rec = s.history.seasons[0]!;
		const teamPts = rec.table.reduce((sum, r) => sum + r.pointsFor, 0);
		let playerPts = 0;
		for (const c of Object.values(s.careers)) {
			const line = c.seasons.find((l) => l.season === 1);
			if (line) playerPts += line.regular.points;
		}
		expect(playerPts).toBe(teamPts);
		expect(rec.table.reduce((sum, r) => sum + r.wins, 0)).toBe(56);
		for (const box of Object.values(s.history.boxScores)) expect(box.events).toBeUndefined();
	});

	it("advances phase by phase to the same place as a whole season", () => {
		const a = smallLeague("stepwise");
		const b = smallLeague("stepwise");
		advanceSeason(a, engine);
		let guard = 0;
		while (!(b.season === 2 && b.phase.phase === "preseason") && guard++ < 50) advancePhase(b, engine);
		expect(b).toEqual(a);
	});
});
