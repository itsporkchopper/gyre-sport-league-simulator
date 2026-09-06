import { describe, expect, it } from "vitest";
import { advanceSeasons } from "../../src/league/engine";
import { serializeLeague } from "../../src/league/serialize";
import { engine, smallLeague } from "./helpers";

describe("league determinism", () => {
	it("same seed, same world after two seasons; different seeds differ", () => {
		const a = smallLeague("det");
		const b = smallLeague("det");
		const c = smallLeague("other");
		advanceSeasons(a, engine, 2);
		advanceSeasons(b, engine, 2);
		advanceSeasons(c, engine, 2);
		expect(serializeLeague(a)).toBe(serializeLeague(b));
		expect(serializeLeague(c)).not.toBe(serializeLeague(a));
	});
});
