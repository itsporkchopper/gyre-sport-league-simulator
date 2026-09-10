/**
 * The GM driver: one shot per process.
 *
 * `node --run gm -- <verb> <save.json> [args]` loads the save, runs one
 * controller operation, writes the save back atomically if the verb
 * mutated, and prints JSON to stdout. Because the save carries the master
 * stream state, a sequence of invocations is bit-for-bit identical to
 * driving the controller in one process. Errors go to stderr as one JSON
 * line plus a sentence; exit codes: 0 ok, 1 internal, 2 usage, 3 save
 * problem, 4 rejected action under --strict.
 */

import { existsSync } from "node:fs";
import { MOON_GRAVITY } from "../engine/positional/constants";
import { GameController } from "../league/control/controller";
import { SaveError } from "../league/control/save";
import { LeagueError } from "../league/engine";
import { parseFlags, UsageError } from "./args";
import { ENGINE_FLAGS, engineFlagOfName, resolveEngine } from "./engines";
import { EXIT_CODES, helpFor, VERB_DOCS } from "./help";
import { fileInfo, readSave, SaveFileError, snapshotUndo, swapUndo, writeAtomic } from "./io";
import { runRepl } from "./repl";
import { defaultShards, runVerb } from "./verbs";

const print = (value: unknown, indent: number): void => {
	process.stdout.write(`${JSON.stringify(value, null, indent > 0 ? indent : undefined)}\n`);
};

const fail = (message: string, code: number): never => {
	process.stderr.write(`${JSON.stringify({ error: message })}\n${message}\n`);
	process.exit(code);
};

const main = async (): Promise<void> => {
	const argv = process.argv.slice(2);
	const verb = argv[0];
	if (!verb || verb === "help" || verb === "--help" || verb === "-h") {
		print(helpFor(argv[1]), 2);
		return;
	}
	const doc = VERB_DOCS.find((v) => v.name === verb);
	if (!doc) fail(`Unknown verb "${verb}". Verbs: ${VERB_DOCS.map((v) => v.name).join(", ")}. Run: node --run gm -- help`, EXIT_CODES.usage);
	const file = argv[1];
	if (!file) fail(`${verb} needs a save path. Usage: ${doc!.usage}`, EXIT_CODES.usage);
	const rest = argv.slice(2);
	// Global flags are parsed loosely here and again, strictly, by the verb.
	const globals = parseFlags(rest.filter((a, i, arr) => ["--engine", "--shards", "--json-indent", "--seed", "--team", "--teams", "--pbp-window", "--force", "--strict", "--moon", "--gravity", "--spout-elevation", "--spout-speed", "--rotation-rpm"].some((f) => a.startsWith(f) || arr[i - 1] === f)), {
		strings: ["engine", "seed", "team", "pbp-window"],
		numbers: ["shards", "json-indent", "teams", "gravity", "spout-elevation", "spout-speed", "rotation-rpm"],
		booleans: ["force", "strict", "moon"],
	});
	const indent = globals.num("json-indent", 2);

	try {
		if (verb === "new") {
			if (existsSync(file!) && !globals.bool("force")) fail(`${file} exists; pass --force to overwrite.`, EXIT_CODES.usage);
			const seed = globals.str("seed");
			if (!seed) fail("new needs --seed <string>", EXIT_CODES.usage);
			const engineFlag = globals.str("engine", "positional");
			if (!ENGINE_FLAGS.includes(engineFlag as (typeof ENGINE_FLAGS)[number])) fail(`--engine must be ${ENGINE_FLAGS.join(" or ")}`, EXIT_CODES.usage);
			const engine = resolveEngine(engineFlag);
			const config: Record<string, unknown> = {};
			const teams = globals.num("teams");
			if (teams !== undefined) config.teams = teams;
			const window = globals.str("pbp-window");
			if (window !== undefined) config.eventWindow = Number(window);
			// --moon is the preset; --gravity is the same knob with a number on it, and
			// wins when both are given so a stated value is never silently overridden.
			const gravity = globals.num("gravity") ?? (globals.bool("moon") ? MOON_GRAVITY : undefined);
			if (gravity !== undefined) config.gravityMps2 = gravity;
			const elevation = globals.num("spout-elevation");
			if (elevation !== undefined) config.spoutElevationDeg = elevation;
			const spoutSpeed = globals.num("spout-speed");
			if (spoutSpeed !== undefined) config.spoutSpeedMps = spoutSpeed;
			const rotation = globals.num("rotation-rpm");
			if (rotation !== undefined) config.rotationRpm = rotation;
			const human = globals.str("team", "t01");
			const controller = GameController.newLeague({ seed: seed!, humanTeamId: human, config, engineName: engine.name }, engine);
			writeAtomic(file!, controller.save());
			print({ info: controller.info(), observation: controller.observe() }, indent);
			return;
		}

		const text = readSave(file!);
		const recorded = (() => {
			try {
				return (JSON.parse(text) as { engine?: string }).engine;
			} catch {
				return undefined;
			}
		})();
		const engineFlag = globals.str("engine") ?? (recorded ? engineFlagOfName(recorded) : undefined) ?? "positional";
		const engine = resolveEngine(engineFlag);
		const { controller, engineWarning } = GameController.load(text, engine);
		if (engineWarning) process.stderr.write(`${engineWarning}\n`);
		const shards = globals.num("shards", defaultShards(engine.name));
		const ctx = { controller, engine, engineName: engine.name, shards };

		if (verb === "undo") {
			if (!swapUndo(file!)) fail(`Nothing to undo for ${file}.`, EXIT_CODES.usage);
			const restored = GameController.load(readSave(file!), engine).controller;
			print({ restored: true, info: restored.info() }, indent);
			return;
		}
		if (verb === "info") {
			print({ ...controller.info(), file: fileInfo(file!) }, indent);
			return;
		}
		if (verb === "repl") {
			await runRepl(ctx, file!);
			return;
		}
		const before = doc!.mutating ? text : undefined;
		const outcome = await runVerb(ctx, verb, rest);
		if (outcome.mutated) {
			const after = controller.save();
			if (after !== before) {
				snapshotUndo(file!);
				writeAtomic(file!, after);
			}
		}
		print(outcome.output, indent);
		if (outcome.rejected && globals.bool("strict")) process.exit(EXIT_CODES.strictRejected);
	} catch (e) {
		if (e instanceof UsageError) fail(e.message, EXIT_CODES.usage);
		if (e instanceof SaveError || e instanceof SaveFileError) fail(e.message, EXIT_CODES.save);
		if (e instanceof LeagueError) fail(`${e.name}: ${e.message}`, EXIT_CODES.internal);
		const message = e instanceof Error ? `${e.message}\n${e.stack ?? ""}` : String(e);
		fail(message, EXIT_CODES.internal);
	}
};

void main();
