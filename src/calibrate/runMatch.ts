/**
 * `calibrate:match [seed] [n] [--shards k]`: simulate n matches and print
 * the band report plus descriptive rows. Exit code 1 on any FAIL so it can
 * gate a change.
 */

import { orUsage, parseFlags, UsageError } from "../cli/args";
import { collectSharded, shardCount } from "./parallel";
import { describe, measure } from "./measure";
import type { MatchSample } from "./sample";
import { GYRE_TARGETS, overallStatus, summarizeReport } from "./targets";
import type { CollectArgs } from "./collect";

const USAGE = "calibrate:match [seed] [n] [--shards k]";
const { seed, n, shards } = orUsage(USAGE, () => {
	const a = parseFlags(process.argv.slice(2), { numbers: ["shards"] });
	const whole = (label: string, raw: string | undefined, fallback: number): number => {
		if (raw === undefined) return fallback;
		const value = Number(raw);
		if (!Number.isInteger(value) || value < 1) throw new UsageError(`${label} expects a whole number of at least 1, got ${JSON.stringify(raw)}`);
		return value;
	};
	return { seed: a.positionals[0] ?? "gyre", n: whole("n", a.positionals[1], 400), shards: whole("--shards", a.has("shards") ? String(a.num("shards")) : undefined, shardCount()) };
});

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
