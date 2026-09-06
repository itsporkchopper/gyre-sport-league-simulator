import { describe, expect, it } from "vitest";
import { ATTRIBUTE_KEYS } from "../attributes/keys";
import { Rng } from "../rng/Rng";
import { MOLDS } from "./archetypes";
import { generatePlayer } from "./generate";

const overall = (raw: Record<string, number>): number => ATTRIBUTE_KEYS.reduce((s, k) => s + raw[k]!, 0) / ATTRIBUTE_KEYS.length;

describe("generation molds", () => {
	it("every mold sums to zero across the attributes, so an archetype is a shape and not a level", () => {
		for (const m of MOLDS) {
			const sum = ATTRIBUTE_KEYS.reduce((s, k) => s + (m.emphasis[k] ?? 0), 0);
			expect(Math.abs(sum), `${m.id} sums to ${sum.toFixed(4)}`).toBeLessThan(1e-9);
		}
	});

	it("every attribute sums to zero across the molds, weighted by draw rate, so the population still centres at 50", () => {
		// Row-centring alone is not enough: throwPower is WEAK or MINUS in five
		// tables and PLUS in one, and balancing only the molds drove its population
		// mean 6.5 points under 50.
		const W = MOLDS.reduce((s, m) => s + m.weight, 0);
		for (const k of ATTRIBUTE_KEYS) {
			const sum = MOLDS.reduce((s, m) => s + m.weight * (m.emphasis[k] ?? 0), 0) / W;
			expect(Math.abs(sum), `${k} sums to ${sum.toFixed(4)} across molds`).toBeLessThan(1e-9);
		}
	});

	it("preserves the ordering each table expresses, within a mold and within an attribute", () => {
		// Double-centring subtracts constants per mold and per attribute, so it can
		// reorder nothing. The orbiter still leans on agility over speed; the tower
		// is still the strongest of the eight.
		const orbiter = MOLDS.find((m) => m.id === "orbiter")!;
		expect(orbiter.emphasis.agility!).toBeGreaterThan(orbiter.emphasis.speed!);
		expect(orbiter.emphasis.orbitEndurance!).toBeGreaterThan(orbiter.emphasis.throwPower!);
		const byStrength = [...MOLDS].sort((a, b) => (b.emphasis.strength ?? 0) - (a.emphasis.strength ?? 0));
		expect(byStrength[0]!.id).toBe("tower");
	});

	it("no archetype is worth more raw talent than another at the same quality", () => {
		const rng = new Rng("arch");
		const means = MOLDS.map((m) => {
			const xs = Array.from({ length: 800 }, (_, i) => overall(generatePlayer(rng.fork(`${m.id}:${i}`), { id: "a", archetype: m.id, quality: 1 }).raw));
			return xs.reduce((s, x) => s + x, 0) / xs.length;
		});
		// Residual spread is the soft cap's doing, not the mold's: a table with big
		// positives loses a little more to the compression above SKILL_CAP.
		expect(Math.max(...means) - Math.min(...means)).toBeLessThan(0.5);
	});
});
