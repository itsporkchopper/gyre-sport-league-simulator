/**
 * Replay from a captured generator state. The engine records the state it
 * received before its first draw; feeding the same request and that state
 * back reproduces the result, events included, bit for bit.
 */

import { Rng, type RngState } from "../rng/Rng";
import type { MatchEngine, MatchRequest, MatchResult } from "../engine/types";

export interface ReplaySeed {
	request: MatchRequest;
	rngState: RngState;
	engine: string;
	engineVersion: string;
}

export const captureReplay = (engine: MatchEngine, request: MatchRequest, rng: Rng): { result: MatchResult; seed: ReplaySeed } => {
	const rngState = rng.getState();
	const result = engine.simulate(request, rng);
	return { result, seed: { request, rngState, engine: engine.name, engineVersion: engine.version } };
};

export const replaySeedOf = (request: MatchRequest, result: MatchResult): ReplaySeed => ({
	request,
	rngState: result.replay.rngState,
	engine: result.engine,
	engineVersion: result.engineVersion,
});

export const replayMatch = (engine: MatchEngine, seed: ReplaySeed): MatchResult => {
	if (engine.name !== seed.engine || engine.version !== seed.engineVersion)
		throw new Error(`replay recorded with ${seed.engine}@${seed.engineVersion}, engine is ${engine.name}@${engine.version}`);
	return engine.simulate(seed.request, Rng.fromState(seed.rngState));
};
