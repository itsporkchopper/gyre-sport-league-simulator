/**
 * `gyreEngine`: the positional engine behind the frozen seam.
 *
 * Captures the incoming generator state before the first draw, resolves the
 * ruleset, runs the loop against an event sink, folds the stream into stat
 * lines and assembles the result. `simulateDetailed` runs the same loop
 * with telemetry attached and is asserted bit-identical.
 */

import type { Rng } from "../rng/Rng";
import { foldContextOf, foldEvents } from "../stats/fold";
import { createEventSink } from "./events";
import { MatchLoop, type LoopResult } from "./positional/loop";
import { createMatchState } from "./positional/setup";
import { resolveRuleset } from "./ruleset";
import { newTelemetry, type MatchTelemetry } from "./telemetry";
import type { MatchEngine, MatchRequest, MatchResult } from "./types";
import { snapshotOf, type LiveMatch } from "./live";
import { createFilmCollector, type MatchFilm } from "./film";
import type { MatchState } from "./positional/state";

export const ENGINE_NAME = "gyre-positional";
export const ENGINE_VERSION = "0.3.0";

const prepareMatch = (request: MatchRequest, rng: Rng, telemetry: MatchTelemetry | undefined, onFrame?: (state: MatchState) => void) => {
	const rngState = rng.getState();
	const rs = resolveRuleset(request.ruleset);
	const state = createMatchState(request, rs, rng);
	const sink = createEventSink();
	const loop = new MatchLoop(state, { sink, rng, ...(telemetry ? { telemetry } : {}), ...(onFrame ? { onFrame } : {}) }, request.matchId);
	const finish = (outcome: LoopResult): MatchResult => {
		const stats = foldEvents(sink.events, foldContextOf(request));
		const result: MatchResult = {
			matchId: request.matchId,
			engine: ENGINE_NAME,
			engineVersion: ENGINE_VERSION,
			home: stats.home,
			away: stats.away,
			players: stats.players,
			score: { home: state.score[0], away: state.score[1] },
			byTurn: outcome.byTurn,
			winner: outcome.winner,
			method: outcome.method,
			durationSec: outcome.durationSec,
			replay: { rngState },
		};
		if (request.options?.events !== false) result.events = sink.events;
		return result;
	};
	return { state, sink, loop, finish };
};

/** A solved, lossless physical timeline for renderers, independent of display frame rate. */
export const createMatchFilm = (request: MatchRequest, rng: Rng): MatchFilm => {
	const collector = createFilmCollector();
	const match = prepareMatch(structuredClone(request), rng, undefined, collector.capture);
	const result = match.finish(match.loop.run());
	return { frames: collector.frames, events: match.sink.events, result };
};

const simulateWith = (request: MatchRequest, rng: Rng, telemetry: MatchTelemetry | undefined): MatchResult => {
	const match = prepareMatch(request, rng, telemetry);
	return match.finish(match.loop.run());
};

/** Additive live API; the frozen batch request/result contract is unchanged. */
export const createLiveMatch = (request: MatchRequest, rng: Rng): LiveMatch => {
	const match = prepareMatch(structuredClone(request), rng, undefined);
	let timeSec = 0;
	let eventIndex = 0;
	let result: MatchResult | null = null;
	return {
		advanceTo(targetSec) {
			if (!Number.isFinite(targetSec) || targetSec < timeSec) throw new RangeError("Match time must be finite, nonnegative and monotonic");
			timeSec = targetSec;
			if (!result) {
				const outcome = match.loop.advanceTo(targetSec);
				if (outcome) result = match.finish(outcome);
			}
			const events = structuredClone(match.sink.events.slice(eventIndex));
			eventIndex = match.sink.events.length;
			return { snapshot: snapshotOf(match.state), events, result: result ? structuredClone(result) : null };
		},
	};
};

export const gyreEngine: MatchEngine = {
	name: ENGINE_NAME,
	version: ENGINE_VERSION,
	simulate(request, rng) {
		return simulateWith(request, rng, undefined);
	},
	simulateDetailed(request, rng) {
		const telemetry = newTelemetry();
		const result = simulateWith(request, rng, telemetry);
		return { result, telemetry };
	},
};
