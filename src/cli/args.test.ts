import { describe, expect, it } from "vitest";
import { orUsage, parseFlags, UsageError } from "./args";

describe("parseFlags", () => {
	const spec = { strings: ["seed"], numbers: ["shards"], booleans: ["force"], multiple: ["fields"] };

	it("accepts --k v and --k=v, repeated flags, and positionals", () => {
		const a = parseFlags(["run", "--seed", "x", "--shards=8", "--force", "--fields", "a=1", "--fields", "b=2", "tail"], spec);
		expect(a.positionals).toEqual(["run", "tail"]);
		expect(a.str("seed")).toBe("x");
		expect(a.num("shards")).toBe(8);
		expect(a.bool("force")).toBe(true);
		expect(a.list("fields")).toEqual(["a=1", "b=2"]);
		expect(a.str("missing", "d")).toBe("d");
		expect(a.num("missing", 3)).toBe(3);
	});

	it("rejects unknown flags and non-finite numbers", () => {
		expect(() => parseFlags(["--nope"], spec)).toThrow(UsageError);
		expect(() => parseFlags(["--shards", "many"], spec).num("shards")).toThrow(UsageError);
	});
});

describe("orUsage", () => {
	it("passes the read through and rethrows anything that is not a usage error", () => {
		expect(orUsage("x", () => parseFlags(["--seed", "s"], { strings: ["seed"] }).str("seed"))).toBe("s");
		expect(() => orUsage("x", () => { throw new RangeError("not a usage problem"); })).toThrow(RangeError);
	});
});
