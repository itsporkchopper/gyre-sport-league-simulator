import { describe, expect, it } from "vitest";
import { quickEngine } from "../src/engine/quick";
import { buildRequest } from "../src/demo/request";
import { Rng } from "../src/rng/Rng";
import { checkConservation } from "../src/stats/invariants";
import { generateLeague, generateTeam } from "../src/team/generate";
import { teamStrength } from "../src/team/strength";
import { fixtureRequest } from "./fixtures/teams";

describe("quick engine", () => {
	it("is deterministic and conservation-clean", () => {
		const a = quickEngine.simulate(fixtureRequest(), new Rng("q"));
		const b = quickEngine.simulate(fixtureRequest(), new Rng("q"));
		expect(a).toEqual(b);
		expect(a.engine).toBe("gyre-quick");
		expect(a.events).toBeUndefined();
		for (let i = 0; i < 200; i++) {
			const r = quickEngine.simulate(fixtureRequest(`q${i}`), new Rng(`q${i}`));
			expect(checkConservation(r), `match ${i}`).toEqual([]);
			expect(r.players).toHaveLength(24);
			expect(r.home.pointsByTurn.length).toBe(r.byTurn.length);
		}
	});

	it("lands near the measured positional shape", () => {
		const league = generateLeague(new Rng("quick-shape"), { teams: 16 });
		let pts = 0;
		let scores = 0;
		let homeWins = 0;
		let n = 0;
		const margins: number[] = [];
		for (let i = 0; i < 400; i++) {
			const h = league[i % 16]!;
			const a = league[(i * 7 + 3) % 16]!;
			if (h === a) continue;
			const r = quickEngine.simulate(buildRequest(`s${i}`, h, a), new Rng(`s${i}`));
			pts += r.score.home + r.score.away;
			scores += r.home.scores + r.away.scores;
			if (r.winner === "home") homeWins += 1;
			margins.push(r.score.home - r.score.away);
			n += 1;
		}
		const meanPts = pts / n;
		expect(meanPts).toBeGreaterThan(20);
		expect(meanPts).toBeLessThan(34);
		expect(scores / n).toBeGreaterThan(14);
		expect(scores / n).toBeLessThan(26);
		expect(homeWins / n).toBeGreaterThan(0.4);
		expect(homeWins / n).toBeLessThan(0.6);
		const mm = margins.reduce((s, x) => s + x, 0) / n;
		const sd = Math.sqrt(margins.reduce((s, x) => s + (x - mm) ** 2, 0) / n);
		expect(sd).toBeGreaterThan(5);
		expect(sd).toBeLessThan(13);
	});

	it("respects talent: a clearly stronger roster wins most of the time", () => {
		let strongWins = 0;
		const n = 300;
		for (let i = 0; i < n; i++) {
			const strong = generateTeam(new Rng(`strong${i}`), { id: "s", quality: 1.15 });
			const weak = generateTeam(new Rng(`weak${i}`), { id: "w", quality: 0.85 });
			expect(teamStrength(strong)).toBeGreaterThan(teamStrength(weak));
			const home = i % 2 === 0;
			const r = quickEngine.simulate(buildRequest(`t${i}`, home ? strong : weak, home ? weak : strong), new Rng(`t${i}`));
			if ((r.winner === "home") === home) strongWins += 1;
		}
		expect(strongWins / n).toBeGreaterThan(0.7);
		expect(strongWins / n).toBeLessThan(0.97);
	});

	it("simulates a full season's worth of matches in well under a second", () => {
		const league = generateLeague(new Rng("quick-speed"), { teams: 16 });
		const t0 = performance.now();
		for (let i = 0; i < 240; i++) quickEngine.simulate(buildRequest(`p${i}`, league[i % 16]!, league[(i * 5 + 1) % 16]!), new Rng(`p${i}`));
		expect(performance.now() - t0).toBeLessThan(1000);
	});
});
