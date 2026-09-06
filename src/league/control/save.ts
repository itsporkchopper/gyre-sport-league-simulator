/**
 * The save envelope.
 *
 * A save is the league state wrapped with the format name, the save version
 * and the engine it was last played with, written by `canonicalJson` so the
 * same world is always the same bytes. Loading checks each layer in order
 * and names the first one that fails; an engine mismatch is a warning the
 * caller may surface, never an error.
 */

import { canonicalJson, LEAGUE_SAVE_VERSION } from "../serialize";
import type { LeagueState } from "../types";

export const SAVE_FORMAT = "gyre-league-save";

export interface SaveEnvelope {
	format: string;
	saveVersion: number;
	engine: string;
	state: LeagueState;
}

export class SaveError extends Error {
	constructor(
		message: string,
		readonly kind: "notJson" | "format" | "version" | "shape",
	) {
		super(message);
		this.name = "SaveError";
	}
}

export const encodeSave = (state: LeagueState, engine: string): string =>
	`${canonicalJson({ format: SAVE_FORMAT, saveVersion: LEAGUE_SAVE_VERSION, engine, state })}\n`;

const REQUIRED_KEYS = ["config", "seed", "season", "phase", "teamIds", "teams", "players", "careers", "history", "transactions", "news", "rngState"] as const;

export const decodeSave = (text: string): SaveEnvelope => {
	let parsed: unknown;
	try {
		parsed = JSON.parse(text);
	} catch {
		throw new SaveError("Save file is not valid JSON.", "notJson");
	}
	if (!parsed || typeof parsed !== "object") throw new SaveError("Save file is not a JSON object.", "shape");
	const env = parsed as Partial<SaveEnvelope>;
	if (env.format !== SAVE_FORMAT) throw new SaveError(`Not a Gyre league save (format ${JSON.stringify(env.format)}; expected ${SAVE_FORMAT}).`, "format");
	if (typeof env.saveVersion !== "number") throw new SaveError("Save has no saveVersion.", "shape");
	if (env.saveVersion > LEAGUE_SAVE_VERSION) throw new SaveError(`Save version ${env.saveVersion} was written by a newer build; this build reads version ${LEAGUE_SAVE_VERSION}.`, "version");
	if (env.saveVersion < LEAGUE_SAVE_VERSION) throw new SaveError(`Save version ${env.saveVersion} has no migration to ${LEAGUE_SAVE_VERSION}.`, "version");
	if (!env.state || typeof env.state !== "object") throw new SaveError("Save has no state.", "shape");
	const missing = REQUIRED_KEYS.filter((k) => !(k in (env.state as object)));
	if (missing.length > 0) throw new SaveError(`Save state is missing ${missing.join(", ")}.`, "shape");
	return { format: env.format, saveVersion: env.saveVersion, engine: typeof env.engine === "string" ? env.engine : "unknown", state: env.state };
};
