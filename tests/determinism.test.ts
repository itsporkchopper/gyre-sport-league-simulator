import { describe, expect, it } from "vitest";
import { gyreEngine } from "../src/engine/engine";
import { captureReplay, replayMatch, replaySeedOf } from "../src/replay/replay";
import { fingerprintMatch } from "../src/replay/fingerprint";
import { Rng } from "../src/rng/Rng";
import { fixtureRequest } from "./fixtures/teams";

describe("determinism", () => {
	it("same request and seed replay bit-for-bit, events included", () => {
		const a = gyreEngine.simulate(fixtureRequest(), new Rng("det"));
		const b = gyreEngine.simulate(fixtureRequest(), new Rng("det"));
		expect(a).toEqual(b);
		expect(fingerprintMatch(a)).toBe(fingerprintMatch(b));
	});

	it("diverges across seeds", () => {
		const scores = new Set<string>();
		for (let i = 0; i < 12; i++) {
			const r = gyreEngine.simulate(fixtureRequest(), new Rng(`seed:${i}`));
			scores.add(`${r.score.home}-${r.score.away}`);
		}
		expect(scores.size).toBeGreaterThan(3);
	});

	it("replays from the captured generator state", () => {
		const { result, seed } = captureReplay(gyreEngine, fixtureRequest(), new Rng("replay"));
		expect(replayMatch(gyreEngine, seed)).toEqual(result);
		expect(replayMatch(gyreEngine, replaySeedOf(fixtureRequest(), result))).toEqual(result);
	});

	it("does not perturb the caller's generator beyond its own draws (forks are non-consuming)", () => {
		const parent = new Rng("parent");
		const child = parent.fork("match:x");
		gyreEngine.simulate(fixtureRequest(), child);
		const after = parent.next();
		expect(after).toBe(new Rng("parent").next());
	});
});
