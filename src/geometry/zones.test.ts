import { describe, expect, it } from "vitest";
import { isInsideCinder, zoneOf } from "./zones";

describe("zones (TDD 3.1, lines measured inward)", () => {
	it("classifies radii with the on-the-line convention", () => {
		expect(zoneOf(0.5)).toBe("collar");
		expect(zoneOf(1.5)).toBe("collar");
		expect(zoneOf(1.51)).toBe("ring");
		expect(zoneOf(3.0)).toBe("ring");
		expect(zoneOf(3.01)).toBe("cinder");
		expect(zoneOf(8.0)).toBe("cinder");
		expect(zoneOf(8.01)).toBe("field");
		expect(zoneOf(15.0)).toBe("field");
		expect(zoneOf(15.01)).toBe("verge");
		expect(isInsideCinder(8.0)).toBe(true);
		expect(isInsideCinder(8.01)).toBe(false);
	});
});
