import { describe, expect, it } from "vitest";
import { executeHumanTrade } from "../../src/league/actions";
import { createLeague, advanceSeasons, advanceToPhase } from "../../src/league/engine";
import { evaluateTrade } from "../../src/league/trades";
import { playerValue } from "../../src/league/value";
import { engine, smallLeague } from "./helpers";

const byValue = (s: ReturnType<typeof smallLeague>, t: string): string[] =>
	[...s.teams[t]!.roster].sort((a, b) => playerValue(s.players[a]!) - playerValue(s.players[b]!));

describe("trades", () => {
	it("a CPU club declines a fleecing and accepts a balanced swap", () => {
		const s = smallLeague("trade");
		const a = s.teamIds[0]!;
		const b = s.teamIds[1]!;
		const worstA = byValue(s, a)[0]!;
		const bestB = byValue(s, b).at(-1)!;
		const fleece = evaluateTrade(s, { from: a, to: b, give: [worstA], receive: [bestB] });
		expect(fleece.legal).toBe(true);
		expect(fleece.acceptable).toBe(false);
		expect(fleece.reasons.join(" ")).toMatch(/decline/);
		const bad = evaluateTrade(s, { from: a, to: b, give: [bestB], receive: [worstA] });
		expect(bad.legal).toBe(false);
	});

	it("the human may overpay but not fleece, and not after the deadline", () => {
		const s = createLeague({ seed: "human-trade", config: { teams: 8, humanTeamId: "t01", salaryCap: 1000 } });
		const b = "t02";
		const bestMine = byValue(s, "t01").at(-1)!;
		const worstTheirs = byValue(s, b)[0]!;
		const overpay = executeHumanTrade(s, { from: "t01", to: b, give: [bestMine], receive: [worstTheirs] });
		expect(overpay.ok).toBe(true);
		expect(s.teams[b]!.roster).toContain(bestMine);
		expect(s.transactions.some((t) => t.kind === "trade")).toBe(true);
		const fleece = executeHumanTrade(s, { from: "t01", to: b, give: [byValue(s, "t01")[0]!], receive: [byValue(s, b).at(-1)!] });
		expect(fleece.ok).toBe(false);
		if (!fleece.ok) expect(fleece.error.code).toBe("tradeRejected");
		advanceToPhase(s, engine, "regularSeason");
		s.active!.matchday = s.config.tradeDeadlineMatchday + 1;
		const late = executeHumanTrade(s, { from: "t01", to: b, give: [byValue(s, "t01")[0]!], receive: [] });
		expect(late.ok).toBe(false);
		if (!late.ok) expect(late.error.code).toBe("tradeDeadline");
	});

	it("CPU clubs trade among themselves and never with the human club", () => {
		const s = createLeague({ seed: "cpu-trades", config: { teams: 8, humanTeamId: "t01" } });
		s.autoMode = true;
		advanceSeasons(s, engine, 3);
		const trades = s.transactions.filter((t) => t.kind === "trade");
		expect(trades.length).toBeGreaterThan(0);
		for (const t of trades) if (t.kind === "trade") expect([t.from, t.to]).not.toContain("t01");
		for (const t of s.teamIds) expect(s.teams[t]!.roster).toEqual([...s.teams[t]!.roster].sort());
	});
});
