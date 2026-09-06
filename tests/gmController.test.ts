import { describe, expect, it } from "vitest";
import { quickEngine } from "../src/engine/quick";
import { GameController } from "../src/league/control/controller";
import { HINTS } from "../src/league/control/hints";
import { validateAction } from "../src/league/control/validate";
import type { ActionResult, GameAction } from "../src/league/control/types";

const newGm = (seed: string, teams = 8, humanTeamId = "t01") => GameController.newLeague({ seed, humanTeamId, config: { teams, playoffTeams: 4 } }, quickEngine);

/** A scripted manager: takes the best prospect, keeps players worth 50+, sits out the market, fixes the band. */
const policy = (c: GameController, pending: NonNullable<ActionResult["pending"]>): ActionResult => {
	switch (pending.kind) {
		case "draftPick":
			return c.act({ type: "draftPick", playerId: pending.board[0]!.id });
		case "resign":
			return c.act({ type: "resignDecision", playerId: pending.playerId, keep: pending.value >= 50 });
		case "freeAgency":
			return c.act({ type: "skipFreeAgency" });
		case "rosterLimit": {
			const you = c.observe({ sections: ["you"] }).you!;
			if (pending.breach > 0) return c.act({ type: "waive", playerId: you.roster[you.roster.length - 1]!.id });
			const fa = c.observe({ sections: ["freeAgents"] }).freeAgents![0]!;
			return c.act({ type: "signFreeAgent", playerId: fa.id });
		}
	}
};

const playSeasons = (c: GameController, seasons: number): string[] => {
	const log: string[] = [];
	const target = c.state().season + seasons;
	let guard = 0;
	while (c.state().season < target && guard++ < 400) {
		const report = c.advance("toDecision");
		log.push(`advance:${report.stoppedBecause}:${report.phaseAfter}`);
		if (report.pending) {
			const r = policy(c, report.pending);
			log.push(`act:${report.pending.kind}:${r.ok}`);
			expect(r.ok, r.error?.message).toBe(true);
		}
	}
	expect(guard).toBeLessThan(400);
	return log;
};

