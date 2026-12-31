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
// 2026-09-06, fixed timestep: the loop steps at SIM_HZ = 50 (DT = 0.02 s)
// everywhere, play, procedures, the interval and the shootout, and no longer
// shortens a tick to land on an instant of interest; movement integrates
// once per tick instead of at 60 Hz substeps, and the ground-ball contest
// window is a physical beat (PICKUP_BEAT_SEC) rather than one tick. Every
// instant now resolves on the first tick at or past it, so the whole stream
// moved; every band still passes at 400 matches.
// 2026-09-06, engine 0.3.0 (physics-first ball): nothing about a shot or a
// pass is decided at release any more. The throw is executed with a spread,
// the ball is integrated, and the outcome is read off where the flight stops:
// hands race it to their crossing points and draw a placement error, the
// rotating aperture is evaluated at the instant the ball reaches the drum
// face, and the venue does the rest. A set Warden's arm is already out, so he
// neither reacts nor is rushed; a reacquiring Warden's placement widens
// instead. Every drawn outcome the old resolvers produced is gone, so the
// whole stream moved. All twenty strict bands and every liveness band pass at
// 400 matches (README).
// 2026-09-06, the leap (TDD 6.5): the engine gained a vertical. A ball above
// BALL_CONTACT_HEIGHT used to pass over every athlete standing under it --
// sixteen per cent of all flight time -- and section 6.5, a law entirely about
// jumping, had nothing to rule on. An athlete now leaves the floor for a ball
// he cannot take standing and a leap does reach, carries the velocity he took
// off with, steers nothing, places worse at full stretch, and owes a beat on
// landing. About 115 leaps a match; contests that could not happen at all now
// happen, so the whole stream moved. Shots fall 87.9 -> 84.8 and points 30.9
// -> 29.0 as the defence gains a dimension. Every strict and liveness band
// passes at 400 matches.
// 2026-09-07, the Still Shot stops parking the floor (TDD 9.4): a major foul
// used to hold the broadcast for twenty-one seconds, thirteen to seventeen of
// them with every athlete standing perfectly still on a mark, because the
// procedure's floor (twenty seconds) outlasted its setup and the Keepwright
// turned the drum onto wherever the whistle caught the shooter -- at playing
// rotation, six degrees a second, so a quarter-turn alone was sixteen seconds.
// The floor is now the shooter's own five seconds and the shooter walks to the
// point on the Cinder line the halted Window already faces, which 9.4 leaves to
// their choosing. The shot geometry is unchanged -- on the Cinder line, Window
// square to the shooter -- but its bearing, and so every position after a major
// foul, moved, and with it the stream. Every band still passes at 400 matches.
// 2026-09-08: a correction, not a change. `ce4a9a5f` was never the value this
// tree produces. It was pasted in 59e8105 from a concurrent session's unlanded
// shot-hesitancy work, while 59e8105's own engine edits moved the stream to
// 13ac7109 -- so the guard has been red since it was written, and a red guard
// guards nothing. Checked both ends: at 97a8767 the committed value and the
// probe agree (8893db25), at 59e8105 they do not (ce4a9a5f against 13ac7109),
// and the probe reads 13ac7109 both at 59e8105 and at the head of this branch,
// which is the evidence that nothing on this branch has touched the stream.
// 2026-09-09, the catch read off the hands: a receiver is ruled at the closest
// approach of the ball to his body rather than at the first touch of his
// fingertips; the price reads the posture that instant implies (extension, the
// side, how far behind the eyes, one hand or two, the receiver's own speed,
// every marker in range rather than the nearest) and one draw grades the
// contact clean, bobble or fumble; a bobble gathers longer, pops, and is a
// strip hazard while it does; a loose ball in the air (a rebound, a knock-down,
// a bobble) may be taken by anybody who has read it, the man it came off after
// the juggle beat. `probe:catching` reads 89.3% completion against 89.5%
// before. At 400 matches every band that passed before still passes except
// "balls over the coping" (3.08 against [0, 3]; 2.73 on the same seeds
// before), which is boundary noise: two ablations (bobbles off, aerial loose
// balls off) and a 60-match sample on fresh seeds (2.67 against 3.10 before)
// move it both ways. "Mean possession revolutions" was already failing at
// the head of this branch.
// 2026-12-24, what the ball is worth: a carrier shot from a good look 9% of the
// time because holding, carrying and passing were priced near three times what
// they returned, a shot about a third over what it made (the fingertip was
// left out), and the choice was drawn at a temperature as wide as the prices.
// Now one value (`ballValue`) prices the ball in anybody's hands off the look
// he will really have, the tip is in the shot price, a wall pass that bounces
// is not priced dead, the four seconds are charged for, and the pick is made
// between kinds of action rather than over a list six teammates long. The same
// pass made defending matter: a contested release scatters, a marker stays on a
// man who has the ball, the free Pivot and the Warden guard the opposing Warden,
// and one attacker at a time runs to a look (`runs.ts`). At 300 matches 9.1's
// bands pass on seeds gyre and gyre-b (20.0 and 24.6 scores, 25.2 and 31.5
// points); "cone-open share" (52% against 45%) and "stronger roster win share"
// (97.5% and 95.1% against 95%) newly fail, "margin sd" fails on gyre-b (13.2).
// 2026-12-24, the bench goes with its gate (1.3): the teams changed gates after
// Turn 1 but whoever was off stayed at the old one, so a substitute called later
// jogged half a lap of the coping and the side played a body short for a median
// 12.7 s against 0.7 s. The bench now moves in the interval. No far-side entries
// remain in the twelve matches here (124 before) and the longest wait is 0.9 s.
// 2026-12-24, movement off the ball that pays: breaks are priced through the pass
// that finds them, the carrier waits for one, markers are taken along or away, and
// free defenders pick runners up (`runs.ts`). Three faults under it: defenders set
// off for a pass on the tick it was thrown, to where it would land rather than to the
// receiver; the price put the Warden where he does not stand; and a receiver at a run
// ignored his own momentum in meeting the ball (throws to him came off 82%, now 90%).
// A side denied runs scores 0.8 +/- 0.5 a match fewer than the same side with them
// (128 matches); with the first version of runs it scored more. At 300 matches seeds
// gyre and gyre-b give 20.7 and 25.8 scores, 25.2 and 32.0 points; gyre-b is over
// 9.1's 25 scores and "margin sd" (12.3); "cone-open share" (51%) still fails and
// "stronger roster win share" is back on its bound (95.0% and 93.9%).
// 2026-12-24, a Warden who took the bands in the interval drops his hand-off target;
// he used to hold the spot, and could stall the interval for good (`roster.ts`).
export const GOLDEN = "98f199a8";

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
