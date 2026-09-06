import { describe, expect, it } from "vitest";
import { Rng } from "../rng/Rng";
import { labels } from "../rng/labels";
import { ARCHETYPES, NEUTRAL_COACH, generateCoach } from "./coach";

describe("coach archetypes", () => {
	const coaches = Array.from({ length: 400 }, (_, i) => generateCoach(new Rng("arch").fork(labels.genCoach(`c${i}`)), `c${i}`));

	it("every coach carries an archetype and the population stays mean-zero on each lean", () => {
		for (const c of coaches) expect(ARCHETYPES).toContain(c.archetype);
		for (const lean of ["tempo", "risk", "twoPoint", "press", "axis", "rotation", "discipline"] as const) {
			const mean = coaches.reduce((s, c) => s + c[lean], 0) / coaches.length;
			expect(Math.abs(mean - 0.5), lean).toBeLessThan(0.03);
		}
		expect(new Set(coaches.map((c) => c.archetype)).size).toBe(ARCHETYPES.length);
	});

	it("archetypes are legible: a press coach presses and a fortress owns the axis", () => {
		const by = (a: string) => coaches.filter((c) => c.archetype === a);
		const mean = (xs: number[]): number => xs.reduce((s, x) => s + x, 0) / xs.length;
		expect(mean(by("press").map((c) => c.press))).toBeGreaterThan(0.7);
		expect(mean(by("fortress").map((c) => c.axis))).toBeGreaterThan(0.7);
		expect(mean(by("reader").map((c) => c.adaptability))).toBeGreaterThan(mean(by("balanced").map((c) => c.adaptability)));
	});

	it("the neutral coach has no archetype", () => {
		expect(NEUTRAL_COACH.archetype).toBeUndefined();
	});
});
