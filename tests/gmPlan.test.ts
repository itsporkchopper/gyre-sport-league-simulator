import { describe, expect, it } from "vitest";
import { quickEngine } from "../src/engine/quick";
import { GameController } from "../src/league/control/controller";

const newGm = (seed: string) => GameController.newLeague({ seed, humanTeamId: "t01", config: { teams: 8, playoffTeams: 4 } }, quickEngine);

const toSeason = (c: GameController): void => {
	let guard = 0;
	while (c.observe({ sections: ["clock"] }).clock!.phase !== "regularSeason" && guard++ < 10) c.advance("nextPhase");
};

describe("the game plan on the GM surface", () => {
	it("previews the coach's plan for the next fixture, and not in compact mode", () => {
		const c = newGm("plan");
		toSeason(c);
		const plan = c.observe({ sections: ["plan"] }).plan;
		expect(plan).not.toBeNull();
		expect(plan!.opponent).toMatch(/^t\d\d$/);
		expect(["sweep", "doubleShelf", "highPivot", "wideSweep"]).toContain(plan!.formation);
		expect(plan!.pace).toBeGreaterThanOrEqual(0.1);
		expect(plan!.pace).toBeLessThanOrEqual(0.95);
		expect(Array.isArray(plan!.contingencies)).toBe(true);
		expect(Array.isArray(plan!.notes)).toBe(true);
		expect(c.observe({ sections: ["plan"], compact: true }).plan).toBeUndefined();
	});

	it("pins parts of the plan through setTactics and rejects nonsense", () => {
		const c = newGm("plan2");
		toSeason(c);
		expect(c.act({ type: "setTactics", tactics: { plan: { exploit: "S2", press: "always", pace: 0.8 } } }).ok).toBe(true);
		const plan = c.observe({ sections: ["plan"] }).plan!;
		expect(plan.exploit?.slot).toBe("S2");
		expect(plan.press).toBe("always");
		expect(plan.pace).toBe(0.8);
		expect(c.act({ type: "setTactics", tactics: { plan: { exploit: "X9" } } }).ok).toBe(false);
		expect(c.act({ type: "setTactics", tactics: { plan: { pace: 3 } } }).ok).toBe(false);
		expect(c.act({ type: "setTactics", tactics: { plan: { marks: { S1: "R" } } } }).ok).toBe(true);
		expect(c.act({ type: "setTactics", tactics: { plan: { marks: { W: "R" } } } }).ok).toBe(false);
		expect(c.act({ type: "setTactics", tactics: { plan: { press: "sometimes" } } }).ok).toBe(false);
	});

	it("the box score carries a tactical section", () => {
		const c = newGm("plan3");
		toSeason(c);
		c.advance("matchday");
		const recent = c.observe({ sections: ["recent"] }).recent!;
		expect(recent.length).toBeGreaterThan(0);
		const box = c.boxScore(recent[0]!.fixtureId)!;
		expect(box.tactical).toBeDefined();
		expect(box.tactical!.home.plays).toBeDefined();
		expect(box.tactical!.home.sets).toBeDefined();
		expect(typeof box.tactical!.home.recalls).toBe("number");
		expect(Array.isArray(box.tactical!.home.notes)).toBe(true);
	});
});
