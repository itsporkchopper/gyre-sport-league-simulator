import { describe, expect, it } from "vitest";
import { GYRE_COMPOSITE_KEYS, type GyreCompositeKey } from "../src/attributes/composites";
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

	/*
	 * Quality is a per-player draw, not a guarantee, so a 1.15 roster is not
	 * ALWAYS stronger than a 0.85 one - with `gauss(talent, 0.15)` per player
	 * an occasional pair inverts, and asserting the ordering on every one of
	 * 300 seeds was passing by luck rather than by construction. What the
	 * engine owes us is that the roster which really is stronger usually wins,
	 * so the ordering is now a measured precondition and the win share is read
	 * only over the pairs where it holds.
	 */
	it("respects talent: a clearly stronger roster wins most of the time", () => {
		let strongWins = 0;
		let gapped = 0;
		const n = 300;
		for (let i = 0; i < n; i++) {
			const strong = generateTeam(new Rng(`strong${i}`), { id: "s", quality: 1.15 });
			const weak = generateTeam(new Rng(`weak${i}`), { id: "w", quality: 0.85 });
			if (teamStrength(strong) <= teamStrength(weak)) continue;
			gapped += 1;
			const home = i % 2 === 0;
			const r = quickEngine.simulate(buildRequest(`t${i}`, home ? strong : weak, home ? weak : strong), new Rng(`t${i}`));
			if ((r.winner === "home") === home) strongWins += 1;
		}
		expect(gapped / n, "quality should order rosters in all but a handful of pairs").toBeGreaterThan(0.99);
		expect(strongWins / gapped).toBeGreaterThan(0.7);
		expect(strongWins / gapped).toBeLessThan(0.97);
	});

	it("simulates a full season's worth of matches in well under a second", () => {
		const league = generateLeague(new Rng("quick-speed"), { teams: 16 });
		const t0 = performance.now();
		for (let i = 0; i < 240; i++) quickEngine.simulate(buildRequest(`p${i}`, league[i % 16]!, league[(i * 5 + 1) % 16]!), new Rng(`p${i}`));
		expect(performance.now() - t0).toBeLessThan(1000);
	});
});

/*
 * Every composite must be consulted, or half the rating sheet is decoration.
 *
 * `attackOf`/`defenceOf` once read eight of the seventeen composites, so a
 * quick-sim season could not tell a fast, sure-handed, disciplined roster from
 * a clumsy one: catching, ballSecurity, groundBall, speed, acceleration,
 * endurance, orbitEndurance, discipline, aggression, workRate, strength and
 * height all resolved to nothing. This pins the inverse - lifting any single
 * composite on one side moves that side's scoring - and pins the two
 * exclusions as deliberate rather than forgotten.
 */
describe("quick engine composite coverage", () => {
	const INERT_BY_DESIGN: ReadonlySet<GyreCompositeKey> = new Set(["steadiness", "robustness"]);

	const meanMarginWith = (key: GyreCompositeKey, delta: number): number => {
		let total = 0;
		const n = 200;
		for (let i = 0; i < n; i++) {
			const req = fixtureRequest(`cov${i}`);
			const home = {
				...req.home,
				roster: req.home.roster.map((p) => ({ ...p, composites: { ...p.composites, [key]: p.composites[key] + delta } })),
			};
			const r = quickEngine.simulate({ ...req, home }, new Rng(`cov${i}`));
			total += r.score.home - r.score.away;
		}
		return total / n;
	};

	for (const key of GYRE_COMPOSITE_KEYS) {
		const inert = INERT_BY_DESIGN.has(key);
		it(`${inert ? "deliberately ignores" : "reads"} ${key}`, () => {
			const swing = meanMarginWith(key, 12) - meanMarginWith(key, -12);
			if (inert) expect(swing).toBe(0);
			else expect(swing, `${key} moved the margin by ${swing.toFixed(3)}`).toBeGreaterThan(0.25);
		});
	}
});
