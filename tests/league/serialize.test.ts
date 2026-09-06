import { describe, expect, it } from "vitest";
import { advanceSeason, advanceToPhase } from "../../src/league/engine";
import { canonicalJson, deserializeLeague, serializeLeague } from "../../src/league/serialize";
import { engine, smallLeague } from "./helpers";

describe("league saves", () => {
	it("canonicalJson sorts keys and omits undefined", () => {
		expect(canonicalJson({ b: 1, a: [1, { d: undefined, c: 2 }], e: undefined })).toBe('{"a":[1,{"c":2}],"b":1}');
	});

	it("round-trips byte for byte at creation, mid-season, and after a season", () => {
		const s = smallLeague("save");
		for (let i = 0; i < 3; i++) {
			const text = serializeLeague(s);
			const back = deserializeLeague(text);
			expect(serializeLeague(back)).toBe(text);
			expect(back).toEqual(JSON.parse(JSON.stringify(s)));
			if (i === 0) advanceToPhase(s, engine, "regularSeason");
			if (i === 1) advanceSeason(s, engine);
		}
	});

	it("a restored save continues identically", () => {
		const a = smallLeague("resume");
		advanceToPhase(a, engine, "playoffs");
		const b = deserializeLeague(serializeLeague(a));
		advanceSeason(a, engine);
		advanceSeason(b, engine);
		expect(serializeLeague(b)).toBe(serializeLeague(a));
	});

	it("rejects foreign or newer saves with a distinct message", () => {
		expect(() => deserializeLeague("not json")).toThrow(/valid JSON/);
		expect(() => deserializeLeague(JSON.stringify({ version: 99, state: {} }))).toThrow(/newer build/);
		expect(() => deserializeLeague(JSON.stringify({ version: 1, state: { season: 1 } }))).toThrow(/missing/);
	});
});
