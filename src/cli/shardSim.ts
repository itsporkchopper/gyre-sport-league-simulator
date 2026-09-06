/**
 * Shard collector for a matchday.
 *
 * `collectSharded` (src/calibrate/parallel.ts) runs a named export of a
 * module on every worker with a shard index; this is that export for league
 * fixtures. Each job carries its own request and stream state, so a worker
 * needs nothing but the engine name, and `mergeShards` reassembles results
 * in job order, byte-identical to the inline run.
 */

import type { MatchResult } from "../engine/types";
import type { PreparedMatch } from "../league/types";
import { Rng } from "../rng/Rng";
import type { Shard } from "../calibrate/parallel";
import { shardOwns } from "../calibrate/parallel";
import { resolveEngine } from "./engines";

export interface ShardSimArgs {
	engineName: string;
	jobs: PreparedMatch[];
}

export const simulateJobs = (args: ShardSimArgs, shard?: Shard): MatchResult[] => {
	const engine = resolveEngine(args.engineName);
	const out: MatchResult[] = [];
	args.jobs.forEach((job, i) => {
		if (!shardOwns(i, shard)) return;
		out.push(engine.simulate(job.request, Rng.fromState(job.rngState)));
	});
	return out;
};
