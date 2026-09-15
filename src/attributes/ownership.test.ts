/**
 * The ownership rule: a derived key named after a raw attribute must be led
 * by that attribute.
 *
 * A raw attribute reaches a derived key as (its weight in the composite) x
 * (that composite's weight in derive.ts). Nothing enforced that product, so
 * the seam quietly laundered attributes into each other's keys: raw
 * `aggression` outweighed raw `stripping` inside derived `stripping`, raw
 * `vision` outweighed raw `wallPass` inside `wallPass`, `endurance` and
 * `agility` both outweighed `orbitEndurance` inside `orbitStamina`. The
 * engine still respected the rating - it just credited the wrong one, which
 * is why `probe:attributes` reported those attributes OFF-CHANNEL. This test
 * measures the products numerically and fails if any of them inverts again.
 */

import { describe, expect, it } from "vitest";
import { resolveComposites } from "./composites";
import { deriveAttributes, type GyreAttributeKey } from "./derive";
import { ATTRIBUTE_KEYS, makeRawRatings, type RawKey } from "./keys";

const ANTHRO = { heightCm: 178 };
const STEP = 10;

/** d(derived)/d(raw), read off the seam rather than recomputed from the tables. */
const weightMatrix = (): Map<RawKey, Map<GyreAttributeKey, number>> => {
	const base = deriveAttributes(resolveComposites(makeRawRatings(50), ANTHRO));
	const keys = Object.keys(base) as GyreAttributeKey[];
	const out = new Map<RawKey, Map<GyreAttributeKey, number>>();
	for (const raw of ATTRIBUTE_KEYS) {
		const shifted = makeRawRatings(50);
		shifted[raw] = 50 + STEP;
		const up = deriveAttributes(resolveComposites(shifted, ANTHRO));
		out.set(raw, new Map(keys.map((k) => [k, (up[k] - base[k]) / STEP])));
	}
	return out;
};

/** Derived key -> the raw attribute whose name it carries. */
const EPONYMOUS: ReadonlyArray<readonly [GyreAttributeKey, RawKey]> = [
	["shotAccuracy", "throwAccuracy"],
	["shotRange", "throwPower"],
	["wallPass", "wallPass"],
	["catching", "catching"],
	["speed", "speed"],
	["acceleration", "acceleration"],
	["lateral", "agility"],
	["stamina", "endurance"],
	["orbitStamina", "orbitEndurance"],
	["blockTiming", "blocking"],
	["shadowing", "shadowing"],
	["stripping", "stripping"],
	["interception", "anticipation"],
	["windowTiming", "windowReading"],
	["vision", "vision"],
	["decision", "decision"],
	["composure", "composure"],
	["aggression", "aggression"],
	["workRate", "workRate"],
	["consistency", "consistency"],
	["strength", "strength"],
];

/*
 * Proven impossible for any choice of WEIGHTS over the blends as they stand.
 * (Adding a brand-new composite term to one of these derived keys - giving
 * `composure` a `timing` term, say - would break the tie, at the cost of
 * making the key mean something else. That is a design change, not a
 * re-weighting, so it is deliberately not taken here.)
 * catching/ballSecurity/groundBall reach the engine only through `handling`,
 * so each one's weight into derived `catching`, `security` and `groundBall`
 * is the same number scaled by that key's handling share - the ranking
 * between the three raws is therefore identical in all three keys and
 * whichever leads `handling` leads every one of them. composure/discipline
 * are the same pair inside `poise`. Listed here so the exception stays
 * deliberate and countable.
 */
const STRUCTURALLY_SHARED: ReadonlyArray<readonly [GyreAttributeKey, RawKey, RawKey]> = [
	["security", "ballSecurity", "catching"],
	["groundBall", "groundBall", "catching"],
	["discipline", "discipline", "composure"],
];

describe("seam ownership", () => {
	const W = weightMatrix();
	const contributors = (key: GyreAttributeKey): Array<readonly [RawKey, number]> =>
		ATTRIBUTE_KEYS.map((r) => [r, W.get(r)!.get(key) ?? 0] as const).sort((a, b) => b[1] - a[1]);

	for (const [key, owner] of EPONYMOUS) {
		it(`${key} is led by ${owner}`, () => {
			const ranked = contributors(key);
			const top = ranked[0]!;
			expect(top[0], `${key} is led by ${top[0]} (${top[1].toFixed(3)}) not ${owner}`).toBe(owner);
			expect(top[1]).toBeGreaterThan(ranked[1]![1]);
		});
	}

	for (const [key, named, leader] of STRUCTURALLY_SHARED) {
		it(`${key} is led by ${leader}, which the frozen key set makes unavoidable`, () => {
			const ranked = contributors(key);
			expect(ranked[0]![0]).toBe(leader);
			expect(W.get(named)!.get(key)!, `${named} needs real signal in ${key} even without leading it`).toBeGreaterThan(0.1);
		});
	}

	it("gives every rated attribute a path to the engine", () => {
		for (const raw of ATTRIBUTE_KEYS) {
			const total = [...W.get(raw)!.values()].reduce((s, v) => s + Math.abs(v), 0);
			expect(total, `${raw} reaches no derived key`).toBeGreaterThan(0);
		}
	});
});
