/**
 * The player profile could show twenty-seven attributes and change none of
 * them. This is the editing half: the form the commissioner sees, and the
 * patch that form produces.
 *
 * Both live here rather than in `main.ts` so the interesting part — deciding
 * which fields actually moved — can be tested without a DOM. The form sends
 * only what changed, because an edit is a patch and a patch that restates
 * every field would overwrite a value some other tab had just altered. The
 * input bounds mirror the controller's clamps so the browser refuses what
 * the league would only have to clamp.
 */

import { ATTRIBUTES_BY_CATEGORY, ATTRIBUTE_CATEGORIES, ATTRIBUTE_DEFINITIONS, HEIGHT_MAX_CM, HEIGHT_MIN_CM, RATING_MAX, RATING_MIN } from "../../../src/attributes/keys";
import { EDIT_AGE_MAX, EDIT_AGE_MIN, EDIT_NAME_MAX, type PlayerEdit } from "../../../src/league/control/edit";
import { MOLDS } from "../../../src/player/archetypes";
import type { PlayerDetail } from "../../../src/league/control/types";
import { esc, words } from "./model";

const numberField = (label: string, name: string, value: number, min: number, max: number, step = "1", title = "") =>
	`<label class="field edit-field"${title ? ` title="${esc(title)}"` : ""}><span>${esc(label)}</span><input name="${name}" type="number" value="${value}" min="${min}" max="${max}" step="${step}"></label>`;

/** The editable body of the player profile: identity, ratings, and terms. */
export const playerEditor = (p: PlayerDetail): string => `<form id="edit-player-form" class="player-editor" data-player-id="${esc(p.id)}">
	<h3>Commissioner edit</h3>
	<p class="panel-help">Changes apply to this league immediately. Ratings are on the same 0–100 scale the scouting reports use.</p>
	<div class="form-grid">
		<label class="field edit-field"><span>Name</span><input name="name" type="text" value="${esc(p.name)}" maxlength="${EDIT_NAME_MAX}" required></label>
		${numberField("Age", "age", p.age, EDIT_AGE_MIN, EDIT_AGE_MAX)}
		${numberField("Height (cm)", "heightCm", p.heightCm, HEIGHT_MIN_CM, HEIGHT_MAX_CM)}
		<label class="field edit-field"><span>Archetype</span><select name="archetype">${MOLDS.map((m) => `<option value="${m.id}" ${m.id === p.archetype ? "selected" : ""}>${esc(words(m.id))}</option>`).join("")}</select></label>
	</div>
	${p.contract ? `<h4>Contract</h4><div class="form-grid">${numberField("Amount per season", "contract.amount", p.contract.amount, 0, 99, ".1")}${numberField("Through season", "contract.endSeason", p.contract.endSeason, p.contract.startSeason, p.contract.startSeason + 20)}</div>` : `<p class="panel-help">This player is unsigned, so there are no terms to edit.</p>`}
	${ATTRIBUTE_CATEGORIES.map((category) => `<h4>${esc(words(category))}</h4><div class="edit-grid">${(ATTRIBUTES_BY_CATEGORY[category] as readonly string[]).map((key) => numberField(words(key), `raw.${key}`, p.raw[key] ?? 0, RATING_MIN, RATING_MAX, "1", ATTRIBUTE_DEFINITIONS[key as keyof typeof ATTRIBUTE_DEFINITIONS] ?? "")).join("")}</div>`).join("")}
	<div class="form-actions"><button class="button" type="submit">Save changes</button><button class="button secondary" type="button" data-close>Cancel</button></div>
</form>`;

/** A number the commissioner actually typed, or undefined for blank and nonsense. */
const typed = (value: string | undefined): number | undefined => {
	if (value === undefined || value.trim() === "") return undefined;
	const n = Number(value);
	return Number.isFinite(n) ? n : undefined;
};

/** The patch a submitted editor form describes: the fields that moved, and nothing else. */
export function playerEditFrom(p: PlayerDetail, values: Record<string, string>): PlayerEdit | null {
	const edit: PlayerEdit = { playerId: p.id };
	const name = values.name?.trim();
	if (name && name !== p.name) edit.name = name;
	const age = typed(values.age);
	if (age !== undefined && age !== p.age) edit.age = age;
	const heightCm = typed(values.heightCm);
	if (heightCm !== undefined && heightCm !== p.heightCm) edit.heightCm = heightCm;
	if (values.archetype && values.archetype !== p.archetype) edit.archetype = values.archetype as PlayerEdit["archetype"];
	const raw: Record<string, number> = {};
	for (const [key, current] of Object.entries(p.raw)) {
		const next = typed(values[`raw.${key}`]);
		if (next !== undefined && next !== current) raw[key] = next;
	}
	if (Object.keys(raw).length > 0) edit.raw = raw;
	if (p.contract) {
		const contract: { amount?: number; endSeason?: number } = {};
		const amount = typed(values["contract.amount"]);
		if (amount !== undefined && amount !== p.contract.amount) contract.amount = amount;
		const endSeason = typed(values["contract.endSeason"]);
		if (endSeason !== undefined && endSeason !== p.contract.endSeason) contract.endSeason = endSeason;
		if (contract.amount !== undefined || contract.endSeason !== undefined) edit.contract = contract;
	}
	return Object.keys(edit).length > 1 ? edit : null;
}
