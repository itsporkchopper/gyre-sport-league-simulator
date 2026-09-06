import { describe, expect, it } from "vitest";
import { ReplayBuffer, PlaybackClock, toWorld } from "../src/playback";
import { makeMatch, openMatch } from "../src/match";
import { gyreEngine } from "../../src/engine/engine";
import { Rng } from "../../src/rng/Rng";

describe("viewer time and engine boundary", () => {
	it("maps north/east to the actual arena axes", () => {
		expect(toWorld({ x: 0, y: 18 }, 1.7)).toEqual([0, 1.7, -18]);
		expect(toWorld({ x: 18, y: 0 }, 0)).toEqual([18, 0, -0]);
	});
	it("preserves paused time and clamps playback to available simulation", () => {
		const clock = new PlaybackClock();
		clock.tick(1000, 20);
		expect(clock.tick(2000, 20)).toBe(1);
		clock.paused = true;
		expect(clock.tick(7000, 20)).toBe(1);
		clock.paused = false;
		clock.speed = 4;
		expect(clock.tick(8000, 3)).toBe(3);
		clock.seek(-10, 2, 3);
		expect(clock.time).toBe(2);
		clock.seek(90, 2, 3);
		expect(clock.time).toBe(3);
	});
	it("retains bounded replay and excludes future events when rewound", () => {
		const session = openMatch(makeMatch("replay", 60));
		const buffer = new ReplayBuffer(2);
		for (let t = 0; t <= 5; t += 0.05) buffer.append([session.advanceTo(t).snapshot]);
		expect(buffer.start).toBeGreaterThan(2.8);
		expect(buffer.frames.length).toBeLessThan(44);
		expect(buffer.sample(0)?.elapsedSec).toBe(buffer.start);
		const events = [{ elapsedSec: 1 }, { elapsedSec: 3 }, { elapsedSec: 5 }];
		expect(buffer.eventsAt(events, 3)).toEqual(events.slice(0, 2));
	});
	it("keeps the past replay window when faster playback prepares future frames", () => {
		const live = openMatch(makeMatch("prefetch", 60));
		const buffer = new ReplayBuffer(2);
		for (let t = 0; t <= 5; t += 0.1) buffer.append([live.advanceTo(t).snapshot], 3);
		expect(buffer.start).toBeLessThanOrEqual(1);
		expect(buffer.sample(1)?.elapsedSec).toBeCloseTo(1);
	});
	it("includes the winning event at a terminal frame even when its timestamp rounds upward", () => {
		const buffer = new ReplayBuffer();
		const events = [{ elapsedSec: 12.35 }];
		expect(buffer.eventsAt(events, 12.346)).toEqual([]);
		expect(buffer.eventsAt(events, 12.346, true)).toEqual(events);
	});
	it("streams a complete seeded match with exactly the batch score and events", () => {
		const spec = makeMatch("viewer-parity", 5);
		const live = openMatch(spec);
		const events = [];
		let frame = live.advanceTo(0);
		events.push(...frame.events);
		for (let t = 0.5; !frame.result && t < 6000; t += 0.5) {
			frame = live.advanceTo(t);
			events.push(...frame.events);
		}
		const batch = gyreEngine.simulate(spec.request, new Rng(spec.matchSeed));
		expect(frame.result).not.toBeNull();
		expect(frame.result).toEqual(batch);
		expect(events).toEqual(batch.events);
	});
});
