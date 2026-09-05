import { describe, expect, it } from "vitest";
import { GYRE_COMPOSITE_KEYS, resolveComposites } from "./composites";
import { GYRE_ATTRIBUTE_KEYS, deriveAttributes } from "./derive";
import { ATTRIBUTE_KEYS, HEIGHT_MEAN_CM, makeRawRatings } from "./keys";

const centre = { heightCm: HEIGHT_MEAN_CM };

describe("composite seam", () => {
	it("is the identity at the population centre", () => {
		const c = resolveComposites(makeRawRatings(50), centre);
		for (const k of GYRE_COMPOSITE_KEYS) expect(c[k]).toBeCloseTo(50, 9);
	});

	it("is monotone in every raw input", () => {
		const base = resolveComposites(makeRawRatings(50), centre);
		for (const raw of ATTRIBUTE_KEYS) {
			const up = resolveComposites(makeRawRatings((k) => (k === raw ? 70 : 50)), centre);
			let touched = false;
			for (const k of GYRE_COMPOSITE_KEYS) {
				expect(up[k]).toBeGreaterThanOrEqual(base[k] - 1e-9);
				if (up[k] > base[k] + 1e-9) touched = true;
			}
			expect(touched, `${raw} reaches no composite`).toBe(true);
		}
	});

	it("absent and empty modifiers are byte-identical", () => {
		const raw = makeRawRatings((k) => 40 + k.length);
		expect(resolveComposites(raw, centre, {})).toEqual(resolveComposites(raw, centre));
	});

	it("form and knocks scale without writing back", () => {
		const raw = makeRawRatings(60);
		const plain = resolveComposites(raw, centre);
		const formed = resolveComposites(raw, centre, { form: 1 });
		const knocked = resolveComposites(raw, centre, { knocks: { pace: 0.9 } });
		expect(formed.shooting).toBeCloseTo(plain.shooting * 1.04, 9);
		expect(knocked.pace).toBeCloseTo(plain.pace * 0.9, 9);
		expect(knocked.shooting).toBeCloseTo(plain.shooting, 9);
		expect(raw.throwAccuracy).toBe(60);
	});
});

describe("derived vocabulary", () => {
	it("is the identity at the centre and bounded", () => {
		const a = deriveAttributes(resolveComposites(makeRawRatings(50), centre));
		for (const k of GYRE_ATTRIBUTE_KEYS) expect(a[k]).toBeCloseTo(50, 9);
		const hi = deriveAttributes(resolveComposites(makeRawRatings(100), { heightCm: 205 }));
		const lo = deriveAttributes(resolveComposites(makeRawRatings(0), { heightCm: 155 }));
		for (const k of GYRE_ATTRIBUTE_KEYS) {
			expect(hi[k]).toBeLessThanOrEqual(100 + 1e-9);
			expect(lo[k]).toBeGreaterThanOrEqual(-1e-9);
		}
	});

	it("discipline falls with temperament", () => {
		const calm = deriveComposite({ aggression: 20 });
		const hot = deriveComposite({ aggression: 80 });
		expect(calm.discipline).toBeGreaterThan(hot.discipline);
	});
});

const deriveComposite = (over: Partial<Record<string, number>>) =>
	deriveAttributes(resolveComposites(makeRawRatings((k) => over[k] ?? 50), centre));
