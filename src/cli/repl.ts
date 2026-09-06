/**
 * The REPL: the same verbs, one process, one JSON line per command.
 *
 * For a long session the per-process cost of the one-shot driver adds up;
 * this reads verbs line by line from stdin (`act` takes raw JSON after the
 * verb, so no shell quoting), prints exactly one object per command, and
 * writes the save after every mutating command, so a crash loses nothing
 * and the semantics match the one-shot path exactly. Prompts go to stderr
 * and only on a TTY, so piped NDJSON stays clean.
 */

import { createInterface } from "node:readline";
import { UsageError } from "./args";
import { helpDocument } from "./help";
import { readSave, snapshotUndo, swapUndo, writeAtomic } from "./io";
import { GameController } from "../league/control/controller";
import { runVerb, type VerbContext } from "./verbs";

const splitLine = (line: string): { verb: string; rest: string[] } => {
	const trimmed = line.trim();
	const space = trimmed.indexOf(" ");
	const verb = space < 0 ? trimmed : trimmed.slice(0, space);
	const tail = space < 0 ? "" : trimmed.slice(space + 1).trim();
	if (verb === "act") return { verb, rest: tail ? [tail] : [] };
	return { verb, rest: tail ? tail.split(/\s+/) : [] };
};

export const runRepl = async (ctx: VerbContext, file: string): Promise<void> => {
	const tty = process.stdin.isTTY === true;
	const out = (v: unknown): void => {
		process.stdout.write(`${JSON.stringify(v)}\n`);
	};
	const prompt = (): void => {
		if (tty) process.stderr.write("gm> ");
	};
	if (tty) process.stderr.write("Gyre GM. One verb per line; .help for the document; .quit to leave.\n");
	const rl = createInterface({ input: process.stdin, crlfDelay: Infinity, terminal: false });
	prompt();
	for await (const line of rl) {
		if (!line.trim()) {
			prompt();
			continue;
		}
		const { verb, rest } = splitLine(line);
		if (verb === ".quit" || verb === ".exit") break;
		if (verb === ".help") {
			out({ cmd: ".help", ok: true, result: helpDocument() });
			prompt();
			continue;
		}
		if (verb === ".save") {
			snapshotUndo(file);
			writeAtomic(file, ctx.controller.save());
			out({ cmd: ".save", ok: true, result: ctx.controller.info() });
			prompt();
			continue;
		}
		if (verb === ".undo" || verb === "undo") {
			if (!swapUndo(file)) out({ cmd: "undo", ok: false, error: "Nothing to undo." });
			else {
				ctx.controller = GameController.load(readSave(file), ctx.engine).controller;
				out({ cmd: "undo", ok: true, result: ctx.controller.info() });
			}
			prompt();
			continue;
		}
		try {
			const outcome = await runVerb(ctx, verb, rest);
			if (outcome.mutated) {
				snapshotUndo(file);
				writeAtomic(file, ctx.controller.save());
			}
			out({ cmd: verb, ok: !outcome.rejected, result: outcome.output });
		} catch (e) {
			out({ cmd: verb, ok: false, error: e instanceof UsageError ? e.message : e instanceof Error ? e.message : String(e) });
		}
		prompt();
	}
};
