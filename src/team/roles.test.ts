import { describe, expect, it } from "vitest";
import { MOLDS } from "../player/archetypes";
import { generatePlayer } from "../player/generate";
import { Rng } from "../rng/Rng";
import { attrsOfPlayer, generateLeague, generateTeam } from "./generate";
import { assignLineup, buildDepthChart, lineupIds, roleFits } from "./roles";
import { teamStrength } from "./strength";
import { SLOT_IDS } from "./types";

describe("roles and lineups", () => {
	it("each mold's players fit their intended role most of the time", () => {
		const rng = new Rng("fit");
		for (const mold of MOLDS) {
			if (mold.role === "any") continue;
			let hits = 0;
			const n = 300;
			for (let i = 0; i < n; i++) {
				const p = generatePlayer(rng.fork(`${mold.id}:${i}`), { id: `${mold.id}${i}`, archetype: mold.id });
				const fits = roleFits(attrsOfPlayer(p));
				const best = (Object.entries(fits) as [string, number][]).sort((a, b) => b[1] - a[1])[0]![0];
				if (best === mold.role) hits++;
			}
			// The jabber is a hybrid offensive pivot by design and spreads across P/S/R.
			expect(hits / n, `${mold.id} -> ${mold.role}: ${hits}/${n}`).toBeGreaterThan(mold.id === "jabber" ? 0.33 : 0.5);
		}
	});

	it("assigns seven distinct players deterministically", () => {
		const team = generateTeam(new Rng("team"), { id: "t1" });
		const ids = lineupIds(team.depthChart.starters);
		expect(new Set(ids).size).toBe(7);
		expect(team.depthChart.starters.bandHolder).toBe(team.depthChart.starters.slots.W);
		const again = generateTeam(new Rng("team"), { id: "t1" });
		expect(again.depthChart).toEqual(team.depthChart);
		for (const s of SLOT_IDS) expect(team.attrs[team.depthChart.starters.slots[s]]).toBeDefined();
	});

	it("builds nominees, bench and closing sevens", () => {
		const team = generateTeam(new Rng("team2"), { id: "t2" });
		const dc = team.depthChart;
		expect(dc.stillShotOrder).toHaveLength(3);
		expect(new Set(dc.stillShotOrder).size).toBe(3);
		expect(dc.bench).toHaveLength(5);
		expect(new Set(lineupIds(dc.closingSeven.leading)).size).toBe(7);
		expect(new Set(lineupIds(dc.closingSeven.trailing)).size).toBe(7);
		expect(Object.keys(dc.minutesTarget)).toHaveLength(12);
	});

	it("rejects short rosters", () => {
		expect(() => assignLineup([])).toThrow();
	});

	it("league quality is monotone in team strength", () => {
		const league = generateLeague(new Rng("league"), { teams: 24, spreadSd: 0.12 });
		const sorted = [...league].sort((a, b) => a.quality - b.quality);
		const low = sorted.slice(0, 8).map(teamStrength);
		const high = sorted.slice(-8).map(teamStrength);
		const m = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;
		expect(m(high)).toBeGreaterThan(m(low) + 2.5);
	});
});
