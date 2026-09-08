/**
 * The verb table shared by the one-shot driver and the REPL.
 *
 * One dispatch, two front ends: every verb is a small function over a
 * `GameController` and parsed flags that returns the JSON to print and says
 * whether it mutated, so the two surfaces cannot drift. Verbs never touch
 * the file system; the front ends do the loading and the atomic writes.
 */

import type { MatchEngine, MatchResult } from "../engine/types";
import { collectSharded, shardCount } from "../calibrate/parallel";
import type { GameController } from "../league/control/controller";
import { ADVANCE_MODES, OBS_SECTIONS, type AdvanceMode, type ObsSection, type ObserveOptions } from "../league/control/types";
import type { PreparedMatch } from "../league/types";
import { parseFlags, UsageError, type ParsedArgs } from "./args";
import { helpFor, VERB_DOCS } from "./help";
import type { ShardSimArgs } from "./shardSim";

export interface VerbContext {
	controller: GameController;
	engine: MatchEngine;
	engineName: string;
	/** Worker shards for matchday simulation; 1 runs inline. */
	shards: number;
}

export interface VerbOutcome {
	output: unknown;
	mutated: boolean;
	/** `act` rejected: the save is untouched and `--strict` exits 4. */
	rejected?: boolean;
}

const FLAGS = {
	strings: ["team", "partner", "sections", "engine", "seed", "pbp-window", "mode", "by", "season"],
	numbers: ["top", "from", "to", "max", "shards", "teams"],
	booleans: ["compact", "full", "strict", "force", "json-indent"],
	multiple: ["fields", "top-sections"],
} as const;

export const parseVerbArgs = (argv: readonly string[]): ParsedArgs =>
	parseFlags(argv, { strings: [...FLAGS.strings, "top"], numbers: ["from", "to", "max", "shards", "teams"], booleans: [...FLAGS.booleans], multiple: [...FLAGS.multiple] });

const observeOptions = (args: ParsedArgs): ObserveOptions => {
	const opts: ObserveOptions = {};
	const team = args.str("team");
	if (team) opts.teamId = team;
	const sections = args.list("sections");
	if (sections.length > 0) {
		const bad = sections.filter((s) => !OBS_SECTIONS.includes(s as ObsSection));
		if (bad.length > 0) throw new UsageError(`Unknown sections ${bad.join(", ")}; valid: ${OBS_SECTIONS.join(", ")}`);
		opts.sections = sections as ObsSection[];
	}
	const fields = args.list("fields");
	if (fields.length > 0) {
		opts.fields = {};
		for (const f of fields) {
			const [table, cols] = f.split("=");
			if (!table || !cols) throw new UsageError(`--fields expects table=col,col (tables: roster, standings, freeAgents, prospects); got ${f}`);
			(opts.fields as Record<string, string[]>)[table] = cols.split("+");
		}
	}
	const top = args.str("top");
	if (top) {
		opts.top = {};
		for (const part of top.split(",")) {
			const [k, v] = part.split("=");
			const n = Number(v);
			if (!k || !Number.isFinite(n)) throw new UsageError(`--top expects name=n,name=n (roster, leaders, freeAgents, prospects, recent, upcoming, news); got ${part}`);
			(opts.top as Record<string, number>)[k] = n;
		}
	}
	if (args.bool("compact")) opts.compact = true;
	return opts;
};

export const shardedRunner = (engineName: string, shards: number) => async (jobs: PreparedMatch[]): Promise<MatchResult[]> =>
	collectSharded<ShardSimArgs, MatchResult>({ module: new URL("./shardSim.ts", import.meta.url).href, collect: "simulateJobs", args: { engineName, jobs }, shards });

export const defaultShards = (engineName: string): number => (engineName === "gyre-quick" ? 1 : shardCount());

