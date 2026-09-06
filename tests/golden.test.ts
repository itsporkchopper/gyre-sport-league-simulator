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
// 2026-09-06, AI 2: defender attention and drift, cuts timed to the window,
// the two-beat lookahead, help and switch on coach-assigned marks, the Warden
// reacquire cost, clock and foul management, and possession re-calls on the
// `play:<team>:<poss>:w<n>` fork moved the stream again (baseline behaviour,
// not a gated layer); every original band still passes at 400 matches.
// 2026-09-06, the loose-ball chase lever: its clamp was [0.65, 1] on a
// mean-zero term, so 48% of on-pitch players sat on the ceiling and the applied
// multiplier averaged 0.893 -- an 11% slowdown on every chase. Symmetric
// [0.75, 1.25] with the gain halved to compensate, which holds the applied
// spread and moves only the centre. Every band passes at 160 matches.
// 2026-09-06, the minutes-target cache: it snapshotted the kickoff roster shape
// and never invalidated, so from the first band switch the retired Warden kept
// a 58% target and the new one carried 71% plus the Ring load. Keyed on
// bandsMade/subsMade, the two events that change the shape it describes.
export const GOLDEN = "23969f3c";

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
