import { describe, expect, it } from "vitest";
import { Rng } from "../src/rng/Rng";
import { snapshotOf } from "../src/engine/live";
import { createMatchState } from "../src/engine/positional/setup";
import { resolveRuleset } from "../src/engine/ruleset";
import { fixtureRequest } from "./fixtures/teams";
import { createFilmCollector, sampleMatchFilm } from "../src/engine/film";
import { createMatchFilm, gyreEngine } from "../src/engine/engine";

const stateForFilm = () => createMatchState(fixtureRequest(), resolveRuleset(), new Rng("film"));

describe("visual match snapshots", () => {
	it("shows the releasing player's throw direction and action on the elapsed clock", () => {
		const state = stateForFilm();
		const p = [...state.players.values()].find((p) => p.onPitch)!;
		p.pos = { x: 0, y: 8 };
		p.vel = { x: 0, y: 0 };
		state.elapsedSec = 10.1;
		state.ball = {
			kind: "flight", by: p.id, side: p.side, purpose: "pass", from: { x: 0, y: 8 }, to: { x: 5, y: 8 },
			releaseT: 10, arriveT: 11, intended: null, copingBearing: null, resolution: { kind: "loose", origin: "drop" }, timeBase: "elapsed",
		};
		const actor = snapshotOf(state).players.find((x) => x.id === p.id)!;
		expect(actor.action).toBe("pass");
		expect(actor.facing).toBe(90);
	});

	it("keeps a marker's eyes on his man while he travels somewhere else", () => {
		// Facing used to be the bearing of the velocity, always, so every athlete on the
		// floor ran where they looked. A defender does not: holding an angle means
		// travelling across the chest with the eyes still on the man, and the rig reads
		// the travel against the facing to know which gait that is.
		const state = stateForFilm();
		const defence = state.possession.side === "home" ? "away" : "home";
		const marker = [...state.players.values()].find((p) => p.onPitch && p.side === defence && !p.isWarden && p.slot)!;
		const mark = [...state.players.values()].find((p) => p.onPitch && p.side !== defence && !p.isWarden)!;
		state.teams[defence].marks = { ...state.teams[defence].marks, [marker.slot!]: mark.id };
		marker.pos = { x: 0, y: 8 };
		mark.pos = { x: 4, y: 8 };
		marker.mode = "formation";
		// Sliding: travelling square to the man, slowly enough to hold the angle.
		marker.vel = { x: 0, y: 1 };
		const sliding = snapshotOf(state).players.find((x) => x.id === marker.id)!;
		expect(sliding.facing).toBeCloseTo(90, 5);
		// Beaten for pace: the angle is gone and the athlete turns and races for the ground.
		marker.vel = { x: 0, y: 6 };
		const running = snapshotOf(state).players.find((x) => x.id === marker.id)!;
		expect(Math.abs(running.facing - 0)).toBeLessThan(20);
	});

	it("provides an elapsed timeline and physical ball state without exposing mutable state", () => {
		const state = createMatchState(fixtureRequest(), resolveRuleset(), new Rng("visual-contract"));
		const frame = snapshotOf(state);
		expect(frame).toHaveProperty("elapsedSec", 0);
		expect(frame).toHaveProperty("phase");
		expect(frame.ball).toHaveProperty("height");
		expect(frame.ball).toHaveProperty("velocity");
		expect(frame.players[0]).toHaveProperty("facing");
		expect(frame.players[0]).toHaveProperty("action");
		frame.players[0]!.pos.x = 100;
		expect([...state.players.values()][0]!.pos.x).not.toBe(100);
	});
});

