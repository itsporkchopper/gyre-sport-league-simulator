/**
 * The golden guard: a fingerprint over twelve fixed matches. Any change that
 * touches the event stream moves it. Regenerate with `node --run
 * probe:fingerprint` and paste the new value here, explaining why in the
 * commit; a change that should have been byte-identical (an additive layer
 * off) is a bug.
 */
import { describe, expect, it } from "vitest";
import { gyreEngine } from "../src/engine/engine";
import { fingerprintMany, stableStringify } from "../src/replay/fingerprint";
import { Rng } from "../src/rng/Rng";
import { labels } from "../src/rng/labels";
import { goldenRequests } from "./fixtures/teams";

// Engine 0.2: physical contacts/trajectories, continuous movement and timed
// procedures intentionally replace the abstract 0.1 event outcomes.
// 2026-09-06: the tactics revision (continuous need curve, counter reads,
// momentum, the tempo and anchorEarly levers, closing sevens by margin, the
// `play` event, a defence fork keyed on the defending side, and the
// boxed-out band handoff fix) moved the stream; calibration still passes.
// 2026-09-06, the population model: molds double-centred so an archetype is a
// shape and not a level, the jabber given the Pivot's pressing half, the age
// curve extended from fourteen attributes to all twenty-seven, derived `height`
// removed as a byte copy of `strength`, and the regret tie-break in
// assignLineup restored. Generation, role fit and lineups all move, so every
// match moves. Centres re-measured with probe:centers in the same commit.
export const GOLDEN = "1ee61a43";

describe("golden fingerprint", () => {
	const results = goldenRequests().map((req) => gyreEngine.simulate(req, new Rng("gyre-golden").fork(labels.match(req.matchId))));

	it("matches the frozen value", () => {
		expect(fingerprintMany(results)).toBe(GOLDEN);
	});

	it("diverges for another seed", () => {
		const other = goldenRequests().map((req) => gyreEngine.simulate(req, new Rng("not-golden").fork(labels.match(req.matchId))));
		expect(fingerprintMany(other)).not.toBe(fingerprintMany(results));
	});

	it("stableStringify is key-order independent", () => {
		expect(stableStringify({ b: 1, a: [{ d: 2, c: 3 }] })).toBe(stableStringify({ a: [{ c: 3, d: 2 }], b: 1 }));
	});
});
