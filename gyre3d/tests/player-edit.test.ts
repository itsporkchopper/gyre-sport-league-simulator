import { describe, expect, it } from "vitest";
import { GameController } from "../../src/league/control/controller";
import { quickEngine } from "../../src/engine/quick";
import { EDIT_AGE_MAX, EDIT_AGE_MIN } from "../../src/league/control/edit";
import { HEIGHT_MAX_CM, HEIGHT_MIN_CM, RATING_MAX, RATING_MIN } from "../../src/attributes/keys";
import { playerEditFrom, playerEditor } from "../src/franchise/edit-player";
import type { PlayerDetail } from "../../src/league/control/types";

const make = () => {
	const c = GameController.newLeague({ seed: "editor-web", humanTeamId: "t01", config: { teams: 4, bestOf: [1, 1] } }, quickEngine);
	c.advance("nextPhase");
	return c;
};
const someone = (c: GameController): PlayerDetail => c.inspectPlayer(c.observe({ sections: ["you"] }).you!.roster[0]!.id)!;

describe("the commissioner's player editor", () => {
	it("offers an input for every rated attribute, carrying the current value", () => {
		const p = someone(make());
		const html = playerEditor(p);

		for (const [key, value] of Object.entries(p.raw)) {
			expect(html).toContain(`name="raw.${key}"`);
			expect(html).toContain(`value="${value}"`);
		}
	});

	it("bounds every input the way the controller bounds the field", () => {
		const html = playerEditor(someone(make()));

		expect(html).toContain(`min="${RATING_MIN}" max="${RATING_MAX}"`);
		expect(html).toContain(`min="${EDIT_AGE_MIN}" max="${EDIT_AGE_MAX}"`);
		expect(html).toContain(`min="${HEIGHT_MIN_CM}" max="${HEIGHT_MAX_CM}"`);
	});

	it("escapes a name that carries markup", () => {
		const p = { ...someone(make()), name: '<img src=x onerror="alert(1)">' };

		expect(playerEditor(p)).not.toContain("<img src=x");
	});

	it("offers contract fields only for a player under contract", () => {
		const c = make();
		const signed = someone(c);
		expect(playerEditor(signed)).toContain('name="contract.amount"');

		expect(playerEditor({ ...signed, contract: null, teamId: null })).not.toContain('name="contract.amount"');
	});

	it("sends only the fields the commissioner actually changed", () => {
		const p = someone(make());
		const values: Record<string, string> = { name: p.name, age: String(p.age), heightCm: String(p.heightCm), archetype: p.archetype };
		for (const [key, value] of Object.entries(p.raw)) values[`raw.${key}`] = String(value);
		values["raw.vision"] = String(p.raw.vision! + 9);

		const edit = playerEditFrom(p, values);

		expect(edit).toEqual({ playerId: p.id, raw: { vision: p.raw.vision! + 9 } });
	});

	it("returns null when nothing moved", () => {
		const p = someone(make());
		const values: Record<string, string> = { name: p.name, age: String(p.age), heightCm: String(p.heightCm), archetype: p.archetype };
		for (const [key, value] of Object.entries(p.raw)) values[`raw.${key}`] = String(value);

		expect(playerEditFrom(p, values)).toBeNull();
	});

	it("carries a renamed player, a new age and a new contract through as numbers", () => {
		const p = someone(make());
		const edit = playerEditFrom(p, { name: "Sable Quint", age: String(p.age + 1), heightCm: String(p.heightCm), archetype: p.archetype, "contract.amount": "13.5", "contract.endSeason": String(p.contract!.endSeason + 2) })!;

		expect(edit.name).toBe("Sable Quint");
		expect(edit.age).toBe(p.age + 1);
		expect(edit.contract).toEqual({ amount: 13.5, endSeason: p.contract!.endSeason + 2 });
		expect(edit.heightCm).toBeUndefined();
	});

	it("ignores a blank or unparseable field rather than sending a NaN", () => {
		const p = someone(make());

		expect(playerEditFrom(p, { age: "", heightCm: "  ", "raw.vision": "tall" })).toBeNull();
	});

	it("produces an edit the controller accepts end to end", () => {
		const c = make();
		const p = someone(c);
		const edit = playerEditFrom(p, { name: "Odile Marchetti", "raw.throwPower": String(RATING_MAX) })!;

		const r = c.editPlayer(edit);

		expect(r.ok, r.error?.message).toBe(true);
		expect(c.state().players[p.id]!.name).toBe("Odile Marchetti");
		expect(c.state().players[p.id]!.raw.throwPower).toBe(RATING_MAX);
	});
});