describe("match film", () => {
	it("continues a ground roll up to its pickup contact instead of freezing before ownership changes", () => {
		const state = stateForFilm();
		const collector = createFilmCollector();
		const p = [...state.players.values()].find((p) => p.onPitch)!;
		state.ball = { kind: "ground", pos: { x: 0, y: 9 }, vel: { x: 0, y: 1 }, lastTouch: p.id, lastTouchSide: p.side, sinceT: 0, fromSpout: null, decel: 0, origin: "loose" };
		collector.capture(state);
		state.t = state.elapsedSec = 0.1;
		state.ball = { kind: "held", by: p.id, heldSinceT: 0.1, steps: 0, releaseUsed: false, action: null, actionEndT: null, gather: { from: { x: 0, y: 9.1 }, height: 0.09, startedT: 0.1, durationSec: 0.25 } };
		collector.capture(state);
		const beforePickup = sampleMatchFilm(collector, 0.05)!;
		expect(beforePickup.ball.kind).toBe("ground");
		expect(beforePickup.ball.pos!.y).toBeCloseTo(9.05);
	});

	it("carries a pickup from ground contact to the moving hand without a positional or height snap", () => {
		const state = stateForFilm();
		const collector = createFilmCollector();
		const p = [...state.players.values()].find((p) => p.onPitch)!;
		p.pos = { x: 0, y: 10 };
		p.vel = { x: 2, y: 0 };
		state.ball = {
			kind: "held", by: p.id, heldSinceT: 0, steps: 0, releaseUsed: false, action: null, actionEndT: null,
			gather: { from: { x: 0, y: 9 }, height: 0.09, startedT: 0, durationSec: 0.25 },
		};
		collector.capture(state);
		state.t = state.elapsedSec = 0.5;
		p.pos.x = 1;
		collector.capture(state);
		const midway = sampleMatchFilm(collector, 0.125)!;
		expect(midway.ball.pos).toEqual({ x: 0.125, y: 9.5 });
		expect(midway.ball.height).toBeCloseTo(0.895);
		expect(sampleMatchFilm(collector, 0.25)!.ball.pos).toEqual({ x: 0.5, y: 10 });
	});

	it("publishes actual defender contact without showing a block before the contact frame", () => {
		const state = stateForFilm();
		const collector = createFilmCollector();
		const [shooter, defender] = [...state.players.values()].filter((p) => p.onPitch);
		state.ball = {
			kind: "flight", by: shooter!.id, side: shooter!.side, purpose: "shot", from: { x: 0, y: 8 }, to: { x: 0, y: 1 },
			releaseT: 0, arriveT: 1, intended: null, copingBearing: null, resolution: { kind: "loose", origin: "drop" },
			touch: { by: defender!.id, atT: 0.5, resolved: false },
		};
		collector.capture(state);
		state.t = state.elapsedSec = 0.5;
		state.ball.touch!.resolved = true;
		collector.capture(state);
		expect(sampleMatchFilm(collector, 0.49)!.players.find((p) => p.id === defender!.id)!.action).not.toBe("block");
		const contact = sampleMatchFilm(collector, 0.5)!;
		expect(contact.ball.flight?.touch).toEqual({ by: defender!.id, atT: 0.5, resolved: true });
		expect(contact.players.find((p) => p.id === defender!.id)!.action).toBe("block");
		expect(collector.frames[0]!.ball.flight?.touch?.resolved).toBe(false);
	});

	it("records a complete match independently of playback and associates events with elapsed time", () => {
		const request = fixtureRequest("recorded", { ruleset: { turnSeconds: 5, suddenTurnMaxSeconds: 3 } });
		// The test wants every phase on film, and only a match level after its Turns has a shootout: walk seeds until one is.
		const seed = Array.from({ length: 20 }, (_, i) => `recorded:${i}`).find((k) => gyreEngine.simulate(request, new Rng(k)).method === "shootout");
		if (!seed) throw new Error("no shootout across twenty sampled matches");
		const film = createMatchFilm(request, new Rng(seed));
		expect(film.result).toEqual(gyreEngine.simulate(request, new Rng(seed)));
		expect(film.frames.length).toBeGreaterThan(30);
		expect(film.frames.at(-1)!.phase).toBe("finished");
		expect(film.frames.some((f) => f.phase === "interval")).toBe(true);
		expect(film.frames.some((f) => f.phase === "shootout" && f.ball.kind === "flight")).toBe(true);
		expect(film.events).toEqual(film.result.events);
		for (let i = 1; i < film.frames.length; i++) expect(film.frames[i]!.elapsedSec).toBeGreaterThanOrEqual(film.frames[i - 1]!.elapsedSec);
		for (const event of film.events) {
			expect(event.elapsedSec).toEqual(expect.any(Number));
			expect(film.frames.some((f) => Math.abs(f.elapsedSec - event.elapsedSec!) < 0.011)).toBe(true);
		}
		const finish = film.frames.at(-1)!;
		expect(finish.elapsedSec).toBeGreaterThan(finish.t);
		expect(sampleMatchFilm(film, finish.elapsedSec)).toEqual(finish);
	});

	it("retains every detached frame, including event boundaries at the same instant", () => {
		const state = stateForFilm();
		const collector = createFilmCollector();
		collector.capture(state);
		state.score[0] = 1;
		collector.capture(state);
		state.elapsedSec = 1;
		collector.capture(state);
		expect(collector.frames).toHaveLength(3);
		expect(collector.frames[0]!.score.home).toBe(0);
		expect(sampleMatchFilm(collector, 0)!.score.home).toBe(1);
	});

	it("keeps a gate entrant visible and moving before they count as on pitch", () => {
		const state = stateForFilm();
		const collector = createFilmCollector();
		const entrant = [...state.players.values()].find((p) => !p.onPitch)!;
		entrant.transition = "entering";
		entrant.pos = { x: 0, y: 18.4 };
		collector.capture(state);
		entrant.onPitch = true;
		delete entrant.transition;
		entrant.pos = { x: 0, y: 17.6 };
		state.elapsedSec = state.t = 1;
		collector.capture(state);
		const actor = sampleMatchFilm(collector, 0.5)!.players.find((p) => p.id === entrant.id)!;
		expect(actor.visible).toBe(true);
		expect(actor.onPitch).toBe(false);
		expect(actor.action).toBe("procedure");
		expect(actor.pos.y).toBe(18);
	});

	it("smooths movement and heading without revealing the next score or ownership early", () => {
		const state = stateForFilm();
		const collector = createFilmCollector();
		const p = [...state.players.values()].find((p) => p.onPitch)!;
		p.pos = { x: 0, y: 10 };
		state.heading = 359;
		state.ball = { kind: "held", by: p.id, heldSinceT: 0, steps: 0, releaseUsed: false, actionEndT: null, action: null };
		collector.capture(state);
		p.pos = { x: 2, y: 10 };
		state.t = state.elapsedSec = 1;
		state.heading = 1;
		state.score[0] = 2;
		state.ball = { kind: "transit", enteredT: 1, exitT: 2.5, entryHeading: 1, scoredBy: "home" };
		collector.capture(state);
		const sampled = sampleMatchFilm(collector, 0.5)!;
		expect(sampled.players.find((x) => x.id === p.id)!.pos).toEqual({ x: 1, y: 10 });
		expect(sampled.heading).toBe(0);
		expect(sampled.score.home).toBe(0);
		expect(sampled.ball.carrier).toBe(p.id);
		expect(sampled.ball.pos).toEqual({ x: 1, y: 10 });
		expect(sampleMatchFilm(collector, 1)!.score.home).toBe(2);
		sampled.players[0]!.pos.x = 100;
		expect(collector.frames[0]!.players[0]!.pos.x).not.toBe(100);
	});

	it("samples a wall trajectory at its bounce rather than cutting across the two endpoint frames", () => {
		const state = stateForFilm();
		const collector = createFilmCollector();
		state.ball = {
			kind: "flight", by: "passer", side: "home", purpose: "wallPass", from: { x: 0, y: 6 }, to: { x: 0, y: 10 },
			releaseT: 0, arriveT: 2, intended: "receiver", copingBearing: 0, resolution: { kind: "loose", origin: "drop" },
			trajectory: [
				{ from: { x: 0, y: 6 }, to: { x: 0, y: 18 }, startT: 0, endT: 1, startHeight: 0.5, endHeight: 0.5, gravity: 0 },
				{ from: { x: 0, y: 18 }, to: { x: 0, y: 10 }, startT: 1, endT: 2, startHeight: 0.5, endHeight: 0.5, gravity: 0 },
			],
		};
		collector.capture(state);
		state.t = state.elapsedSec = 2;
		collector.capture(state);
		expect(sampleMatchFilm(collector, 1)!.ball.pos).toEqual({ x: 0, y: 18 });
		expect(sampleMatchFilm(collector, 1.5)!.ball.pos).toEqual({ x: 0, y: 14 });
	});

	it("advances a stopped-clock flight on elapsed time and leaves the match clock frozen", () => {
		const state = stateForFilm();
		const collector = createFilmCollector();
		state.phase = "shootout";
		state.elapsedSec = 10;
		state.ball = {
			kind: "flight", by: "shooter", side: "home", purpose: "shot", from: { x: 0, y: 8 }, to: { x: 0, y: 1 },
			releaseT: 10, arriveT: 11, intended: null, copingBearing: null, resolution: { kind: "loose", origin: "drop" }, timeBase: "elapsed",
			trajectory: [{ from: { x: 0, y: 8 }, to: { x: 0, y: 1 }, startT: 10, endT: 11, startHeight: 1.5, endHeight: 1.5, gravity: 0 }],
		};
		collector.capture(state);
		state.elapsedSec = 11;
		collector.capture(state);
		const sampled = sampleMatchFilm(collector, 10.5)!;
		expect(sampled.elapsedSec).toBe(10.5);
		expect(sampled.t).toBe(0);
		expect(sampled.clock).toBe(state.clock);
		expect(sampled.ball.pos).toEqual({ x: 0, y: 4.5 });
	});

	it("keeps a final shot moving until the completion boundary", () => {
		const state = stateForFilm();
		const collector = createFilmCollector();
		state.ball = {
			kind: "flight", by: "shooter", side: "home", purpose: "shot", from: { x: 0, y: 8 }, to: { x: 0, y: 1 },
			releaseT: 0, arriveT: 1, intended: null, copingBearing: null, resolution: { kind: "loose", origin: "drop" },
			trajectory: [{ from: { x: 0, y: 8 }, to: { x: 0, y: 1 }, startT: 0, endT: 1, startHeight: 1.5, endHeight: 1.5, gravity: 0 }],
		};
		collector.capture(state);
		state.t = state.elapsedSec = 1;
		state.phase = "finished";
		collector.capture(state);
		const sampled = sampleMatchFilm(collector, 0.5)!;
		expect(sampled.phase).toBe("play");
		expect(sampled.ball.pos).toEqual({ x: 0, y: 4.5 });
	});

	it("handles empty films, clamps outside playback, and rejects nonfinite time", () => {
		const collector = createFilmCollector();
		expect(sampleMatchFilm(collector, 0)).toBeNull();
		collector.capture(stateForFilm());
		expect(sampleMatchFilm(collector, -10)!.elapsedSec).toBe(0);
		expect(sampleMatchFilm(collector, 10)!.elapsedSec).toBe(0);
		expect(() => sampleMatchFilm(collector, NaN)).toThrow(RangeError);
	});
});
