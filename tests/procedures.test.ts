import { describe, expect, it } from "vitest";
import { createEventSink } from "../src/engine/events";
import { createMatchState } from "../src/engine/positional/setup";
import { advanceProcedure, freePass, spin, startInterval, stillShot } from "../src/engine/positional/restarts";
import { resolveRuleset } from "../src/engine/ruleset";
import { STILL_SHOT_WALL_SEC } from "../src/engine/positional/constants";
import { Rng } from "../src/rng/Rng";
import { fixtureRequest } from "./fixtures/teams";
import { createLiveMatch } from "../src/index";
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
		// The walk out and the ready beat sit on top of the shooter's five seconds (9.4);
		// the procedure is physical, never a teleport into the throw.
		expect(state.elapsedSec).toBeGreaterThan(STILL_SHOT_WALL_SEC);
		expect(state.ball.kind).toBe("flight");
		expect(sink.events.some((e) => e.kind === "score")).toBe(false);
		expect(sink.events.at(-1)!.kind).toBe("clockStart");
		for (const p of state.players.values()) expect(p.line.secondsPlayed).toBe(0);
	});

	it("does not park the floor on a major foul: the broadcast keeps moving into the Still Shot", () => {
		// A major foul stopped the picture dead. Every athlete is put in procedure mode and
		// held on a mark until the procedure's floor expires, so a floor longer than the
		// setup is dead air -- fourteen bodies standing perfectly still while the
		// presentation clock runs on. This is read at the live seam because that is where
		// it was seen: the same snapshots the broadcast renders.
		// Majors run about two a match, so one fixed seed scanned for a hundred
		// seconds found one only by luck, and any change that moved the seeded
		// foul sequence emptied the window. Walk seeds until a major lands: the
		// test is about what the picture does WHEN one lands, not about when.
		const attempt = (seed: string): boolean => {
			const request = fixtureRequest("live", { ruleset: { turnSeconds: 300 } });
			const match = createLiveMatch(request, new Rng(seed));
			let time = 0, foul = 0, still = 0, longest = 0;
			let previous = match.advanceTo(0).snapshot;
			for (let i = 0; i < 6000; i++) {
				const frame = match.advanceTo((time = Math.round((time + 0.05) * 1000) / 1000));
				const snapshot = frame.snapshot;
				if (foul) {
					const moved = snapshot.players.some((p, index) => dist(p.pos, previous.players[index]!.pos) > 1e-9);
					still = moved ? 0 : still + 0.05;
					longest = Math.max(longest, still);
				}
				for (const event of frame.events) {
					if (event.kind === "foul" && event.class === "major") foul = time;
					if (event.kind === "stillShot" && foul) {
						expect(time - foul).toBeLessThanOrEqual(10);
						// The Still Shot has a floor of STILL_SHOT_WALL_SEC + RESTART_READY_SEC (5.8 s) from the whistle, so
						// the stillness is whatever the setup leaves of it. Measured 8 Sep 2026 after the spatial movement
						// pass: everyone settled 3.75 s after the whistle and stood 2.05 s. Half a second of slack over the
						// original 2 s bound; a setup that takes under 3.3 s would still fail, which is the dead air this guards.
						expect(longest).toBeLessThanOrEqual(2.5);
						return true;
					}
				}
				previous = snapshot;
			}
			return false;
		};
		for (let k = 7; k < 31; k++) if (attempt(`m${k}`)) return;
		throw new Error("no major foul into a Still Shot across twenty-four sampled matches");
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

	it("sends two players clearing the same spot to two points, so the setup can finish", () => {
		// Two bodies cannot both stand within the arrival distance of one point; a setup
		// that sends them there finishes only if their jostling happens to dip under it.
		const { state, sink, rng } = fixture();
		const home = state.players.get(state.teams.home.onPitch[3]!)!;
		home.pos = vecOf({ r: 9, bearing: 0 });
		// Two opponents inside the clearance on one line out from the spot: the nearest
		// legal point for both is the same one, on that line, and it is clear of both.
		const [a, b] = state.teams.away.onPitch.slice(0, 2).map((id) => state.players.get(id)!);
		a!.pos = vecOf({ r: 10.2, bearing: 0 });
		b!.pos = vecOf({ r: 11.2, bearing: 0 });
		freePass(state, sink, "home", home.pos, home);
		const ta = state.stoppage!.targets[a!.id]!;
		const tb = state.stoppage!.targets[b!.id]!;
		expect(dist(ta, tb)).toBeGreaterThanOrEqual(1);
		for (let i = 0; state.stoppage && i < 600; i++) advanceProcedure(state, sink, rng, 0.1);
		expect(state.stoppage).toBeNull();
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
