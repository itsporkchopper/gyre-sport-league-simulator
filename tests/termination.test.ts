import { describe, expect, it } from "vitest";
import { gyreEngine } from "../src/engine/engine";
import { DT } from "../src/engine/positional/constants";
import { makeComposites } from "../src/attributes/composites";
import { Rng } from "../src/rng/Rng";
import { buildRequest } from "../src/demo/request";
import type { MatchRequest } from "../src/engine/types";
import { fixtureLeague, fixtureRequest } from "./fixtures/teams";

describe("termination", () => {
	it("every pairing terminates, Turns end on the clock, and tick counts are bounded", () => {
		const league = fixtureLeague("term", 6);
		for (let i = 0; i < 30; i++) {
			const req = buildRequest(`t${i}`, league[i % 6]!, league[(i * 5 + 1) % 6]!);
			const { result, telemetry } = gyreEngine.simulateDetailed!(req, new Rng(`term:${i}`));
			expect(result.byTurn.length).toBeGreaterThanOrEqual(3);
			expect(result.byTurn.length).toBeLessThanOrEqual(5);
			for (const b of result.byTurn.slice(0, 3)) expect(b.seconds).toBeCloseTo(900, 3);
			for (const e of result.events!) if (e.kind === "turnEnd" && e.turn <= 3) expect(e.clock).toBe(0);
			if (result.method !== "regulation") {
				const sudden = result.byTurn[3]!;
				expect(sudden.seconds).toBeLessThanOrEqual(600 + 1e-6);
			}
			// 2700 running seconds at 50 Hz is 135,000 ticks; stoppages and a Sudden Turn add to that.
			expect(telemetry.ticks).toBeLessThan(400_000);
			expect(telemetry.maxDtSec).toBeLessThanOrEqual(DT + 1e-9);
		}
	});

	it("a Sudden Turn ends on the first score or at ten minutes", () => {
		// Force a tie: play a fixture and look for suddenTurn results across seeds.
		let seen = 0;
		for (let i = 0; i < 40 && seen < 2; i++) {
			const r = gyreEngine.simulate(fixtureRequest(`s${i}`), new Rng(`sudden:${i}`));
			if (r.method === "regulation") continue;
			seen += 1;
			const t4 = r.byTurn[3]!;
			const scoresInT4 = t4.home + t4.away;
			if (r.method === "suddenTurn") expect(scoresInT4).toBeGreaterThan(0);
			else expect(r.byTurn.length).toBe(5);
			expect(r.winner).toBe(r.score.home > r.score.away ? "home" : "away");
		}
	});

	it("degenerate rosters terminate", () => {
		const base = fixtureRequest("deg");
		const flat = (v: number): MatchRequest => ({
			...base,
			home: { ...base.home, roster: base.home.roster.map((p) => ({ ...p, composites: makeComposites(v) })) },
			away: { ...base.away, roster: base.away.roster.map((p) => ({ ...p, composites: makeComposites(100 - v) })) },
		});
		for (const v of [0, 100, 50]) {
			const r = gyreEngine.simulate(flat(v), new Rng(`deg:${v}`));
			expect(r.durationSec).toBeGreaterThanOrEqual(2700);
		}
	});
});
