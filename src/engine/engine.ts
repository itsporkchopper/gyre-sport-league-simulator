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
import { runLoop } from "./positional/loop";
import { createMatchState } from "./positional/setup";
import { resolveRuleset } from "./ruleset";
import { newTelemetry, type MatchTelemetry } from "./telemetry";
import type { MatchEngine, MatchRequest, MatchResult } from "./types";

export const ENGINE_NAME = "gyre-positional";
export const ENGINE_VERSION = "0.1.0";

const simulateWith = (request: MatchRequest, rng: Rng, telemetry: MatchTelemetry | undefined): MatchResult => {
	const rngState = rng.getState();
	const rs = resolveRuleset(request.ruleset);
	const state = createMatchState(request, rs, rng);
	const sink = createEventSink();
	const loop = runLoop(state, { sink, rng, ...(telemetry ? { telemetry } : {}) }, request.matchId);
	const stats = foldEvents(sink.events, foldContextOf(request));
	const result: MatchResult = {
		matchId: request.matchId,
		engine: ENGINE_NAME,
		engineVersion: ENGINE_VERSION,
		home: stats.home,
		away: stats.away,
		players: stats.players,
		score: { home: state.score[0], away: state.score[1] },
		byTurn: loop.byTurn,
		winner: loop.winner,
		method: loop.method,
		durationSec: loop.durationSec,
		replay: { rngState },
	};
	if (request.options?.events !== false) result.events = sink.events;
	return result;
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
