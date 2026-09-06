/**
 * Saves.
 *
 * A league must round-trip through a file byte-for-byte or a resumed save is
 * a different world. `canonicalJson` writes keys sorted and omits
 * `undefined` values (as `JSON.stringify` does), which the replay
 * fingerprint's `stableStringify` deliberately does not: it writes `null`,
 * which would turn an absent presence-gated key into a present one on reload.
 */

import type { LeagueState } from "./types";

export const LEAGUE_SAVE_VERSION = 1;

export interface LeagueSave {
	version: number;
	state: LeagueState;
}

export class LeagueSaveError extends Error {
	constructor(
		message: string,
		readonly kind: "notJson" | "shape" | "version",
	) {
		super(message);
		this.name = "LeagueSaveError";
	}
}

export const canonicalJson = (value: unknown): string => {
	const walk = (v: unknown): string | undefined => {
		if (v === undefined) return undefined;
		if (v === null || typeof v === "number" || typeof v === "boolean" || typeof v === "string") return JSON.stringify(v);
		if (Array.isArray(v)) return `[${v.map((x) => walk(x) ?? "null").join(",")}]`;
		if (typeof v === "object") {
			const parts: string[] = [];
			for (const key of Object.keys(v as Record<string, unknown>).sort()) {
				const inner = walk((v as Record<string, unknown>)[key]);
				if (inner !== undefined) parts.push(`${JSON.stringify(key)}:${inner}`);
			}
			return `{${parts.join(",")}}`;
		}
		return undefined;
	};
	return walk(value) ?? "null";
};

export const serializeLeague = (state: LeagueState): string => canonicalJson({ version: LEAGUE_SAVE_VERSION, state });

export const deserializeLeague = (text: string): LeagueState => {
	let parsed: unknown;
	try {
		parsed = JSON.parse(text);
	} catch {
		throw new LeagueSaveError("Save is not valid JSON", "notJson");
	}
	if (!parsed || typeof parsed !== "object") throw new LeagueSaveError("Save is not an object", "shape");
	const save = parsed as Partial<LeagueSave>;
	if (typeof save.version !== "number") throw new LeagueSaveError("Save has no version", "shape");
	if (save.version > LEAGUE_SAVE_VERSION) throw new LeagueSaveError(`Save version ${save.version} was written by a newer build (this build reads ${LEAGUE_SAVE_VERSION})`, "version");
	if (save.version < LEAGUE_SAVE_VERSION) throw new LeagueSaveError(`Save version ${save.version} has no migration to ${LEAGUE_SAVE_VERSION}`, "version");
	if (!save.state || typeof save.state !== "object") throw new LeagueSaveError("Save has no state", "shape");
	const state = save.state;
	for (const key of ["config", "seed", "season", "phase", "teamIds", "teams", "players", "careers", "history", "rngState"] as const) {
		if (!(key in state)) throw new LeagueSaveError(`Save state is missing "${key}"`, "shape");
	}
	return state;
};
