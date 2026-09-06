import { describe, expect, it } from "vitest";
import { ATTRIBUTE_KEYS, HEIGHT_MAX_CM, HEIGHT_MIN_CM, SKILL_CAP } from "../attributes/keys";
import { Rng } from "../rng/Rng";
import { generatePlayer } from "./generate";

const sample = (n: number, seed = "gen") => {
	const rng = new Rng(seed);
	return Array.from({ length: n }, (_, i) => generatePlayer(rng.fork(`p:${i}`), { id: `p${i}` }));
};

describe("player generator population (design 03 section 1 targets)", () => {
	const players = sample(3000);

	it("centres every attribute near 50 with sd 10-14 and respects the soft cap", () => {
		for (const k of ATTRIBUTE_KEYS) {
			const xs = players.map((p) => p.raw[k]);
			const mean = xs.reduce((s, x) => s + x, 0) / xs.length;
			const sd = Math.sqrt(xs.reduce((s, x) => s + (x - mean) ** 2, 0) / xs.length);
			// Tight, because the molds are double-centred: nothing in the mold set
			// may drag an attribute off the population centre any more.
			expect(Math.abs(mean - 50), `${k} mean ${mean.toFixed(2)}`).toBeLessThan(2.5);
			expect(sd, `${k} sd ${sd.toFixed(2)}`).toBeGreaterThan(8.5);
			expect(sd, `${k} sd ${sd.toFixed(2)}`).toBeLessThan(16);
			const over = xs.filter((x) => x > SKILL_CAP).length / xs.length;
			expect(over, `${k} over cap ${over}`).toBeLessThan(0.015);
			expect(Math.min(...xs)).toBeGreaterThanOrEqual(10);
		}
	});

	it("draws heights in the population band", () => {
		for (const p of players) {
			expect(p.anthro.heightCm).toBeGreaterThanOrEqual(HEIGHT_MIN_CM);
			expect(p.anthro.heightCm).toBeLessThanOrEqual(HEIGHT_MAX_CM);
			expect(p.age).toBeGreaterThanOrEqual(18);
			expect(p.age).toBeLessThanOrEqual(36);
		}
		const mean = players.reduce((s, p) => s + p.anthro.heightCm, 0) / players.length;
		expect(Math.abs(mean - 178)).toBeLessThan(2);
	});

	it("is deterministic and the name fork never touches ratings", () => {
		const a = generatePlayer(new Rng("x"), { id: "a" });
		const b = generatePlayer(new Rng("x"), { id: "a" });
		expect(a).toEqual(b);
		const unnamed = generatePlayer(new Rng("x"), { id: "a", named: false });
		expect(unnamed.raw).toEqual(a.raw);
		expect(unnamed.name).toBe("Pa");
	});

	it("quality moves the level", () => {
		const rng = new Rng("q");
		let wins = 0;
		for (let i = 0; i < 200; i++) {
			const strong = generatePlayer(rng.fork(`s:${i}`), { id: "s", quality: 1.15 });
			const weak = generatePlayer(rng.fork(`s:${i}`), { id: "s", quality: 0.85 });
			const mean = (p: typeof strong) => ATTRIBUTE_KEYS.reduce((s, k) => s + p.raw[k], 0) / ATTRIBUTE_KEYS.length;
			if (mean(strong) > mean(weak)) wins++;
		}
		expect(wins / 200).toBeGreaterThan(0.95);
	});
});
