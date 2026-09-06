import { describe, expect, it } from "vitest";
import { AGE_CURVE, ATTRIBUTE_KEYS, ATHLETIC_KEYS, CRAFT_KEYS } from "../attributes/keys";
import { AGE_MAX, AGE_MIN, AGE_SHAPES, ageDelta } from "./age";

describe("age curves", () => {
	it("covers every rated attribute, with nothing flat by accident", () => {
		// The defect this replaces: membership of two lists, returning 0 for
		// anything in neither, left thirteen of the twenty-seven attributes with no
		// curve at all. Only temperament may be flat, and only by saying so.
		for (const k of ATTRIBUTE_KEYS) expect(AGE_CURVE[k], `${k} names no curve`).toBeDefined();
		const flat = ATTRIBUTE_KEYS.filter((k) => AGE_CURVE[k] === "flat");
		expect(flat).toEqual(["aggression", "workRate"]);
	});

	it("moves every non-temperament attribute across the playing ages", () => {
		for (const k of ATTRIBUTE_KEYS) {
			const young = ageDelta(k, AGE_MIN);
			const old = ageDelta(k, AGE_MAX);
			if (AGE_CURVE[k] === "flat") {
				expect(young, `${k} at ${AGE_MIN}`).toBe(0);
				expect(old, `${k} at ${AGE_MAX}`).toBe(0);
			} else {
				expect(young, `${k} is flat at ${AGE_MIN}`).toBeLessThan(0);
				expect(old, `${k} is flat at ${AGE_MAX}`).toBeLessThan(0);
			}
		}
	});

	it("peaks earliest for athletic, latest for craft, and decays in the opposite order", () => {
		expect(AGE_SHAPES.athletic.riseTo).toBeLessThan(AGE_SHAPES.hybrid.riseTo);
		expect(AGE_SHAPES.hybrid.riseTo).toBeLessThan(AGE_SHAPES.craft.riseTo);
		expect(AGE_SHAPES.athletic.fall).toBeGreaterThan(AGE_SHAPES.hybrid.fall);
		expect(AGE_SHAPES.hybrid.fall).toBeGreaterThan(AGE_SHAPES.craft.fall);
		// A 34-year-old has lost far more speed than composure.
		expect(ageDelta("speed", 34)).toBeLessThan(ageDelta("composure", 34));
	});

	it("keeps the original athletic and craft numbers so only the uncurved keys moved", () => {
		expect(ageDelta("speed", 18)).toBeCloseTo(-0.8 * 4, 9);
		expect(ageDelta("speed", 34)).toBeCloseTo(-1.2 * 6, 9);
		expect(ageDelta("vision", 18)).toBeCloseTo(-1.0 * 8, 9);
		expect(ageDelta("vision", 36)).toBeCloseTo(-0.7 * 4, 9);
		expect(ageDelta("speed", 25)).toBe(0);
		expect(ageDelta("vision", 30)).toBe(0);
	});

	it("derives the athletic and craft key lists from the curve, not from a second hand-kept list", () => {
		expect(ATHLETIC_KEYS.every((k) => AGE_CURVE[k] === "athletic")).toBe(true);
		expect(CRAFT_KEYS.every((k) => AGE_CURVE[k] === "craft")).toBe(true);
		expect(ATHLETIC_KEYS).toContain("throwPower");
		expect(CRAFT_KEYS).toContain("positioning");
	});

	it("makes durability fall with age, so an older squad is an injured one", () => {
		expect(ageDelta("durability", 24)).toBe(0);
		expect(ageDelta("durability", 35)).toBeLessThan(-4);
	});
});
