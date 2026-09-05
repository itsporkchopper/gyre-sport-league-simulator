import { describe, expect, it } from "vitest";
import { createEventSink } from "../src/engine/events";
import { createMatchState } from "../src/engine/positional/setup";
import { advanceProcedure, freePass, spin, startInterval, stillShot } from "../src/engine/positional/restarts";
import { resolveRuleset } from "../src/engine/ruleset";
import { Rng } from "../src/rng/Rng";
import { fixtureRequest } from "./fixtures/teams";
import { dist, radiusOf, vecOf } from "../src/engine/positional/state";

const fixture = () => {
	const rng = new Rng("procedure");
	const state = createMatchState(fixtureRequest(), resolveRuleset(), rng);
	const sink = createEventSink();
	spin(state, sink);
	return { state, sink, rng };
};

describe("physical procedures", () => {
	it("walks into Still Shot setup while the match clock stays frozen, then throws a visible flight", () => {
		const { state, sink, rng } = fixture();
		const before = [...state.players.values()].map((p) => ({ ...p.pos }));
		stillShot(state, sink, rng, "home", "major");
		expect([...state.players.values()].map((p) => p.pos)).toEqual(before);
		expect(sink.events.some((e) => e.kind === "stillShot" || e.kind === "score")).toBe(false);
		let steps = 0;
		while (state.stoppage && steps++ < 900) {
			const old = new Map([...state.players.values()].map((p) => [p.id, { ...p.pos }]));
			advanceProcedure(state, sink, rng, 0.1);
			for (const p of state.players.values()) expect(dist(p.pos, old.get(p.id)!)).toBeLessThan(0.8);
			expect(state.t).toBe(0);
			expect(state.clock).toBe(900);
		}
		expect(state.stoppage).toBeNull();
		expect(state.elapsedSec).toBeGreaterThan(10);
		expect(state.ball.kind).toBe("flight");
		expect(sink.events.some((e) => e.kind === "score")).toBe(false);
		expect(sink.events.at(-1)!.kind).toBe("clockStart");
		for (const p of state.players.values()) expect(p.line.secondsPlayed).toBe(0);
	});

	it("clears free passes to reachable legal positions with the running clock active", () => {
		const { state, sink, rng } = fixture();
		const home = state.players.get(state.teams.home.onPitch[3]!)!;
		home.pos = vecOf({ r: 5, bearing: 0 });
		state.teams.away.onPitch.slice(0, 3).forEach((id, i) => { state.players.get(id)!.pos = vecOf({ r: 4 + i, bearing: 90 + i * 20 }); });
		const marker = state.players.get(state.teams.away.onPitch[4]!)!;
		marker.pos = vecOf({ r: 8.4, bearing: 3 });
		freePass(state, sink, "home", home.pos, home);
		expect(radiusOf(state.stoppage!.targets[marker.id]!)).toBeGreaterThan(8);
		for (let i = 0; state.stoppage && i < 600; i++) advanceProcedure(state, sink, rng, 0.1);
		expect(state.stoppage).toBeNull();
		expect(state.t).toBeGreaterThan(0);
		expect(state.elapsedSec).toBeCloseTo(state.t);
		expect(state.ball.kind).toBe("held");
		for (const id of state.teams.away.onPitch) expect(dist(state.players.get(id)!.pos, home.pos)).toBeGreaterThanOrEqual(3);
	});

	it("uses a real five-minute interval without charging running playing time", () => {
		const { state, sink, rng } = fixture();
		state.elapsedSec = 900;
		state.t = 900;
		state.clock = 0;
		startInterval(state, 2);
		for (let i = 0; state.stoppage && i < 3100; i++) advanceProcedure(state, sink, rng, 0.1);
		expect(state.stoppage).toBeNull();
		expect(state.elapsedSec).toBeGreaterThanOrEqual(1200);
		expect(state.t).toBe(900);
		expect(state.clock).toBe(0);
		expect(state.heading).toBe(0);
	});
});
