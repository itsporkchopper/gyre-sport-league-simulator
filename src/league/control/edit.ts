/**
 * The commissioner's surface: editing a player who already exists.
 *
 * `GameAction` is deliberately unable to express this. Every variant there
 * acts as the human club, which is what makes it impossible to transact as
 * somebody else (types.ts); a commissioner reaches any player on any club,
 * so folding an edit into that union would both break the promise and leak
 * an entry into `legalActions`, where an agent would read it as a move it
 * is allowed to make. The edit therefore arrives through its own door.
 *
 * An edit is a patch: an absent key is a field left alone. Ratings and
 * measurements are clamped rather than refused, because a commissioner
 * typing 400 into throwPower means "as high as it goes"; a key that names
 * no attribute, or a value that is not a number at all, is a mistake worth
 * a sentence rather than a guess.
 */

import { ATTRIBUTE_KEYS, HEIGHT_MAX_CM, HEIGHT_MIN_CM, RATING_MAX, RATING_MIN, type RawKey } from "../../attributes/keys";
import { MOLDS, type ArchetypeId } from "../../player/archetypes";
import { AGE_MIN } from "../../player/age";
import { RETIRE_HAZARD } from "../constants";
import { fail, succeed, type ActionResult as LeagueActionResult, type LeagueState } from "../types";

/** The youngest a commissioner may make a player: the generator's floor. */
export const EDIT_AGE_MIN = AGE_MIN;
/** The oldest: the age at which the retirement hazard reaches certainty, so nobody plays past it. */
export const EDIT_AGE_MAX = RETIRE_HAZARD[RETIRE_HAZARD.length - 1]![0];
/** A name has to fit a box score line. */
export const EDIT_NAME_MAX = 40;

export interface PlayerEdit {
	playerId: string;
	name?: string;
	age?: number;
	heightCm?: number;
	archetype?: ArchetypeId;
	/** A partial patch: only the named attributes move. */
	raw?: Partial<Record<RawKey, number>>;
	/** Only for a player under contract; `endSeason` is inclusive. */
	contract?: { amount?: number; endSeason?: number };
}

export type EditValidation = { ok: true; edit: PlayerEdit } | { ok: false; error: string };

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const finite = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
const clamp = (value: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, value));
const ATTRIBUTE_SET = new Set<string>(ATTRIBUTE_KEYS);
const ARCHETYPE_IDS = MOLDS.map((m) => m.id);

const shapeError = (detail: string): EditValidation => ({ ok: false, error: `editPlayer: ${detail}.` });

/** Narrows an edit from the wire, naming the first field that is wrong. */
export const validatePlayerEdit = (input: unknown): EditValidation => {
	if (!isRecord(input)) return shapeError(`an edit is a JSON object with a "playerId"; got ${input === null ? "null" : typeof input}`);
	if (typeof input.playerId !== "string" || input.playerId.length === 0) return shapeError("playerId must be a player id");
	const edit: PlayerEdit = { playerId: input.playerId };
	if (input.name !== undefined) {
		if (typeof input.name !== "string") return shapeError("name must be text");
		const name = input.name.trim();
		if (name.length === 0) return shapeError("name cannot be blank");
		if (name.length > EDIT_NAME_MAX) return shapeError(`name must be ${EDIT_NAME_MAX} characters or fewer`);
		edit.name = name;
	}
	if (input.age !== undefined) {
		if (!finite(input.age)) return shapeError("age must be a number");
		edit.age = clamp(Math.round(input.age), EDIT_AGE_MIN, EDIT_AGE_MAX);
	}
	if (input.heightCm !== undefined) {
		if (!finite(input.heightCm)) return shapeError("heightCm must be a number");
		edit.heightCm = clamp(input.heightCm, HEIGHT_MIN_CM, HEIGHT_MAX_CM);
	}
	if (input.archetype !== undefined) {
		if (typeof input.archetype !== "string" || !ARCHETYPE_IDS.includes(input.archetype as ArchetypeId)) return shapeError(`archetype ${JSON.stringify(input.archetype)} is not one of ${ARCHETYPE_IDS.join(", ")}`);
		edit.archetype = input.archetype as ArchetypeId;
	}
	if (input.raw !== undefined) {
		if (!isRecord(input.raw)) return shapeError(`raw must be an object keyed by attribute (${ATTRIBUTE_KEYS.slice(0, 4).join(", ")}, …)`);
		const raw: Partial<Record<RawKey, number>> = {};
		for (const [key, value] of Object.entries(input.raw)) {
			if (!ATTRIBUTE_SET.has(key)) return shapeError(`raw.${key} is not a rated attribute`);
			if (!finite(value)) return shapeError(`raw.${key} must be a number`);
			raw[key as RawKey] = clamp(value, RATING_MIN, RATING_MAX);
		}
		edit.raw = raw;
	}
	if (input.contract !== undefined) {
		if (!isRecord(input.contract)) return shapeError("contract must be an object with amount and/or endSeason");
		const contract: { amount?: number; endSeason?: number } = {};
		if (input.contract.amount !== undefined) {
			if (!finite(input.contract.amount) || input.contract.amount < 0) return shapeError("contract.amount must be a number of nought or more");
			contract.amount = input.contract.amount;
		}
		const endSeason = input.contract.endSeason;
		if (endSeason !== undefined) {
			if (!finite(endSeason) || !Number.isInteger(endSeason)) return shapeError("contract.endSeason must be a whole season");
			contract.endSeason = endSeason;
		}
		if (contract.amount === undefined && contract.endSeason === undefined) return shapeError("contract must set amount or endSeason");
		edit.contract = contract;
	}
	if (Object.keys(edit).length === 1) return shapeError("an edit must change at least one field");
	return { ok: true, edit };
};

/** Applies a validated patch in place. The master stream is never touched. */
export const applyPlayerEdit = (s: LeagueState, edit: PlayerEdit): LeagueActionResult<string> => {
	const player = s.players[edit.playerId];
	if (!player) return fail("unknownPlayer", `No player ${JSON.stringify(edit.playerId)} in this league.`);
	const career = s.careers[edit.playerId];
	if (edit.contract) {
		if (!career?.contract) return fail("notOnRoster", `${player.name} is not under contract; sign the player before editing terms.`);
		const endSeason = edit.contract.endSeason ?? career.contract.endSeason;
		if (endSeason < s.season) return fail("contractInvalid", `A contract cannot end in season ${endSeason}; the league is in season ${s.season}.`);
		if (endSeason < career.contract.startSeason) return fail("contractInvalid", `A contract cannot end in season ${endSeason}; it began in season ${career.contract.startSeason}.`);
	}
	if (edit.name !== undefined) player.name = edit.name;
	if (edit.age !== undefined) player.age = edit.age;
	if (edit.heightCm !== undefined) player.anthro.heightCm = edit.heightCm;
	if (edit.archetype !== undefined) player.archetype = edit.archetype;
	if (edit.raw) for (const [key, value] of Object.entries(edit.raw)) player.raw[key as RawKey] = value;
	if (edit.contract && career?.contract) {
		if (edit.contract.amount !== undefined) career.contract.amount = edit.contract.amount;
		if (edit.contract.endSeason !== undefined) career.contract.endSeason = edit.contract.endSeason;
	}
	return succeed(player.name);
};
