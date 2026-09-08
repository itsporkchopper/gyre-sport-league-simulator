import { describe, expect, it } from "vitest";
import { Vector3 } from "three";
import { MAX_TISSUE } from "../src/soft/constants";
import { tissueAt } from "../src/soft/tissue";
import type { TissueDrive } from "../src/soft/tissue";

const rest: TissueDrive = { accel: new Vector3(), feet: [{ since: 1, impulse: 0, contact: false, stanceSec: .25 }, { since: 1, impulse: 0, contact: false, stanceSec: .25 }] };
const landing = (since: number, impulse = 3): TissueDrive => ({ accel: new Vector3(), feet: [{ since, impulse, contact: true, stanceSec: .25 }, rest.feet[1]!] });
const out = new Vector3();

describe("flesh with inertia, in closed form", () => {
	it("is exactly still on a body that is doing nothing", () => {
		expect(tissueAt("firm", 1, rest, out).length()).toBe(0);
		expect(tissueAt("soft", 1, rest, out).length()).toBe(0);
	});
	it("takes a footfall and lets it go by the end of the stance", () => {
		let peak = 0;
		for (let s = 0; s < .06; s += .002) peak = Math.max(peak, tissueAt("firm", 1, landing(s), out).length());
		expect(peak).toBeGreaterThan(.002);
		expect(tissueAt("firm", 1, landing(.25), out).length()).toBeLessThan(peak * .05);
		// It goes down first: flesh keeps falling when the bone has stopped.
		expect(tissueAt("firm", 1, landing(.005), out).y).toBeLessThan(0);
		// And a band that takes a third of it moves a third as far.
		expect(tissueAt("firm", .35, landing(.01), out).length()).toBeCloseTo(peakAt(.01) * .35, 6);
		function peakAt(s: number) { return tissueAt("firm", 1, landing(s), new Vector3()).length(); }
	});
	it("lags behind an acceleration, softer flesh further", () => {
		const drive: TissueDrive = { ...rest, accel: new Vector3(0, 0, -9.81) };
		const firm = tissueAt("firm", 1, drive, out).clone(), soft = tissueAt("soft", 1, drive, new Vector3());
		expect(firm.z).toBeGreaterThan(.002); expect(soft.z).toBeGreaterThan(firm.z);
	});
	it("never travels further than flesh does", () => {
		const violent: TissueDrive = { accel: new Vector3(26, 0, -26), feet: [{ since: .004, impulse: 12, contact: true, stanceSec: .2 }, { since: .004, impulse: 12, contact: true, stanceSec: .2 }] };
		expect(tissueAt("soft", 1, violent, out).length()).toBeLessThanOrEqual(MAX_TISSUE + 1e-12);
		const broken: TissueDrive = { accel: new Vector3(Number.NaN, 0, 0), feet: [{ since: Number.NaN, impulse: Number.POSITIVE_INFINITY, contact: true, stanceSec: 0 }] };
		expect(Number.isFinite(tissueAt("soft", 1, broken, out).length())).toBe(true);
	});
});
