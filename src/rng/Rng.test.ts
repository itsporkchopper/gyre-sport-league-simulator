import { describe, expect, it } from "vitest";
import { Rng } from "./Rng";

const draws = (rng: Rng, n: number): number[] => Array.from({ length: n }, () => rng.next());

describe("triangular", () => {
	it("returns the point itself for a degenerate range", () => {
		const rng = new Rng("tri");
		for (let i = 0; i < 20; i++) expect(rng.triangular(24, 24, 24)).toBe(24);
	});

	it("stays inside the range and leans on the mode", () => {
		const rng = new Rng("tri2");
		const xs = Array.from({ length: 4000 }, () => rng.triangular(18, 36, 26));
		expect(Math.min(...xs)).toBeGreaterThanOrEqual(18);
		expect(Math.max(...xs)).toBeLessThanOrEqual(36);
		const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
		expect(mean).toBeCloseTo((18 + 36 + 26) / 3, 0);
	});
});

describe("Rng", () => {
	it("is deterministic for a seed", () => {
		expect(draws(new Rng("gyre"), 8)).toEqual(draws(new Rng("gyre"), 8));
	});

	it("diverges across seeds", () => {
		expect(draws(new Rng("a"), 8)).not.toEqual(draws(new Rng("b"), 8));
	});

	it("fork does not consume the parent stream", () => {
		const a = new Rng("parent");
		const b = new Rng("parent");
		for (let i = 0; i < 10; i++) a.fork(`child:${i}`);
		expect(draws(a, 8)).toEqual(draws(b, 8));
	});

	it("forks with different labels differ; the same label repeats", () => {
		const a = new Rng("parent");
		expect(draws(a.fork("x"), 4)).toEqual(draws(a.fork("x"), 4));
		expect(draws(a.fork("x"), 4)).not.toEqual(draws(a.fork("y"), 4));
	});

	it("state round-trips, including the gaussian spare", () => {
		const a = new Rng("state");
		a.gauss(0, 1); // leaves a cached spare
		const state = a.getState();
		const b = Rng.fromState(state);
		expect([a.gauss(0, 1), a.next(), a.gauss(0, 1)]).toEqual([b.gauss(0, 1), b.next(), b.gauss(0, 1)]);
	});

	it("gauss has roughly unit spread", () => {
		const rng = new Rng("gauss");
		const xs = Array.from({ length: 4000 }, () => rng.gauss(0, 1));
		const mean = xs.reduce((s, x) => s + x, 0) / xs.length;
		const sd = Math.sqrt(xs.reduce((s, x) => s + (x - mean) ** 2, 0) / xs.length);
		expect(Math.abs(mean)).toBeLessThan(0.06);
		expect(sd).toBeGreaterThan(0.93);
		expect(sd).toBeLessThan(1.07);
	});
});
