import { describe, expect, it } from "vitest";
import { createLiveMatch, createRealtimeMatch, gyreEngine, Rng } from "../src/index";
import { fixtureRequest } from "./fixtures/teams";
import { snapshotOf } from "../src/engine/live";
import { createMatchState } from "../src/engine/positional/setup";
import { resolveRuleset } from "../src/engine/ruleset";

describe("live match", () => {
	it("preserves a full match across irregular advancement and rejects invalid targets", () => {
		const request = fixtureRequest();
		const match = createLiveMatch(request, new Rng("full-live"));
		for (const target of [-1, NaN, Infinity]) expect(() => match.advanceTo(target)).toThrow();
		let frame = match.advanceTo(1);
		expect(() => match.advanceTo(0)).toThrow();
		let target = 1;
		while (!frame.result) frame = match.advanceTo(target += 7.137);
		expect(frame.result).toEqual(gyreEngine.simulate(request, new Rng("full-live")));
	});

	it("starts without simulating the match and advances only due ticks", () => {
		const match = createLiveMatch(fixtureRequest(), new Rng("live"));
		const initial = match.advanceTo(0);
		expect(initial.snapshot.t).toBe(0);
		expect(initial.result).toBeNull();
		expect(initial.events.map((e) => e.kind)).toEqual(["turnStart", "spin"]);
		const next = match.advanceTo(1);
		expect(next.snapshot.t).toBeGreaterThan(0.7);
		expect(next.snapshot.t).toBeLessThanOrEqual(1 + 1e-9);
		expect(next.events.every((e) => e.t <= 1.01)).toBe(true);
		expect(next.snapshot.players).not.toEqual(initial.snapshot.players);
		expect(initial.snapshot.t).toBe(0);
		expect(match.advanceTo(1).events).toEqual([]);
	});

	it.each(["realtime:0", "realtime:1", "realtime:2"])("matches batch results and delivers every event once (%s)", (seed) => {
		const request = fixtureRequest("live", { ruleset: { turnSeconds: 30, suddenTurnMaxSeconds: 30 } });
		const expected = gyreEngine.simulate(request, new Rng(seed));
		const match = createLiveMatch(request, new Rng(seed));
		const events = [];
		let frame = match.advanceTo(0);
		events.push(...frame.events);
		for (let t = 0.137; !frame.result; t += 0.137) {
			frame = match.advanceTo(t);
			events.push(...frame.events);
		}
		expect(frame.result).toEqual(expected);
		expect(events).toEqual(expected.events);
		expect(match.advanceTo(10000).events).toEqual([]);
	});

	it("shows wall passes reaching the coping before returning to the receiver", () => {
		const state = createMatchState(fixtureRequest(), resolveRuleset(), new Rng("snapshot"));
		state.ball = {
			kind: "flight", by: "passer", side: "home", purpose: "wallPass",
			from: { x: 0, y: 6 }, to: { x: 0, y: 10 }, releaseT: 0, arriveT: 3,
			intended: "receiver", copingBearing: 0, resolution: { kind: "pass", receiver: "receiver", distanceM: 6 },
			trajectory: [
				{ from: { x: 0, y: 6 }, to: { x: 0, y: 18 }, startT: 0, endT: 1, startHeight: 0.1, endHeight: 0.1, gravity: 0 },
				{ from: { x: 0, y: 18 }, to: { x: 0, y: 10 }, startT: 1, endT: 3, startHeight: 0.1, endHeight: 0.1, gravity: 0 },
			],
		};
		state.t = 1;
		expect(snapshotOf(state).ball.pos).toEqual({ x: 0, y: 18 });
		state.t = 2;
		expect(snapshotOf(state).ball.pos).toEqual({ x: 0, y: 14 });
	});

	it("keeps input and published values isolated from the running simulation", () => {
		const request = fixtureRequest("live", { ruleset: { turnSeconds: 2, suddenTurnMaxSeconds: 1 }, events: false });
		const expected = gyreEngine.simulate(request, new Rng("isolation"));
		const match = createLiveMatch(request, new Rng("isolation"));
		request.home.name = "changed";
		const first = match.advanceTo(0);
		first.snapshot.players[0]!.pos.x = 999;
		first.events[0]!.score[0] = 999;
		const last = match.advanceTo(10000);
		expect(last.result).toEqual(expected);
		expect(last.events.length).toBeGreaterThan(0);
		expect(last.result!.events).toBeUndefined();
	});
});

describe("real-time clock", () => {
	it("delivers all events across pause and speed control boundaries", () => {
		const request = fixtureRequest("controls", { ruleset: { turnSeconds: 10, suddenTurnMaxSeconds: 5 } });
		const match = createRealtimeMatch(request, new Rng("controls"));
		const frames = [match.update(0), match.pause(1000), match.setSpeed(4, 2000), match.resume(5000), match.setSpeed(8, 6000), match.update(1000000)];
		expect(frames.flatMap((frame) => frame.events)).toEqual(gyreEngine.simulate(request, new Rng("controls")).events);
		expect(frames[2]!.events).toEqual([]);
		expect(frames[3]!.events).toEqual([]);
	});

	it("tracks elapsed seconds, callback gaps and rates without paused-time catch-up", () => {
		const match = createRealtimeMatch(fixtureRequest(), new Rng("clock"));
		expect(match.update(1000).timeSec).toBe(0);
		expect(match.update(2000).timeSec).toBe(1);
		expect(match.update(5500).timeSec).toBe(4.5);
		expect(match.pause(6000).timeSec).toBe(5);
		expect(match.update(20000).timeSec).toBe(5);
		expect(match.resume(30000).timeSec).toBe(5);
		expect(match.setSpeed(2, 30500).timeSec).toBe(5.5);
		expect(match.update(31500).timeSec).toBe(7.5);
		expect(match.setSpeed(8, 32000).timeSec).toBe(8.5);
		expect(match.update(33000).timeSec).toBe(16.5);
	});

	it("rejects invalid and backwards clocks without poisoning subsequent updates", () => {
		const match = createRealtimeMatch(fixtureRequest(), new Rng("clock"));
		match.update(1000);
		for (const time of [NaN, Infinity, -1, 999]) expect(() => match.update(time)).toThrow();
		for (const speed of [0, -1, NaN, Infinity]) expect(() => match.setSpeed(speed, 2000)).toThrow();
		expect(match.update(2000).timeSec).toBe(1);
	});

	it("finishes at match duration and emits completion once", () => {
		const request = fixtureRequest("short", { ruleset: { turnSeconds: 1, suddenTurnMaxSeconds: 1 } });
		const match = createRealtimeMatch(request, new Rng("finish"));
		match.update(0);
		const end = match.update(10000000);
		expect(end.result).toEqual(gyreEngine.simulate(request, new Rng("finish")));
		expect(end.timeSec).toBe(end.snapshot.elapsedSec);
		expect(end.timeSec).toBeGreaterThan(end.result!.durationSec);
		expect(end.events.filter((e) => e.kind === "matchEnd")).toHaveLength(1);
		expect(match.update(20000000).events).toEqual([]);
	});
});
