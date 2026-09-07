import { describe, expect, it } from "vitest";
import { quickEngine } from "../src/engine/quick";
import { GameController } from "../src/league/control/controller";
import { EDIT_AGE_MAX, EDIT_AGE_MIN } from "../src/league/control/edit";
import { HEIGHT_MAX_CM, HEIGHT_MIN_CM, RATING_MAX, RATING_MIN } from "../src/attributes/keys";
import type { GameAction } from "../src/league/control/types";

const newGm = (seed: string, teams = 8, humanTeamId = "t01") => GameController.newLeague({ seed, humanTeamId, config: { teams, playoffTeams: 4 } }, quickEngine);

/** A signed player on the human club, so contract edits have something to edit. */
const someone = (c: GameController) => c.observe({ sections: ["you"] }).you!.roster[0]!.id;

describe("commissioner player edit", () => {
	it("renames a player and leaves every other field untouched", () => {
		const c = newGm("edit-rename");
		const id = someone(c);
		const before = structuredClone(c.state().players[id]!);

		const r = c.editPlayer({ playerId: id, name: "Wren Halloway" });

		expect(r.ok, r.error?.message).toBe(true);
		const after = c.state().players[id]!;
		expect(after.name).toBe("Wren Halloway");
		expect({ ...after, name: before.name }).toEqual(before);
	});

	it("trims a name and rejects one that is empty", () => {
		const c = newGm("edit-name-shape");
		const id = someone(c);

		expect(c.editPlayer({ playerId: id, name: "  Ilse Vantor  " }).ok).toBe(true);
		expect(c.state().players[id]!.name).toBe("Ilse Vantor");

		const r = c.editPlayer({ playerId: id, name: "   " });
		expect(r.ok).toBe(false);
		expect(r.error?.code).toBe("contractInvalid");
		expect(r.error?.message).toContain("name");
	});

	it("clamps raw ratings to the rating scale", () => {
		const c = newGm("edit-clamp-raw");
		const id = someone(c);

		const r = c.editPlayer({ playerId: id, raw: { throwPower: 400, speed: -20 } });

		expect(r.ok, r.error?.message).toBe(true);
		expect(c.state().players[id]!.raw.throwPower).toBe(RATING_MAX);
		expect(c.state().players[id]!.raw.speed).toBe(RATING_MIN);
	});

	it("leaves unnamed raw keys alone", () => {
		const c = newGm("edit-partial-raw");
		const id = someone(c);
		const before = structuredClone(c.state().players[id]!.raw);

		c.editPlayer({ playerId: id, raw: { vision: 91 } });

		const after = c.state().players[id]!.raw;
		expect(after.vision).toBe(91);
		expect({ ...after, vision: before.vision }).toEqual(before);
	});

	it("rejects a raw key that is not an attribute", () => {
		const c = newGm("edit-bad-raw-key");
		const r = c.editPlayer({ playerId: someone(c), raw: { dunking: 80 } });

		expect(r.ok).toBe(false);
		expect(r.error?.message).toContain("dunking");
	});

	it("rejects a raw value that is not a number", () => {
		const c = newGm("edit-bad-raw-value");
		const r = c.editPlayer({ playerId: someone(c), raw: { vision: "high" } });

		expect(r.ok).toBe(false);
		expect(r.error?.message).toContain("vision");
	});

	it("clamps age and height to their bands", () => {
		const c = newGm("edit-clamp-anthro");
		const id = someone(c);

		c.editPlayer({ playerId: id, age: 99, heightCm: 300 });
		expect(c.state().players[id]!.age).toBe(EDIT_AGE_MAX);
		expect(c.state().players[id]!.anthro.heightCm).toBe(HEIGHT_MAX_CM);

		c.editPlayer({ playerId: id, age: 4, heightCm: 12 });
		expect(c.state().players[id]!.age).toBe(EDIT_AGE_MIN);
		expect(c.state().players[id]!.anthro.heightCm).toBe(HEIGHT_MIN_CM);
	});

	it("rounds age to a whole season", () => {
		const c = newGm("edit-age-round");
		const id = someone(c);

		c.editPlayer({ playerId: id, age: 27.6 });

		expect(c.state().players[id]!.age).toBe(28);
	});

	it("sets a known archetype and rejects an unknown one", () => {
		const c = newGm("edit-archetype");
		const id = someone(c);

		expect(c.editPlayer({ playerId: id, archetype: "sniper" }).ok).toBe(true);
		expect(c.state().players[id]!.archetype).toBe("sniper");

		const r = c.editPlayer({ playerId: id, archetype: "goalie" });
		expect(r.ok).toBe(false);
		expect(r.error?.message).toContain("goalie");
	});

	it("names an unknown player id as unknownPlayer", () => {
		const c = newGm("edit-unknown");
		const r = c.editPlayer({ playerId: "p-nobody", name: "Ghost" });

		expect(r.ok).toBe(false);
		expect(r.error?.code).toBe("unknownPlayer");
	});

	it("rejects an input that is not an object with a playerId", () => {
		const c = newGm("edit-shape");

		expect(c.editPlayer(null).ok).toBe(false);
		expect(c.editPlayer({ name: "No id" }).ok).toBe(false);
		expect(c.editPlayer({ playerId: someone(c) }).ok).toBe(false);
	});

	it("edits the contract of a signed player", () => {
		const c = newGm("edit-contract");
		const id = someone(c);
		const season = c.state().season;

		const r = c.editPlayer({ playerId: id, contract: { amount: 12.5, endSeason: season + 3 } });

		expect(r.ok, r.error?.message).toBe(true);
		const contract = c.state().careers[id]!.contract;
		expect(contract?.amount).toBe(12.5);
		expect(contract?.endSeason).toBe(season + 3);
	});

	it("refuses a contract that ends before the current season", () => {
		const c = newGm("edit-contract-past");
		const id = someone(c);

		const r = c.editPlayer({ playerId: id, contract: { amount: 4, endSeason: c.state().season - 1 } });

		expect(r.ok).toBe(false);
		expect(r.error?.code).toBe("contractInvalid");
	});

	it("refuses a contract edit for a player nobody has signed", () => {
		const c = newGm("edit-contract-unsigned");
		const roster = c.observe({ sections: ["you"] }).you!.roster;
		const released = roster[roster.length - 1]!.id;
		expect(c.act({ type: "waive", playerId: released }).ok).toBe(true);
		expect(c.state().careers[released]!.contract).toBeUndefined();

		const r = c.editPlayer({ playerId: released, contract: { amount: 9, endSeason: c.state().season + 1 } });

		expect(r.ok).toBe(false);
		expect(r.error?.code).toBe("notOnRoster");
	});

	it("charges an edited contract against the club's cap immediately", () => {
		const c = newGm("edit-contract-cap");
		const id = someone(c);
		const before = c.observe({ sections: ["you"] }).you!.payroll;

		c.editPlayer({ playerId: id, contract: { amount: c.state().careers[id]!.contract!.amount + 5 } });

		const after = c.observe({ sections: ["you"] }).you!.payroll;
		expect(after.payroll).toBeCloseTo(before.payroll + 5, 5);
		expect(after.space).toBeCloseTo(before.space - 5, 5);
	});

	it("moves the player's derived valuation when its raw ratings move", () => {
		const c = newGm("edit-derived");
		const id = someone(c);
		const before = c.inspectPlayer(id)!.value;

		c.editPlayer({ playerId: id, raw: Object.fromEntries(Object.keys(c.state().players[id]!.raw).map((k) => [k, RATING_MAX])) });

		expect(c.inspectPlayer(id)!.value).toBeGreaterThan(before);
	});

	it("never advances the master stream", () => {
		const c = newGm("edit-rng");
		const before = structuredClone(c.state().rngState);

		c.editPlayer({ playerId: someone(c), name: "Still Deterministic", raw: { vision: 77 } });

		expect(c.state().rngState).toEqual(before);
	});

	it("survives a save and load round-trip", () => {
		const c = newGm("edit-roundtrip");
		const id = someone(c);
		c.editPlayer({ playerId: id, name: "Ada Corvel", raw: { vision: 88 } });

		const reloaded = GameController.load(c.save(), quickEngine).controller;

		expect(reloaded.state().players[id]!.name).toBe("Ada Corvel");
		expect(reloaded.state().players[id]!.raw.vision).toBe(88);
	});

	it("stays out of the manager's action union", () => {
		const c = newGm("edit-not-an-action");

		const r = c.act({ type: "editPlayer", playerId: someone(c), name: "Backdoor" } as unknown as GameAction);

		expect(r.ok).toBe(false);
		expect(c.observe({ sections: ["legal"] }).legalActions?.some((a) => String(a.type) === "editPlayer")).toBe(false);
	});
});
