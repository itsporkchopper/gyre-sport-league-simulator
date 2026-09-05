import { expect, it } from "vitest";
import { fixtureLeague, fixtureRequest } from "./fixtures/teams";
import { buildRequest } from "../src/demo/request";
import { createMatchState } from "../src/engine/positional/setup";
import { resolveRuleset } from "../src/engine/ruleset";
import { createEventSink } from "../src/engine/events";
import { MatchLoop } from "../src/engine/positional/loop";
import { startGateTransition } from "../src/engine/positional/movement";
import { Rng } from "../src/rng/Rng";

it("term:9 can finish the interval substitution beside a full Cinder", () => {
	const league = fixtureLeague("term", 6);
	const request = buildRequest("t9", league[3]!, league[4]!);
	const rng = new Rng("term:9");
	const state = createMatchState(request, resolveRuleset(), rng);
	let prepStarted: number | null = null;
	const result = new MatchLoop(state, { sink: createEventSink(), rng, onFrame(s) {
		if (s.phase === "interval" && !s.stoppage) {
			prepStarted ??= s.elapsedSec;
			if (s.elapsedSec - prepStarted > 90) throw new Error("interval roster movement has stalled for 90 seconds");
		} else prepStarted = null;
	} }, request.matchId).run();
	expect(result.durationSec).toBeGreaterThanOrEqual(2700);
});

it.each(["walking", "entering"] as const)("completes a %s substitution during the interval and fields its replacement next Turn", phase => {
	const request = fixtureRequest("interval-sub", { ruleset: { turnSeconds: 1, suddenTurnMaxSeconds: 1 } });
	const rng = new Rng("interval-sub");
	const state = createMatchState(request, resolveRuleset(request.ruleset), rng);
	const sink = createEventSink();
	const team = state.teams.home;
	const outgoing = state.players.get(team.slots.S1!)!;
	const incoming = state.players.get(team.bench[0]!)!;
	let injected = false;
	let verified = false;
	new MatchLoop(state, { sink, rng, onFrame(s) {
		if (!injected && s.turn === 1 && s.clock === 0) {
			injected = true;
			team.sub = { out: outgoing.id, in: incoming.id, slot: "S1", phase, startedT: s.elapsedSec };
			if (phase === "walking") startGateTransition(s, outgoing, "leaving");
			else {
				outgoing.onPitch = false; outgoing.slot = null; outgoing.pos = { x: 0, y: 18.8 };
				team.onPitch = team.onPitch.filter(id => id !== outgoing.id);
				team.bench.push(outgoing.id); team.slots.S1 = incoming.id; incoming.slot = "S1";
				startGateTransition(s, incoming, "entering");
			}
		}
		if (!verified && s.turn === 2 && s.phase === "play") {
			verified = true;
			expect(team.onPitch).toHaveLength(7);
			expect(team.onPitch).toContain(incoming.id);
			expect(team.onPitch).not.toContain(outgoing.id);
			expect(team.slots.S1).toBe(incoming.id);
			expect(team.sub).toBeNull();
			expect(sink.events.some(e => e.kind === "sub" && e.in === incoming.id && e.out === outgoing.id)).toBe(true);
			expect(s.elapsedSec).toBeLessThan(303);
		}
	} }, request.matchId).run();
	expect(injected).toBe(true);
	expect(verified).toBe(true);
});
