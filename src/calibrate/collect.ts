/**
 * Simulate a night of matches and return per-match samples.
 *
 * Teams come from the generator on `gen:` forks; pairings from `pair:` forks
 * with the mirror played next (home/away swapped) so the home-win band is
 * measured on symmetric fixtures; the match itself from `match:<seed>:<i>`.
 * Shards skip, never renumber, so a sharded run equals a sequential one.
 */

import { gyreEngine } from "../engine/engine";
import type { MatchEngine } from "../engine/types";
import { buildRequest } from "../demo/request";
import { Rng } from "../rng/Rng";
import { labels } from "../rng/labels";
import { generateLeague } from "../team/generate";
import { teamStrength } from "../team/strength";
import type { Team } from "../team/types";
import { shardOwns, type Shard } from "./parallel";
import { sampleOf, type MatchSample } from "./sample";

export interface CollectArgs {
	seed: string;
	n: number;
	teams?: number;
	spreadSd?: number;
}

export const leagueFor = (seed: string, teams = 16, spreadSd = 0.08): Team[] =>
	generateLeague(new Rng(seed).fork("league"), { teams, spreadSd });

export const collectMatches = (args: CollectArgs, shard?: Shard, engine: MatchEngine = gyreEngine): MatchSample[] => {
	const rng = new Rng(args.seed);
	const league = leagueFor(args.seed, args.teams ?? 16, args.spreadSd ?? 0.08);
	const out: MatchSample[] = [];
	let pair: [number, number] = [0, 1];
	for (let i = 0; i < args.n; i++) {
		if (i % 2 === 0) {
			const prng = rng.fork(labels.pair(args.seed, i));
			const h = prng.int(0, league.length - 1);
			let a = prng.int(0, league.length - 2);
			if (a >= h) a += 1;
			pair = [h, a];
		} else pair = [pair[1], pair[0]];
		if (!shardOwns(i, shard)) continue;
		const home = league[pair[0]]!;
		const away = league[pair[1]]!;
		const request = buildRequest(`${args.seed}:${i}`, home, away);
		const detailed = engine.simulateDetailed;
		if (!detailed) throw new Error("engine has no simulateDetailed");
		const { result, telemetry } = detailed.call(engine, request, rng.fork(labels.match(`${args.seed}:${i}`)));
		out.push(sampleOf(result, telemetry, [teamStrength(home), teamStrength(away)], i));
	}
	return out;
};
