import { describe, expect, it } from "vitest";
import { GameController } from "../src/league/control/controller";
import { quickEngine } from "../src/engine/quick";

describe("observer ownership", () => {
	it("can inspect and rebuild an incomplete offseason squad", () => {
		const c = GameController.newLeague({ seed: "rebuild", humanTeamId: "t01", config: { teams: 4, bestOf: [1, 1] } }, quickEngine);
		for (const id of c.state().teams.t01!.roster) c.state().careers[id]!.contract!.endSeason = 1;
		c.advance("toDecision");
		let sawIncomplete = false;
		for (let i = 0; i < 30; i++) {
			const pending = c.observe().pending;
			if (pending?.kind === "draftPick") expect(c.act({ type: "draftPick", playerId: pending.board[0]!.id }).ok).toBe(true);
			else if (pending?.kind === "resign") expect(c.act({ type: "resignDecision", playerId: pending.playerId, keep: false }).ok).toBe(true);
			else break;
			if (c.state().teams.t01!.roster.length < 7) {
				sawIncomplete = true;
				expect(c.observe().you!.lineup.slots).toEqual({});
				expect(c.tradeIdeas()).toEqual([]);
			}
		}
		expect(sawIncomplete).toBe(true);
		expect(c.observe().pending?.kind).toBe("freeAgency");
		expect(c.act({ type: "skipFreeAgency" }).ok).toBe(true);
		while (c.observe().you!.roster.length < 12) {
			const freeAgent = c.observe({ top: { freeAgents: 100 } }).freeAgents!.at(-1)!;
			const result = c.act({ type: "signFreeAgent", playerId: freeAgent.id, years: 1 });
			expect(result.ok, result.error?.message).toBe(true);
		}
		expect(c.observe().you!.roster.length).toBeGreaterThanOrEqual(12);
	});
	it("relinquishes control, persists observer mode, and can take over again", () => {
		const c = GameController.newLeague({ seed: "observer", humanTeamId: "t01" }, quickEngine);
		expect(c.act({ type: "setHumanTeam", teamId: null }).ok).toBe(true);
		expect(c.humanTeamId()).toBeUndefined();
		expect(c.act({ type: "clearLineup" }).error?.code).toBe("noHumanTeam");
		const loaded = GameController.load(c.save(), quickEngine).controller;
		expect(loaded.humanTeamId()).toBeUndefined();
		expect(loaded.act({ type: "setHumanTeam", teamId: "t02" }).ok).toBe(true);
	});
	it("protects a pending decision from being transferred to a different club", () => {
		const c = GameController.newLeague({ seed: "ownership", humanTeamId: "t01", config: { teams: 4, bestOf: [1, 1] } }, quickEngine);
		c.advance("toDecision");
		expect(c.state().pending).toBeDefined();
		const before = c.save();
		expect(c.act({ type: "setHumanTeam", teamId: "t02" }).ok).toBe(false);
		expect(c.save()).toBe(before);
	});
});