describe("GameController", () => {
	it("plays two full seasons as a human GM with no dead ends, then two more on autopilot", () => {
		const c = newGm("gm-seasons");
		playSeasons(c, 2);
		expect(c.state().season).toBe(3);
		expect(c.state().history.seasons.length).toBe(2);
		const auto = c.act({ type: "setAutoMode", on: true });
		expect(auto.ok).toBe(true);
		const r1 = c.advance("season");
		expect(r1.stoppedBecause).toBe("done");
		const r2 = c.advance("season");
		expect(r2.stoppedBecause).toBe("done");
		expect(c.state().season).toBe(5);
		expect(r2.yourResults.length).toBeGreaterThan(10);
	});

	it("is deterministic: same seed and action script give identical save bytes, also when resumed from a save", () => {
		const a = newGm("gm-det");
		const b = newGm("gm-det");
		const logA = playSeasons(a, 1);
		const logB = playSeasons(b, 1);
		expect(logA).toEqual(logB);
		expect(a.save()).toBe(b.save());
		const resumed = GameController.load(a.save(), quickEngine).controller;
		playSeasons(a, 1);
		playSeasons(resumed, 1);
		expect(resumed.save()).toBe(a.save());
	});

	it("never throws from act and answers every malformed or illegal input with prose", () => {
		const c = newGm("gm-errors");
		const inputs: unknown[] = [
			null,
			42,
			"waive",
			{},
			{ type: "fly" },
			{ type: "waive" },
			{ type: "waive", playerId: 7 },
			{ type: "waive", playerId: "t02-01" },
			{ type: "waive", playerId: "nobody" },
			{ type: "setLineup", slots: { W: "t01-01" } },
			{ type: "setLineup", slots: { W: "t01-01", P1: "t01-01", P2: "t01-02", S1: "t01-03", S2: "t01-04", A: "t01-05", R: "t01-06" } },
			{ type: "setTactics", tactics: { tempo: "warp" } },
			{ type: "setTactics", tactics: "fast" },
			{ type: "signFreeAgent", playerId: "t02-01" },
			{ type: "resignDecision", playerId: "t01-01", keep: true },
			{ type: "draftPick", playerId: "t01-01" },
			{ type: "submitFaOffers", offers: [{ playerId: "x" }] },
			{ type: "submitFaOffers", offers: [] },
			{ type: "evalTrade", trade: { partnerTeamId: "t01", send: [], receive: [] } },
			{ type: "executeTrade", trade: { partnerTeamId: "t02", send: [], receive: ["t02-01"] } },
			{ type: "setHumanTeam", teamId: "t99" },
			{ type: "setAutoMode", on: "yes" },
		];
		for (const input of inputs) {
			const r = c.act(input);
			expect(r.ok, JSON.stringify(input)).toBe(false);
			expect(typeof r.error?.message).toBe("string");
			expect(r.error!.message.length).toBeGreaterThan(10);
			expect(Array.isArray(r.legalActions)).toBe(true);
		}
		// A trade evaluation is an answer, not an error: an illegal proposal comes back legal: false.
		const ev = c.act({ type: "evalTrade", trade: { partnerTeamId: "t02", send: ["t02-01"], receive: [] } });
		expect(ev.ok).toBe(true);
		expect(ev.trade!.legal).toBe(false);
		expect(ev.trade!.reasons.join(" ")).toMatch(/t02-01/);
		// One good action still works afterwards.
		expect(c.act({ type: "setTactics", tactics: { tempo: "fast" } }).ok).toBe(true);
	});

	it("binds every action to the human club and treats viewing another club as a read", () => {
		const c = newGm("gm-human");
		const other = c.observe({ teamId: "t03", sections: ["you"] }).you!;
		expect(other.teamId).toBe("t03");
		const before = c.save();
		expect(c.act({ type: "waive", playerId: other.roster[0]!.id }).ok).toBe(false);
		expect(c.act({ type: "executeTrade", trade: { partnerTeamId: "t02", send: ["t03-01"], receive: [] } }).ok).toBe(false);
		expect(c.save()).toBe(before);
		expect(c.state().teams.t03!.roster).toContain(other.roster[0]!.id);
	});

	it("pure reads leave the save untouched", () => {
		const c = newGm("gm-reads");
		c.advance("week");
		const before = c.save();
		c.observe();
		c.observe({ compact: true, sections: ["clock", "pending", "legal"] });
		c.legal();
		c.standings();
		c.schedule({});
		c.leaders();
		c.history();
		c.news();
		c.tradeIdeas();
		c.inspectPlayer("t01-01");
		const fx = c.schedule({}).find((f) => f.played)!;
		c.boxScore(fx.fixtureId);
		c.playByPlay(fx.fixtureId);
		c.info();
		expect(c.save()).toBe(before);
	});

	it("advance modes: matchday plays one, week plays three, nextPhase crosses one boundary, toPlayoffs opens the bracket", () => {
		const c = newGm("gm-modes");
		const md = c.advance("matchday");
		expect(md.matchdaysPlayed).toBe(1);
		expect(md.phaseAfter).toBe("regularSeason");
		expect(md.yourResults.length).toBe(1);
		const wk = c.advance("week");
		expect(wk.matchdaysPlayed).toBe(3);
		const np = c.advance("nextPhase");
		expect(np.phaseAfter).toBe("playoffs");
		expect(c.state().active!.results.length).toBe(56);
		const c2 = newGm("gm-modes-2");
		const tp = c2.advance("toPlayoffs");
		expect(tp.phaseAfter).toBe("playoffs");
		expect(c2.state().active!.bracket).toBeDefined();
	});

	it("every hint example validates and every legal action has a hint", () => {
		for (const [type, h] of Object.entries(HINTS)) {
			const v = validateAction(h.example);
			expect(v.ok, type).toBe(true);
			if (v.ok) expect(v.action.type).toBe(type);
		}
		const c = newGm("gm-hints");
		for (const a of c.legal()) expect(a.type in HINTS).toBe(true);
		const example: GameAction = { type: "clearLineup" };
		expect(c.act(example).ok).toBe(true);
	});

	it("load reports foreign, newer and malformed saves distinctly", () => {
		expect(() => GameController.load("nope", quickEngine)).toThrow(/valid JSON/);
		expect(() => GameController.load(JSON.stringify({ format: "other" }), quickEngine)).toThrow(/Not a Gyre league save/);
		expect(() => GameController.load(JSON.stringify({ format: "gyre-league-save", saveVersion: 9, engine: "x", state: {} }), quickEngine)).toThrow(/newer build/);
		expect(() => GameController.load(JSON.stringify({ format: "gyre-league-save", saveVersion: 1, engine: "x", state: { season: 1 } }), quickEngine)).toThrow(/missing/);
		const c = newGm("gm-load");
		const { engineWarning } = GameController.load(c.save().replace('"engine":"gyre-quick"', '"engine":"gyre-positional"'), quickEngine);
		expect(engineWarning).toMatch(/gyre-positional/);
	});

	it("trade ideas are ready to run and accepted when executed", () => {
		const c = newGm("gm-ideas", 12);
		const ideas = c.tradeIdeas({ top: 3 });
		if (ideas.length === 0) return;
		const idea = ideas[0]!;
		const r = c.act({ type: "executeTrade", trade: idea.trade });
		expect(r.ok, r.error?.message).toBe(true);
		expect(c.state().teams.t01!.roster).toContain(idea.target.id);
	});
});
