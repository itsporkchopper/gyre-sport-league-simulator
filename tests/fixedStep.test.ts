/**
 * The fixed timestep: the loop advances in whole 1/50 s ticks, never splits
 * one to land on an instant of interest, and the same ticks run headless at
 * full speed or paced against wall time.
 */
import { describe, expect, it } from "vitest";
import { createLiveMatch, createMatchFilm, createRealtimeMatch, gyreEngine, Rng } from "../src/index";
import { DT, SIM_HZ } from "../src/engine/positional/constants";
import { meanDtSec } from "../src/engine/telemetry";
import { fixtureRequest } from "./fixtures/teams";

const EPS = 1e-9;

describe("fixed timestep", () => {
	it("is 50 Hz", () => {
		expect(SIM_HZ).toBe(50);
		expect(DT).toBeCloseTo(0.02, 12);
	});

	it("every frame of a film is one tick after the previous one, or the same instant", () => {
		const request = fixtureRequest("step", { ruleset: { turnSeconds: 5, suddenTurnMaxSeconds: 3 } });
		const film = createMatchFilm(request, new Rng("step"));
		const deltas = new Set<string>();
		for (let i = 1; i < film.frames.length; i++) {
			const delta = film.frames[i]!.elapsedSec - film.frames[i - 1]!.elapsedSec;
			deltas.add(delta < EPS ? "0" : Math.abs(delta - DT) < EPS ? "DT" : delta.toFixed(6));
		}
		expect([...deltas].sort()).toEqual(["0", "DT"]);
	});

	it("telemetry sees no tick longer than DT and a mean tick of DT", () => {
		const { telemetry } = gyreEngine.simulateDetailed!(fixtureRequest("tel"), new Rng("tel"));
		expect(telemetry.maxDtSec).toBeLessThanOrEqual(DT + EPS);
		expect(meanDtSec(telemetry)).toBeCloseTo(DT, 9);
		expect(telemetry.ticks).toBeCloseTo(telemetry.runningSec / DT, 0);
	});

	it("a live match consumes exactly one tick per DT of supplied time", () => {
		const match = createLiveMatch(fixtureRequest("live-step"), new Rng("live-step"));
		expect(match.advanceTo(0).snapshot.elapsedSec).toBe(0);
		for (let k = 1; k <= 500; k++) {
			const frame = match.advanceTo(k * DT);
			expect(frame.snapshot.elapsedSec).toBeCloseTo(k * DT, 9);
		}
		expect(match.advanceTo(500 * DT + DT / 2).snapshot.elapsedSec).toBeCloseTo(500 * DT, 9);
	});

	it("paces wall time into whole ticks and reports the fraction of the next tick as alpha", () => {
		const match = createRealtimeMatch(fixtureRequest("pace"), new Rng("pace"));
		expect(match.update(0).alpha).toBe(0);
		const half = match.update(10);
		expect(half.snapshot.elapsedSec).toBe(0);
		expect(half.alpha).toBeCloseTo(0.5, 9);
		const one = match.update(20);
		expect(one.snapshot.elapsedSec).toBeCloseTo(DT, 9);
		expect(one.alpha).toBeCloseTo(0, 6);
		const fast = match.setSpeed(4, 20);
		expect(fast.alpha).toBeCloseTo(0, 6);
		const four = match.update(40);
		expect(four.snapshot.elapsedSec).toBeCloseTo(5 * DT, 9);
		expect(four.alpha).toBeCloseTo(0, 6);
	});

	it("headless and paced runs are the same match", () => {
		const request = fixtureRequest("same", { ruleset: { turnSeconds: 20, suddenTurnMaxSeconds: 10 } });
		const batch = gyreEngine.simulate(request, new Rng("same"));
		const paced = createRealtimeMatch(request, new Rng("same"));
		let frame = paced.update(0);
		for (let ms = 7; !frame.result; ms += 7) frame = paced.update(ms);
		expect(frame.result).toEqual(batch);
	});
});
