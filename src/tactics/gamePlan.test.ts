import { describe, expect, it } from "vitest";
import { Rng } from "../rng/Rng";
import { generateTeam } from "../team/generate";
import type { Scout } from "./adjust";
import { buildCoachProfile } from "./coachProfile";
import { applyGamePlan, applyPlanOverride, buildGamePlan, type PlanInput } from "./gamePlan";

const own = generateTeam(new Rng("plan:own"), { id: "own" });
const opp = generateTeam(new Rng("plan:opp"), { id: "opp" });
const profile = buildCoachProfile({ slots: own.depthChart.starters.slots, bench: own.depthChart.bench, attrs: own.attrs });
const scout: Scout = { shelfThreat: 55, jabThreat: 52, wardenBlock: 50, spoutCollect: 50, pressPropensity: 50, discipline: 50, wardenStamina: 50, confidence: 0.4 };

const flatten = (attrs: Record<string, { shadowing: number; discipline: number; speed: number; orbitStamina: number }>): void => {
	for (const a of Object.values(attrs)) {
		a.shadowing = 55;
		a.discipline = 55;
		a.speed = 55;
		a.orbitStamina = 55;
	}
};

const input = (over: Partial<PlanInput> = {}): PlanInput => ({
	profile,
	scout,
	own: { slots: own.depthChart.starters.slots, attrs: own.attrs },
	opp: { slots: opp.depthChart.starters.slots, attrs: opp.attrs },
	...over,
});

describe("the game plan", () => {
	it("is pure", () => {
		expect(buildGamePlan(input())).toEqual(buildGamePlan(input()));
	});

	it("exploits the opponent's weakest marker and says why", () => {
		const attrs = structuredClone(opp.attrs);
		flatten(attrs);
		attrs[opp.depthChart.starters.slots.S2]!.shadowing = 20;
		const plan = buildGamePlan(input({ opp: { slots: opp.depthChart.starters.slots, attrs } }));
		expect(plan.exploit?.slot).toBe("S2");
		expect(plan.exploit?.reason).toContain("S2");
		expect(plan.notes.length).toBeGreaterThan(0);
	});

	it("a poor staff sees no exploit that is not glaring", () => {
		const attrs = structuredClone(opp.attrs);
		flatten(attrs);
		attrs[opp.depthChart.starters.slots.S2]!.shadowing = 42;
		const sharp = buildGamePlan(input({ profile: { ...profile, scoutNoise: 0.02 }, opp: { slots: opp.depthChart.starters.slots, attrs } }));
		const dull = buildGamePlan(input({ profile: { ...profile, scoutNoise: 0.3 }, opp: { slots: opp.depthChart.starters.slots, attrs } }));
		expect(sharp.exploit?.slot).toBe("S2");
		expect(dull.exploit).toBeNull();
	});

	it("protects a tiring Warden against a fast opponent with a contingency", () => {
		const attrs = structuredClone(own.attrs);
		flatten(attrs);
		attrs[own.depthChart.starters.slots.W]!.orbitStamina = 35;
		const plan = buildGamePlan(input({ own: { slots: own.depthChart.starters.slots, attrs }, report: { matches: 6, twoShare: 0.5, pressRate: 0.3, shelfShare: 0.5, leadingShare: 0.5, pace: 1.2 } }));
		expect(plan.protect?.slot).toBe("W");
		expect(plan.contingencies.some((c) => c.when === "wardenLoad" && c.move.kind === "restWarden")).toBe(true);
	});

	it("presses by the coach's lean and counters a side that loses its Spout", () => {
		expect(buildGamePlan(input({ profile: { ...profile, spoutPress: 0.9 } })).press).toBe("always");
		expect(buildGamePlan(input({ profile: { ...profile, spoutPress: 0.1 } })).press).toBe("never");
		const counter = buildGamePlan(input({ profile: { ...profile, spoutPress: 0.4 }, report: { matches: 6, twoShare: 0.5, pressRate: 0.3, shelfShare: 0.5, leadingShare: 0.5, pace: 1, spoutRetention: 0.35 } }));
		expect(counter.press).toBe("counter");
	});

	it("always carries a last-Turn chase and a lead-protection contingency", () => {
		const plan = buildGamePlan(input());
		expect(plan.contingencies.some((c) => c.when === "trailingBy" && c.turn === 3)).toBe(true);
		expect(plan.contingencies.some((c) => c.when === "leadingBy")).toBe(true);
	});

	it("applies to the profile inside the clamps and an empty override is the identity", () => {
		const plan = buildGamePlan(input());
		const applied = applyGamePlan(profile, plan);
		expect(applied.formation).toBe(plan.formation);
		expect(applied.tempo).toBeGreaterThanOrEqual(0.1);
		expect(applied.tempo).toBeLessThanOrEqual(0.95);
		expect(applyPlanOverride(plan, {})).toEqual(plan);
		const pinned = applyPlanOverride(plan, { exploit: "P2", press: "never", pace: 0.9 });
		expect(pinned.exploit?.slot).toBe("P2");
		expect(pinned.press).toBe("never");
		expect(pinned.pace).toBe(0.9);
		expect(applyGamePlan(profile, pinned).spoutPress).toBeLessThanOrEqual(0.05);
	});
});
