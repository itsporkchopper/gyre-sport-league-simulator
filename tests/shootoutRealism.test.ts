import { expect, it } from "vitest";
import { fixtureRequest } from "./fixtures/teams";
import { createMatchState } from "../src/engine/positional/setup";
import { resolveRuleset } from "../src/engine/ruleset";
import { createEventSink } from "../src/engine/events";
import { MatchLoop } from "../src/engine/positional/loop";
import { Rng } from "../src/rng/Rng";

it("physically enters healthy bench nominees and never lets excluded or dismissed players shoot", () => {
	const request = fixtureRequest("shootout-entry", { ruleset: { turnSeconds: 0.1, suddenTurnMaxSeconds: 0.1 } });
	const rng = new Rng("shootout-entry");
	const state = createMatchState(request, resolveRuleset(request.ruleset), rng);
	const [excluded, dismissed, nominee] = state.teams.home.bench;
	state.players.get(excluded!)!.excludedUntilT = 120;
	state.players.get(dismissed!)!.dismissed = true;
	state.teams.home.stillShotOrder = [excluded!, dismissed!, nominee!];
	const sink = createEventSink();
	let sawEntry = false;
	let sawNomineeThrow = false;
	const result = new MatchLoop(state, { sink, rng, onFrame(s) {
		const p = s.players.get(nominee!)!;
		if (p.transition === "entering") { sawEntry = true; if (Math.hypot(p.pos.x, p.pos.y) >= 18) expect(p.onPitch).toBe(false); }
		for (const side of ["home", "away"] as const) expect(s.teams[side].onPitch.length).toBeLessThanOrEqual(7);
		if (s.ball.kind === "flight" && s.ball.resolution.kind === "stillShot") {
			const shooter = s.players.get(s.ball.by)!;
			expect(shooter.onPitch).toBe(true);
			expect(shooter.excludedUntilT).toBeNull();
			expect(shooter.dismissed).toBe(false);
			if (shooter.id === nominee) sawNomineeThrow = true;
		}
	} }, request.matchId).run();
	expect(result.method).toBe("shootout");
	expect(sawEntry).toBe(true);
	expect(sawNomineeThrow).toBe(true);
	expect(state.score[0]).not.toBe(state.score[1]);
});
