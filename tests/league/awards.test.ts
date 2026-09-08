import { describe, expect, it } from "vitest";
import { ballotShares, computeAwards } from "../../src/league/awards";
import { advanceToPhase } from "../../src/league/engine";
import { emptyPlayerTotals } from "../../src/league/stats";
import { expectedWins } from "../../src/league/coaches";
import { strengthShares } from "../../src/league/frontOffice";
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

describe("the wider slate", () => {
	it("names a second seven that shares nobody with the first, and an all-rookie of rookies only", () => {
		const s = smallLeague("slate");
		advanceToPhase(s, engine, "playoffs");
		const a = computeAwards(s);
		expect(new Set(Object.values(a.allLeague)).size).toBe(7);
		if (a.allLeagueSecond) {
			expect(new Set(Object.values(a.allLeagueSecond)).size).toBe(7);
			for (const pid of Object.values(a.allLeagueSecond)) expect(Object.values(a.allLeague)).not.toContain(pid);
		}
		for (const pid of Object.values(a.allRookie ?? {})) expect(s.careers[pid]?.draft?.season).toBe(s.season);
	});

	it("publishes a ballot per race whose shares sum to one", () => {
		const s = smallLeague("ballot");
		advanceToPhase(s, engine, "playoffs");
		const a = computeAwards(s);
		expect(a.ballots?.mvp?.[0]?.playerId).toBe(a.mvp);
		for (const votes of Object.values(a.ballots ?? {})) {
			if (votes.length === 0) continue;
			expect(votes.reduce((x, v) => x + v.share, 0)).toBeCloseTo(1, 2);
			for (let i = 1; i < votes.length; i++) expect(votes[i]!.score).toBeLessThanOrEqual(votes[i - 1]!.score);
		}
	});

	it("gives a runaway winner a bigger share than a dead heat", () => {
		expect(ballotShares([10, 0, 0, 0, 0])[0]!).toBeGreaterThan(ballotShares([10, 10, 10, 10, 9])[0]!);
		expect(ballotShares([5, 5, 5, 5])).toEqual([0.25, 0.25, 0.25, 0.25]);
		expect(ballotShares([])).toEqual([]);
	});

	it("judges the coach against what the roster said to expect, not the raw table", () => {
		const s = smallLeague("coty");
		advanceToPhase(s, engine, "playoffs");
		const a = computeAwards(s);
		expect(a.coachOfYear).toBeDefined();
		const c = a.coachOfYear!;
		expect(s.teams[c.teamId]?.coachId).toBe(c.coachId);
		const over = (teamId: string): number => (s.active!.teamTotals[teamId]?.wins ?? 0) - expectedWins(strengthShares(s).get(teamId) ?? 0.5, s.active!.regularMatchdays);
		for (const teamId of s.teamIds) {
			if (!s.teams[teamId]?.coachId) continue;
			expect(over(teamId)).toBeLessThanOrEqual(over(c.teamId) + 1e-9);
		}
	});

	it("measures improvement per appearance against the player's own line last season", () => {
		const s = smallLeague("mip");
		advanceToPhase(s, engine, "playoffs");
		const active = s.active!;
		const md = active.regularMatchdays;
		// Two players with the same season. One was poor last year; the other was
		// just as good but played half as often. Only the first has improved.
		const pair = [s.teams.t01!.roster[2]!, s.teams.t02!.roster[2]!].sort();
		const improved = pair[0]!;
		const available = pair[1]!;
		for (const pid of [improved, available]) {
			const t = emptyPlayerTotals(pid);
			t.gp = md;
			t.points = 300;
			active.playerTotals[pid] = t;
		}
		const priorOf = (points: number, gp: number) => {
			const t = emptyPlayerTotals("x");
			t.gp = gp;
			t.points = points;
			return t;
		};
		s.careers[improved]!.seasons = [{ season: s.season - 1, teamIds: [], regular: priorOf(20, md) }];
		s.careers[available]!.seasons = [{ season: s.season - 1, teamIds: [], regular: priorOf(150, Math.ceil(md / 2)) }];
		const a = computeAwards(s);
		expect(a.mostImproved).toBe(improved);
		// A rookie has no prior line and cannot enter.
		for (const pid of Object.keys(active.playerTotals)) {
			if (s.careers[pid]?.draft?.season === s.season) expect(a.mostImproved).not.toBe(pid);
		}
	});

	it("omits Most Improved rather than deciding it when nobody has a prior season", () => {
		const s = smallLeague("mip-none");
		advanceToPhase(s, engine, "playoffs");
		for (const c of Object.values(s.careers)) c.seasons = [];
		expect(computeAwards(s).mostImproved).toBeUndefined();
	});
});
