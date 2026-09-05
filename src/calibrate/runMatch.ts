/**
 * `calibrate:match [seed] [n] [--shards k]`: simulate n matches and print
 * the band report plus descriptive rows. Exit code 1 on any FAIL so it can
 * gate a change.
 */

import { collectSharded, shardCount } from "./parallel";
import { describe, measure } from "./measure";
import type { MatchSample } from "./sample";
import { GYRE_TARGETS, overallStatus, summarizeReport } from "./targets";
import type { CollectArgs } from "./collect";

const argv = process.argv.slice(2);
const positional = argv.filter((a) => !a.startsWith("--"));
const seed = positional[0] ?? "gyre";
const n = Number(positional[1] ?? 400);
const shardsArg = argv.find((a) => a.startsWith("--shards="));
const shards = shardsArg ? Number(shardsArg.split("=")[1]) : shardCount();

const t0 = Date.now();
const samples = await collectSharded<CollectArgs, MatchSample>({
	module: new URL("./collect.ts", import.meta.url).href,
	collect: "collectMatches",
	args: { seed, n },
	shards,
});
const report = measure(samples, GYRE_TARGETS.match, seed, "gyre match calibration");
console.log(summarizeReport(report));
const d = describe(samples);
console.log("");
console.log("descriptives per match:");
for (const [k, v] of Object.entries(d)) {
	if (typeof v === "number") console.log(`  ${k.padEnd(24)} ${v.toFixed(2)}`);
	else if (v === null) console.log(`  ${k.padEnd(24)} n/a`);
	else console.log(`  ${k.padEnd(24)} ${JSON.stringify(v)}`);
}
console.log(`\n${samples.length} matches, ${shards} shard(s), ${((Date.now() - t0) / 1000).toFixed(1)}s`);
process.exit(overallStatus(report) === "FAIL" ? 1 : 0);
