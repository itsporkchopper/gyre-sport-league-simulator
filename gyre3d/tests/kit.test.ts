import { describe, expect, it } from "vitest";
import { CLUB_NAMES } from "../../src/league/names";
import { clubColor, clubIndex, kitFor } from "../src/kit";

/** The same Rec. 709 luma the kit builder works in, so the bands are checked as they are set. */
const tone = (hex: string) => {
	const value = Number.parseInt(hex.slice(1), 16);
	return (0.2126 * (value >> 16 & 255) + 0.7152 * (value >> 8 & 255) + 0.0722 * (value & 255)) / 255;
};
const jerseyTone = (index: number, side: "home" | "away") =>
	tone(`#${kitFor({ id: `t${String(index + 1).padStart(2, "0")}` }, side).jersey.toString(16).padStart(6, "0")}`);

describe("club kits", () => {
	it("dresses every club darker at home than away, by a margin no pairing can close", () => {
		for (let i = 0; i < CLUB_NAMES.length; i++) {
			expect(jerseyTone(i, "home")).toBeLessThanOrEqual(0.35);
			expect(jerseyTone(i, "away")).toBeGreaterThanOrEqual(0.65);
		}
	});
	it("prints a number that contrasts with the shirt it is printed on", () => {
		for (let i = 0; i < CLUB_NAMES.length; i++) for (const side of ["home", "away"] as const) {
			const kit = kitFor({ id: `t${String(i + 1).padStart(2, "0")}` }, side);
			const shirt = tone(`#${kit.jersey.toString(16).padStart(6, "0")}`);
			expect(Math.abs(tone(kit.ink) - shirt)).toBeGreaterThan(0.3);
		}
	});
	it("gives each club its own color, and the same one to every name it is known by", () => {
		const colors = new Set(CLUB_NAMES.map((club) => clubColor(club)));
		expect(colors.size).toBe(CLUB_NAMES.length);
		// The league's id, the club's name and its abbrev are three handles on one club.
		expect(clubIndex({ id: "t07" })).toBe(clubIndex(CLUB_NAMES[6]!));
		expect(clubIndex({ name: CLUB_NAMES[6]!.name })).toBe(6);
		expect(clubIndex({ abbrev: CLUB_NAMES[6]!.abbrev })).toBe(6);
		// The standalone broadcast shortens Northgate Keep as NOR; the name still decides.
		expect(clubIndex({ id: "northgate", name: "Northgate Keep", abbrev: "NOR" })).toBe(1);
	});
	it("colors a club it has never heard of, stably", () => {
		const first = kitFor({ id: "expansion-club" }, "home");
		expect(kitFor({ id: "expansion-club" }, "home")).toEqual(first);
		expect(first.seed).toBeGreaterThanOrEqual(0);
	});
	it("wraps a league larger than the color table instead of leaving a club undressed", () => {
		const kit = kitFor({ id: "t40" }, "away");
		expect(kit.seed).toBe(7);
		expect(kit.swatch).toBe(clubColor({ id: "t08" }));
	});
});
