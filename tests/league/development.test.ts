import { describe, expect, it } from "vitest";
import { ATHLETIC_KEYS } from "../../src/attributes/keys";
import { developPlayer, retirementHazard } from "../../src/league/development";
import { generatePlayer } from "../../src/player/generate";
import { Rng } from "../../src/rng/Rng";
import type { PlayerCareer } from "../../src/league/types";

const career = (growth: number): PlayerCareer => ({ playerId: "p", status: "active", growth, majorsThisSeason: 0, seasons: [], awards: [] });
const mean = (xs: number[]): number => xs.reduce((a, b) => a + b, 0) / xs.length;

describe("development", () => {
	it("the young gain, the old lose athleticism, growth diverges, and ratings stay clamped", () => {
		const youngGain: number[] = [];
		const oldLoss: number[] = [];
		const high: number[] = [];
		const low: number[] = [];
		for (let i = 0; i < 40; i++) {
			const y = generatePlayer(new Rng(`y${i}`), { id: `y${i}`, ageRange: [19, 19] });
			const before = mean(Object.values(y.raw));
			developPlayer(new Rng(`dy${i}`), y, career(0), 2);
			youngGain.push(mean(Object.values(y.raw)) - before);
			expect(y.age).toBe(20);
			const o = generatePlayer(new Rng(`o${i}`), { id: `o${i}`, ageRange: [33, 33] });
			const ath = mean(ATHLETIC_KEYS.map((k) => o.raw[k]));
			developPlayer(new Rng(`do${i}`), o, career(0), 2);
			oldLoss.push(mean(ATHLETIC_KEYS.map((k) => o.raw[k])) - ath);
			const h = generatePlayer(new Rng(`g${i}`), { id: `g${i}`, ageRange: [20, 20] });
			const l = generatePlayer(new Rng(`g${i}`), { id: `g${i}`, ageRange: [20, 20] });
			developPlayer(new Rng(`dg${i}`), h, career(2), 2);
			developPlayer(new Rng(`dg${i}`), l, career(-2), 2);
			high.push(mean(Object.values(h.raw)));
			low.push(mean(Object.values(l.raw)));
			for (const v of Object.values(h.raw)) expect(v).toBeGreaterThanOrEqual(10);
		}
		expect(mean(youngGain)).toBeGreaterThan(0.3);
		expect(mean(oldLoss)).toBeLessThan(-0.5);
		expect(mean(high) - mean(low)).toBeGreaterThan(1.5);
	});

	it("retirement hazard is zero before thirty, monotone in age, and certain at 38", () => {
		expect(retirementHazard(27, 60, false)).toBe(0);
		let prev = -1;
		for (let age = 30; age <= 38; age++) {
			const h = retirementHazard(age, 60, false);
			expect(h).toBeGreaterThanOrEqual(prev);
			prev = h;
		}
		expect(retirementHazard(38, 60, false)).toBe(1);
		expect(retirementHazard(31, 60, true)).toBeGreaterThan(retirementHazard(31, 60, false));
		expect(retirementHazard(31, 35, false)).toBeGreaterThan(retirementHazard(31, 60, false));
	});
});
