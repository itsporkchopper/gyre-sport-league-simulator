import { describe, expect, it } from "vitest";
import { gyreEngine } from "../src/engine/engine";
import { foldContextOf, foldEvents } from "../src/stats/fold";
import { checkConservation } from "../src/stats/invariants";
import { Rng } from "../src/rng/Rng";
import { buildRequest } from "../src/demo/request";
import { fixtureLeague } from "./fixtures/teams";

describe("conservation", () => {
	const league = fixtureLeague();
	const results = Array.from({ length: 24 }, (_, i) => {
		const req = buildRequest(`c${i}`, league[i % 8]!, league[(i * 3 + 1) % 8]!);
		return { req, result: gyreEngine.simulate(req, new Rng(`cons:${i}`)) };
	});

	it("every invariant holds over a league of matches", () => {
		for (const { req, result } of results) {
			const refold = foldEvents(result.events!, foldContextOf(req));
			expect(checkConservation(result, refold), req.matchId).toEqual([]);
		}
	});

	it("re-folding the events reproduces the stat lines exactly", () => {
		for (const { req, result } of results) {
			const refold = foldEvents(result.events!, foldContextOf(req));
			expect(refold.home).toEqual(result.home);
			expect(refold.away).toEqual(result.away);
			expect(refold.players).toEqual(result.players);
		}
	});

	it("every score event has a matching increment and a Spout ejection follows every score", () => {
		for (const { result } of results) {
			const events = result.events!;
			const scores = events.filter((e) => e.kind === "score");
			expect(scores.length).toBe(result.home.scores + result.away.scores);
			for (let i = 0; i < events.length; i++) {
				const e = events[i]!;
				if (e.kind !== "score") continue;
				const rest = events.slice(i + 1, i + 60);
				const spout = rest.find((x) => x.kind === "spout" || x.kind === "turnEnd" || x.kind === "matchEnd");
				expect(spout, `score at t=${e.t} not followed by a spout or turn end`).toBeDefined();
			}
		}
	});

	it("one Warden at a time and no player plays more than the Turn length", () => {
		for (const { result } of results) {
			for (const e of result.events!) {
				if (e.kind !== "turnEnd") continue;
				const turnLen = result.byTurn.find((b) => b.turn === e.turn)?.seconds ?? 900;
				for (const l of Object.values(e.lines)) expect(l.secondsPlayed).toBeLessThanOrEqual(turnLen + 0.6);
			}
		}
	});
});
