import { describe, expect, it } from "vitest";
import { resolveComposites } from "../../src/attributes/composites";
import { AGE_CURVE, ATHLETIC_KEYS, ATTRIBUTE_KEYS } from "../../src/attributes/keys";
import { FULL_MATCH_SEC, GROWTH_BY_CURVE } from "../../src/league/constants";
import { injuryProbability } from "../../src/league/injuries";
import { developPlayer, growthFor, retirementHazard } from "../../src/league/development";
import { projectedRaw } from "../../src/league/value";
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

describe("ageing reaches the things it should", () => {
	it("makes an older player more likely to get hurt", () => {
		// `durability` had no age curve at all, so `robustness` -- which is
		// `durability` straight through -- was flat, and age had no effect
		// whatever on injury risk. A 36-year-old is now measurably more fragile
		// than a 28-year-old, and so is a teenager.
		const rng = new Rng("inj");
		const robustnessAt = (age: number): number => {
			const xs = Array.from({ length: 400 }, (_, i) => {
				const p = generatePlayer(rng.fork(`a${age}:${i}`), { id: "p", ageRange: [age, age] });
				return resolveComposites(p.raw, p.anthro).robustness;
			});
			return xs.reduce((a, b) => a + b, 0) / xs.length;
		};
		const young = robustnessAt(19);
		const prime = robustnessAt(28);
		const old = robustnessAt(36);
		expect(prime).toBeGreaterThan(young + 1);
		expect(prime).toBeGreaterThan(old + 4);
		const p = (rob: number): number => injuryProbability(FULL_MATCH_SEC, rob);
		expect(p(old)).toBeGreaterThan(p(prime) * 1.1);
		expect(p(young)).toBeGreaterThan(p(prime));
	});

	it("develops craft faster than raw athleticism, and temperament not at all", () => {
		// One growth scalar was applied identically to all twenty-seven attributes.
		expect(growthFor("vision", 1, 20)).toBeGreaterThan(growthFor("speed", 1, 20));
		expect(growthFor("catching", 1, 20)).toBeGreaterThan(growthFor("speed", 1, 20));
		expect(growthFor("aggression", 1, 20)).toBe(0);
		expect(growthFor("vision", 1, 30)).toBe(0);
		// The split redistributes growth, it does not add or remove any: the mean
		// over the attributes stays near 1, so GROWTH_GAIN still means what it says.
		const mean = ATTRIBUTE_KEYS.reduce((acc, k) => acc + GROWTH_BY_CURVE[AGE_CURVE[k]], 0) / ATTRIBUTE_KEYS.length;
		expect(mean).toBeGreaterThan(0.9);
		expect(mean).toBeLessThan(1.1);
	});

	it("keeps a developing player under the same soft ceiling generation applies", () => {
		// Growth clamped only at 100, so a high-growth player walked past a cap the
		// population he is measured against cannot cross.
		const player = generatePlayer(new Rng("cap"), { id: "p", ageRange: [19, 19] });
		for (const k of ATTRIBUTE_KEYS) player.raw[k] = 84;
		const career = { playerId: "p", status: "active" as const, growth: 2, majorsThisSeason: 0, seasons: [], awards: [] };
		const rng = new Rng("dev");
		for (let season = 2; season < 12; season++) developPlayer(rng.fork(`s${season}`), player, career, season);
		const peak = Math.max(...ATTRIBUTE_KEYS.map((k) => player.raw[k]));
		expect(peak).toBeGreaterThan(85);
		expect(peak, `soft cap breached: ${peak}`).toBeLessThan(93);
	});
});

describe("the projection a club values a player by", () => {
	it("is developPlayer with the noise turned off, term for term", () => {
		// Every club's forecast is built on this. A term development applies and
		// the projection does not is a systematic valuation error, the same
		// direction for every club, compounding with the horizon -- so it is worth
		// checking rather than assuming.
		const player = generatePlayer(new Rng("proj"), { id: "p", ageRange: [21, 21] });
		const career = { playerId: "p", status: "active" as const, growth: 1.4, majorsThisSeason: 0, seasons: [], awards: [] };
		const projected = projectedRaw(player, career.growth, 4);

		const walked = structuredClone(player);
		const noiseless = { gauss: () => 0 } as unknown as Rng;
		for (let season = 2; season <= 5; season++) developPlayer(noiseless, walked, { ...career }, season);

		for (const k of ATTRIBUTE_KEYS) {
			// developPlayer rounds to a tenth each season and the projection does not.
			expect(walked.raw[k], `${k}: developed ${walked.raw[k]} vs projected ${projected[k]}`).toBeCloseTo(projected[k], 0);
		}
		expect(walked.age).toBe(player.age + 4);
	});
});
