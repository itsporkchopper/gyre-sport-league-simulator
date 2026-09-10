/**
 * Machine-readable help.
 *
 * An agent bootstraps with one call: every verb with its usage, every action
 * with its shape and an example, the advance modes, the observation
 * sections, the exit codes and the loop it is expected to run.
 */

import { HINTS } from "../league/control/hints";
import { ADVANCE_MODES, OBS_SECTIONS } from "../league/control/types";
import { ENGINE_FLAGS } from "./engines";

export interface VerbDoc {
	name: string;
	usage: string;
	description: string;
	mutating: boolean;
	needsSave: boolean;
}

export const VERB_DOCS: readonly VerbDoc[] = [
	{ name: "help", usage: "help [verb|action]", description: "This document, or one verb or action.", mutating: false, needsSave: false },
	{ name: "new", usage: "new <save.json> --seed <s> [--team t01] [--teams 16] [--engine positional|quick] [--pbp-window 5] [--moon | --gravity 1.62] [--spout-elevation 0] [--spout-speed 1.5] [--rotation-rpm 1.0] [--force]", description: "Create a league and write the save. --moon plays every fixture at lunar gravity (1.62 m/s^2); --gravity sets any value and wins over --moon. --spout-elevation angles the Spout's exit line above the horizontal in degrees, so a scored ball is ejected into the air instead of rolling out (TDD 4.1 is 0), and --spout-speed sets how fast it leaves (4.1 is 1.5 m/s). --rotation-rpm turns the Keep faster or slower (4.1 is 1.0; 13.2 Fast Gyre is 1.5).", mutating: true, needsSave: false },
	{ name: "observe", usage: "observe <save.json> [--team t05] [--sections clock,you,pending,legal] [--fields roster=id,name,ovr] [--top leaders=10,freeAgents=5] [--compact]", description: "The decision-oriented read model.", mutating: false, needsSave: true },
	{ name: "legal", usage: "legal <save.json>", description: "Legal actions now, with hints and examples.", mutating: false, needsSave: true },
	{ name: "act", usage: "act <save.json> '<action-json>' [--strict]", description: "Apply one action; writes the save only when ok.", mutating: true, needsSave: true },
	{ name: "advance", usage: "advance <save.json> <matchday|week|toDecision|toPlayoffs|season|nextPhase> [--shards k]", description: "Move time forward; stops at your decisions.", mutating: true, needsSave: true },
	{ name: "undo", usage: "undo <save.json>", description: "Swap the save with the copy taken before the last mutating verb.", mutating: true, needsSave: true },
	{ name: "inspect", usage: "inspect <save.json> <playerId>", description: "Full detail on one player.", mutating: false, needsSave: true },
	{ name: "splits", usage: "splits <save.json> <playerId> [--by venue|opponent|month|result|stage] [--season n|all]", description: "One player's season cut by venue, opponent, stretch, result or stage, plus his career line.", mutating: false, needsSave: true },
	{ name: "box", usage: "box <save.json> <fixtureId>", description: "Box score of a played fixture.", mutating: false, needsSave: true },
	{ name: "pbp", usage: "pbp <save.json> <fixtureId> [--full] [--max 400]", description: "Play-by-play where events were retained (your fixtures, positional engine).", mutating: false, needsSave: true },
	{ name: "standings", usage: "standings <save.json>", description: "The table.", mutating: false, needsSave: true },
	{ name: "schedule", usage: "schedule <save.json> [--team t01] [--from 1] [--to 30]", description: "Fixtures with results where played.", mutating: false, needsSave: true },
	{ name: "leaders", usage: "leaders <save.json> [--top 10]", description: "Statistical leaders this season.", mutating: false, needsSave: true },
	{ name: "history", usage: "history <save.json>", description: "Champions, awards, drafts, records, your transactions.", mutating: false, needsSave: true },
	{ name: "news", usage: "news <save.json> [--top 20]", description: "Recent news items.", mutating: false, needsSave: true },
	{ name: "trades", usage: "trades <save.json> [--partner t05] [--top 6]", description: "Trades a partner would accept that fix your weakest role; each carries a ready-to-run trade.", mutating: false, needsSave: true },
	{ name: "info", usage: "info <save.json>", description: "Save metadata.", mutating: false, needsSave: true },
	{ name: "repl", usage: "repl <save.json> [--engine ...] [--shards k]", description: "Read the same verbs line by line from stdin; one JSON object per command.", mutating: true, needsSave: true },
];

export const EXIT_CODES = { ok: 0, internal: 1, usage: 2, save: 3, strictRejected: 4 } as const;

export const helpDocument = () => ({
	usage: "node --run gm -- <verb> <save.json> [args] [--engine positional|quick]",
	loop: ["help once", "new or observe", "decide", "act '<json>' or advance <mode>", "observe again; repeat"],
	verbs: VERB_DOCS,
	actions: HINTS,
	advanceModes: ADVANCE_MODES.map((mode) => ({ mode, description: ADVANCE_DESCRIPTIONS[mode] })),
	sections: OBS_SECTIONS,
	engines: ENGINE_FLAGS,
	exitCodes: EXIT_CODES,
	pendingKinds: {
		draftPick: "Your pick is on the clock: act draftPick with an id from pending.board.",
		resign: "One expiring player at a time: act resignDecision { playerId, keep }.",
		freeAgency: "One market round: act submitFaOffers { offers } (empty list bids nothing) or skipFreeAgency.",
		rosterLimit: "Your roster is outside the band: act waive or signFreeAgent until pending clears.",
	},
	repl: { input: "one command per line, same verbs without the save path; act takes raw JSON after the verb", output: 'one line per command: {"cmd","ok","result"|"error"}', dotCommands: [".help", ".save", ".undo", ".quit"] },
});

const ADVANCE_DESCRIPTIONS: Record<(typeof ADVANCE_MODES)[number], string> = {
	matchday: "Play the next matchday (crossing bookkeeping phases to reach it).",
	week: "Play up to three matchdays.",
	toDecision: "Run until you must decide, or one full season has passed.",
	toPlayoffs: "Finish the regular season and open the playoffs.",
	season: "Run to the next preseason, stopping at each of your decisions.",
	nextPhase: "Cross exactly one phase boundary (finishing the matchdays of a match phase first).",
};

export const helpFor = (topic: string | undefined): unknown => {
	const doc = helpDocument();
	if (!topic) return doc;
	const verb = VERB_DOCS.find((v) => v.name === topic);
	if (verb) return verb;
	if (topic in HINTS) return { action: topic, ...HINTS[topic as keyof typeof HINTS] };
	return { error: `No help for "${topic}". Verbs: ${VERB_DOCS.map((v) => v.name).join(", ")}. Actions: ${Object.keys(HINTS).join(", ")}.` };
};
