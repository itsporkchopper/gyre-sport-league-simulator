import { describe, expect, it } from "vitest";
import { computeAwards } from "../../src/league/awards";
import { advanceToPhase } from "../../src/league/engine";
import { emptyPlayerTotals } from "../../src/league/stats";
import { engine, smallLeague } from "./helpers";

describe("awards", () => {
	it("picks the MVP by score with ties broken by id and honours the qualifier", () => {
		const s = smallLeague("awards");
		advanceToPhase(s, engine, "playoffs");
		const active = s.active!;
		// Two identical super lines; the lower id must win. A third, better line under the qualifier must not.
		const ids = [s.teams.t02!.roster[3]!, s.teams.t01!.roster[3]!].sort();
		for (const pid of ids) {
			const t = emptyPlayerTotals(pid);
			t.gp = active.regularMatchdays;
			t.points = 500;
			t.assists = 200;
			active.playerTotals[pid] = t;
		}
		const under = s.teams.t03!.roster[0]!;
		const u = emptyPlayerTotals(under);
		u.gp = 2;
		u.points = 9000;
		active.playerTotals[under] = u;
		// Team wins tie too: zero them.
		for (const t of Object.values(active.teamTotals)) t.wins = 0;
		const a = computeAwards(s);
		expect(a.mvp).toBe(ids[0]);
		expect(a.leaders.points[0]!.playerId).toBe(ids[0]);
		expect(new Set(Object.values(a.allLeague)).size).toBe(7);
		expect(a.leaders.points.length).toBeLessThanOrEqual(5);
	});
});
