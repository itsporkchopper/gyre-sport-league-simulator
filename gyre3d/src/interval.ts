/**
 * A batch of frames used to stop wherever the batch cap fell, including inside the
 * five-minute interval between Turns (law 1.3). Nothing is played in an interval --
 * the bench walks on, the substitutions complete, the sides line up and then the
 * clock runs down -- so shipping it at the live cadence is six thousand snapshots
 * and seventy-five worker round trips for a passage the broadcast skips. Once a
 * batch ends inside one, the interval is run out in that same batch: fine for the
 * few seconds the broadcast actually shows, coarse for the rest, and far enough to
 * carry the restart, so rejoining at the restart costs one message instead of the
 * whole interval's worth. The engine still steps every tick of it -- only how often
 * the batch samples the state changes, and a sample is an observation (invariant 4).
 */
import type { LiveMatch, MatchSnapshot } from "../../src/engine/live";
import type { MatchEvent } from "../../src/engine/events";
import type { MatchResult } from "../../src/engine/types";

/** Interval seconds sampled at the live cadence, covering the beat the broadcast holds on. */
const FINE_SEC = 6;
/** Sampling step for the rest of the interval, s: still scrubbable, an order of magnitude cheaper. */
const COARSE_STEP = 0.5;
/**
 * Guard, s. The interval is five minutes and the engine itself throws past twice
 * that, so a run-out this long means the match is not where we think it is; the
 * batch returns and the ordinary loop carries on rather than spinning here.
 */
const LIMIT_SEC = 700;

/** True when the batch that just ended is sitting inside an interval and can be run out. */
export const inInterval = (frames: readonly MatchSnapshot[], result: MatchResult | null): boolean =>
	!result && frames.at(-1)?.phase === "interval";

/**
 * Advance `match` to the end of the interval it is in, appending the samples. Returns
 * the simulated time it reached, which is past whatever the caller asked for: later
 * requests below it simply produce nothing until the consumer catches up.
 */
export const runOutInterval = (match: LiveMatch, time: number, step: number, frames: MatchSnapshot[], events: MatchEvent[]): { time: number; result: MatchResult | null } => {
	const from = time, deadline = time + LIMIT_SEC;
	let result: MatchResult | null = null;
	while (!result && time < deadline) {
		time = Math.round((time + (time - from < FINE_SEC ? step : COARSE_STEP)) * 1000) / 1000;
		const frame = match.advanceTo(time);
		frames.push(frame.snapshot); events.push(...frame.events); result = frame.result;
		if (frame.snapshot.phase !== "interval") break;
	}
	return { time, result };
};
