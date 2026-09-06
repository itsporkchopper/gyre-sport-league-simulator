import { describe, expect, it } from "vitest";
import { quickEngine } from "../src/engine/quick";
import { GameController } from "../src/league/control/controller";

describe("observation size", () => {
	const c = GameController.newLeague({ seed: "budget", humanTeamId: "t01" }, quickEngine);
	c.advance("week");
	c.advance("week");

	const bytes = (v: unknown): number => Buffer.byteLength(JSON.stringify(v), "utf8");

	it("stays inside the budgets a turn-by-turn agent can afford", () => {
		expect(bytes(c.observe())).toBeLessThan(16_000);
		expect(bytes(c.observe({ compact: true }))).toBeLessThan(8_000);
		expect(bytes(c.observe({ sections: ["clock", "pending", "legal"] }))).toBeLessThan(4_000);
	});

	it("honours field and top selections", () => {
		const o = c.observe({ sections: ["you", "leaders"], fields: { roster: ["id", "ovr"] }, top: { roster: 3, leaders: 2 } });
		expect(o.you!.roster.length).toBe(3);
		expect(Object.keys(o.you!.roster[0]!).sort()).toEqual(["id", "ovr"]);
		expect(o.leaders!.points!.length).toBe(2);
		expect(o.clock).toBeUndefined();
	});

	it("reports realized stats only after appearances and never as projections", () => {
		const fresh = GameController.newLeague({ seed: "fresh", humanTeamId: "t01" }, quickEngine);
		const you = fresh.observe({ sections: ["you"] }).you!;
		for (const m of you.roster) expect(m.season).toBeNull();
		const played = c.observe({ sections: ["you"] }).you!;
		expect(played.roster.some((m) => m.season && m.season.gp > 0)).toBe(true);
	});
});
