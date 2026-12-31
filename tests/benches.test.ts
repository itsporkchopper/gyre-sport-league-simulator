/**
 * Law 1.3: the teams change benches, and so gates, between Turns 1 and 2. The
 * gate used to move without the bench: anybody who had sat out Turn 1 was still
 * at the old one, and when called jogged half a lap of the coping to the new
 * gate while the side played a body short for twelve seconds.
 */
import { describe, expect, it } from "vitest";
import { signedDelta } from "../src/geometry/angles";
import { createEventSink } from "../src/engine/events";
import { MatchLoop } from "../src/engine/positional/loop";
import { createMatchState } from "../src/engine/positional/setup";
import { polarOf, type MatchState } from "../src/engine/positional/state";
import { resolveRuleset } from "../src/engine/ruleset";
import { Rng } from "../src/rng/Rng";
import { fixtureRequest } from "./fixtures/teams";

describe("changing benches (1.3)", () => {
	it("has everybody who is off sitting at their own gate in every Turn", () => {
		const request = fixtureRequest("benches");
		const rng = new Rng("benches");
		const seen = new Map<number, number>();
		let worst = 0;
		const onFrame = (s: MatchState): void => {
			if (s.phase === "interval") return;
			for (const p of s.players.values()) {
				if (p.onPitch || p.transition) continue;
				worst = Math.max(worst, Math.abs(signedDelta(polarOf(p.pos).bearing, s.teams[p.side].gateBearing)));
				seen.set(s.turn, (seen.get(s.turn) ?? 0) + 1);
			}
		};
		const state = createMatchState(request, resolveRuleset(request.ruleset), rng);
		new MatchLoop(state, { sink: createEventSink(), rng, onFrame }, request.matchId).run();
		for (const turn of [1, 2, 3]) expect(seen.get(turn) ?? 0).toBeGreaterThan(0);
		expect(worst).toBeLessThan(5);
	});
});
