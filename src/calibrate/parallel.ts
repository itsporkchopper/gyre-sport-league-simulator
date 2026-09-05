/**
 * Shard-parallel driver for the calibration harnesses.
 *
 * Every sampling calibration in here has the same shape: build the rosters from
 * the seed, then resolve `n` bouts whose randomness comes from an INDEPENDENT
 * forked stream (`rng.fork("fight:" + boutId)`, `rng.fork("pair:...")`). Because
 * `Rng.fork` is non-consuming, sample `k` is computable without having simulated
 * samples `0..k-1` -- so the sampling loop shards cleanly across worker threads
 * and the only serial work left is folding the samples into the report.
 *
 * Determinism is preserved EXACTLY, not approximately:
 *
 *   - Shard `s` of `C` walks the identical loop and simulates only the samples
 *     with `index % C === s`, skipping (not renumbering) the rest -- so every
 *     shard agrees on which seed belongs to which sample index.
 *   - Workers return per-sample RECORDS, never partial aggregates, and the parent
 *     re-interleaves them back into canonical index order (`mergeShards`) before
 *     folding. Nothing is summed in a different order than the sequential run, so
 *     no float re-association can shift a band.
 *
 * A sharded run is therefore bit-identical to `CALIBRATE_SHARDS=1` (which skips
 * the workers entirely and calls the collector inline).
 */

import { availableParallelism } from "node:os";
import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";

/** Which slice of the sample space a collector should simulate. */
export interface Shard {
	/** 0-based shard index. */
	index: number;
	/** Total number of shards. */
	count: number;
}

/**
 * True when this shard owns sample `index` (absent shard => sequential, owns all).
 * Collectors call this INSTEAD of skipping work implicitly, so the sample
 * numbering stays identical across every shard count.
 */
export const shardOwns = (index: number, shard: Shard | undefined): boolean =>
	shard === undefined || index % shard.count === shard.index;

/**
 * Re-interleave per-shard sample lists into the sequential order they would have
 * been produced in (shard 0 owns 0, C, 2C...; shard 1 owns 1, C+1, ...).
 */
export const mergeShards = <T>(parts: readonly (readonly T[])[]): T[] => {
	const count = parts.length;
	if (count === 0) return [];
	if (count === 1) return [...(parts[0] as readonly T[])];
	const out: T[] = [];
	const cursor = new Array<number>(count).fill(0);
	for (let i = 0; ; i++) {
		const slot = i % count;
		const part = parts[slot] as readonly T[];
		const at = cursor[slot] as number;
		if (at >= part.length) break;
		cursor[slot] = at + 1;
		out.push(part[at] as T);
	}
	return out;
};

/**
 * Default shard count: one worker per core, leaving two for the parent and the
 * OS. `CALIBRATE_SHARDS` overrides it (1 = run inline, no workers -- the
 * reference path when checking a sharded run for identity).
 */
export const shardCount = (): number => {
	const override = Number(process.env.CALIBRATE_SHARDS);
	if (Number.isFinite(override) && override >= 1) return Math.floor(override);
	return Math.max(1, Math.min(12, availableParallelism() - 2));
};

/**
 * Fold per-sample numeric DELTAS back into one aggregate, field by field, in
 * sample order. Sharded harnesses return deltas rather than partial sums so this
 * fold reproduces the sequential run's addition order exactly -- summing partial
 * aggregates instead would re-associate the floating-point adds.
 */
export const foldDeltas = <T extends object>(empty: () => T, deltas: readonly T[]): T => {
	const total = empty() as Record<string, number>;
	const keys = Object.keys(total);
	for (const delta of deltas) {
		const fields = delta as Record<string, number>;
		for (const key of keys) {
			total[key] = (total[key] as number) + (fields[key] as number);
		}
	}
	return total as T;
};

/** A collector entry point a worker can call: pure given (args, shard). */
export type ShardCollector<A, T> = (args: A, shard?: Shard) => readonly T[];

export interface ShardedRun<A> {
	/** Absolute module URL (`new URL("./runX.ts", import.meta.url).href`). */
	module: string;
	/** Name of the `ShardCollector` export within that module. */
	collect: string;
	/** Structured-cloneable arguments forwarded to the collector verbatim. */
	args: A;
	/** Shard count override (defaults to `shardCount()`). */
	shards?: number;
}

/**
 * Run a shardable collector across worker threads and return the merged samples
 * in canonical order. Falls back to an inline call at one shard.
 */
export const collectSharded = async <A, T>(run: ShardedRun<A>): Promise<T[]> => {
	const count = run.shards ?? shardCount();
	if (count <= 1) {
		const mod = (await import(run.module)) as Record<string, unknown>;
		const collect = mod[run.collect] as ShardCollector<A, T>;
		return [...collect(run.args, undefined)];
	}

	const workerPath = fileURLToPath(new URL("./shardWorker.ts", import.meta.url));
	const parts = await Promise.all(
		Array.from(
			{ length: count },
			(_, index) =>
				new Promise<readonly T[]>((resolve, reject) => {
					// The worker registers tsx itself (loader hooks are per-thread; see
					// shardWorker.ts), so no execArgv plumbing is needed here.
					const worker = new Worker(workerPath, {
						workerData: {
							module: run.module,
							collect: run.collect,
							args: run.args,
							shard: { index, count },
						},
					});
					worker.once("message", (message) => {
						resolve(message as readonly T[]);
						void worker.terminate();
					});
					worker.once("error", reject);
				}),
		),
	);
	return mergeShards(parts);
};
