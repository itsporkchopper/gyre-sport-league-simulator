/**
 * Worker entry for `collectSharded`: imports the calibration module named in
 * `workerData`, runs its collector over this shard's slice of the sample space,
 * and posts the per-sample records back. No aggregation happens here -- the
 * parent folds the merged samples so the arithmetic order matches a sequential
 * run exactly (see `parallel.ts`).
 *
 * The `register()` call is load-bearing: ESM loader hooks are PER-THREAD, so a
 * worker spawned from a `tsx` process gets no TypeScript resolver of its own
 * (Node's built-in type stripping loads this file, then fails on the first
 * extensionless import in the calibration graph). Registering tsx here restores
 * it. Everything above that call must therefore be a bare package or node
 * built-in specifier -- no repo-relative imports.
 */

import { parentPort, workerData } from "node:worker_threads";
import { register } from "tsx/esm/api";
import type { Shard, ShardCollector } from "./parallel";

register();

interface ShardWorkerData {
	module: string;
	collect: string;
	args: unknown;
	shard: Shard;
}

const { module, collect, args, shard } = workerData as ShardWorkerData;
const mod = (await import(module)) as Record<string, unknown>;
const collector = mod[collect] as ShardCollector<unknown, unknown> | undefined;
if (typeof collector !== "function") {
	throw new Error(`shardWorker: ${module} has no collector export "${collect}"`);
}
parentPort?.postMessage(collector(args, shard));