/** Run one verb. `argv` excludes the verb and the save path. */
export const runVerb = async (ctx: VerbContext, verb: string, argv: readonly string[]): Promise<VerbOutcome> => {
	const c = ctx.controller;
	switch (verb) {
		case "help":
			return { output: helpFor(argv[0]), mutated: false };
		case "observe": {
			const args = parseVerbArgs(argv);
			return { output: c.observe(observeOptions(args)), mutated: false };
		}
		case "legal":
			return { output: c.legal(), mutated: false };
		case "info":
			return { output: c.info(), mutated: false };
		case "standings":
			return { output: c.standings(), mutated: false };
		case "schedule": {
			const args = parseVerbArgs(argv);
			const opts: { teamId?: string; from?: number; to?: number } = {};
			const team = args.str("team");
			if (team) opts.teamId = team;
			const from = args.num("from");
			if (from !== undefined) opts.from = from;
			const to = args.num("to");
			if (to !== undefined) opts.to = to;
			return { output: c.schedule(opts), mutated: false };
		}
		case "leaders": {
			const args = parseVerbArgs(argv);
			return { output: c.leaders({ top: Number(args.str("top") ?? 10) }), mutated: false };
		}
		case "history":
			return { output: c.history(), mutated: false };
		case "news": {
			const args = parseVerbArgs(argv);
			return { output: c.news(Number(args.str("top") ?? 20)), mutated: false };
		}
		case "trades": {
			const args = parseVerbArgs(argv);
			const opts: { partner?: string; top?: number } = {};
			const partner = args.str("partner");
			if (partner) opts.partner = partner;
			const top = args.str("top");
			if (top) opts.top = Number(top);
			return { output: c.tradeIdeas(opts), mutated: false };
		}
		case "inspect": {
			const id = argv[0];
			if (!id) throw new UsageError("inspect needs a playerId");
			const detail = c.inspectPlayer(id);
			return { output: detail ?? { error: `Unknown player ${id}` }, mutated: false };
		}
		case "splits": {
			const id = argv[0];
			if (!id) throw new UsageError("splits needs a playerId");
			const args = parseVerbArgs(argv.slice(1));
			const by = args.str("by") ?? "venue";
			if (!["venue", "opponent", "month", "result", "stage"].includes(by)) throw new UsageError(`splits --by expects venue|opponent|month|result|stage, got ${by}`);
			const opts: { by: "venue" | "opponent" | "month" | "result" | "stage"; season?: number | "all" } = { by: by as "venue" };
			const season = args.str("season");
			if (season === "all") opts.season = "all";
			else if (season !== undefined) opts.season = Number(season);
			return { output: c.splits(id, opts), mutated: false };
		}
		case "box": {
			const id = argv[0];
			if (!id) throw new UsageError("box needs a fixtureId");
			const box = c.boxScore(id);
			return { output: box ?? { error: `No box score for ${id}: not played, or outside the retention window.` }, mutated: false };
		}
		case "pbp": {
			const id = argv[0];
			if (!id) throw new UsageError("pbp needs a fixtureId");
			const args = parseVerbArgs(argv.slice(1));
			const pbp = c.playByPlay(id, { mode: args.bool("full") ? "full" : "highlights", maxLines: args.num("max", 400) });
			if (pbp) return { output: pbp, mutated: false };
			const box = c.boxScore(id);
			return {
				output: {
					error: box
						? `Events for ${id} were not kept (only your club's last ${c.state().config.eventWindow} fixtures keep them, and the quick engine emits none). The box score is available: box ${id}.`
						: `No fixture ${id} has been played.`,
				},
				mutated: false,
			};
		}
		case "act": {
			const raw = argv.join(" ").trim();
			if (!raw) throw new UsageError("act needs an action as JSON, e.g. act '{\"type\":\"setAutoMode\",\"on\":true}'");
			let parsed: unknown;
			try {
				parsed = JSON.parse(raw);
			} catch {
				return { output: { ok: false, error: { code: "contractInvalid", message: `Action is not valid JSON: ${raw.slice(0, 80)}` }, pending: null, legalActions: c.legal() }, mutated: false, rejected: true };
			}
			const result = c.act(parsed);
			return { output: result, mutated: result.ok, rejected: !result.ok };
		}
		case "advance": {
			const mode = argv[0];
			if (!mode || !ADVANCE_MODES.includes(mode as AdvanceMode)) throw new UsageError(`advance needs a mode: ${ADVANCE_MODES.join(", ")}`);
			const args = parseVerbArgs(argv.slice(1));
			const shards = args.num("shards", ctx.shards);
			const report = shards > 1 ? await c.advanceAsync(mode as AdvanceMode, shardedRunner(ctx.engineName, shards)) : c.advance(mode as AdvanceMode);
			return { output: report, mutated: true };
		}
		default:
			throw new UsageError(`Unknown verb "${verb}". Verbs: ${VERB_DOCS.map((v) => v.name).join(", ")}. Run help.`);
	}
};
