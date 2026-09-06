import { describe, expect, it } from "vitest";
import { executeHumanTrade } from "../../src/league/actions";
import { createLeague, advanceSeasons, advanceToPhase } from "../../src/league/engine";
import { evaluateTrade } from "../../src/league/trades";
import { playerValue } from "../../src/league/value";
import { HARD_PAYROLL_MAX } from "../../src/league/constants";
import { payroll } from "../../src/league/contracts";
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

	it("no trade may put a club above the hard payroll ceiling", () => {
		const s = smallLeague("hardcap");
		const a = s.teamIds[0]!;
		const b = s.teamIds[1]!;
		// Put a just under the ceiling, then offer a salary-matched swap that clears it.
		const out = byValue(s, a).at(-1)!;
		const inn = byValue(s, b).at(-1)!;
		s.careers[out]!.contract = { amount: 20, startSeason: 1, endSeason: 3 };
		s.careers[inn]!.contract = { amount: 25, startSeason: 1, endSeason: 3 };
		const filler = s.teams[a]!.roster.filter((id) => id !== out);
		// Sit a at 128, two under the ceiling of 130: taking back 25 for 20 makes 133.
		const each = (128 - 20) / filler.length;
		for (const id of filler) s.careers[id]!.contract = { amount: each, startSeason: 1, endSeason: 3 };
		expect(payroll(s, a)).toBeCloseTo(128, 1);
		// 25 for 20 is inside the 1.25x + 1 salary-matching rule, so only the ceiling can stop it.
		expect(25).toBeLessThanOrEqual(20 * 1.25 + 1);
		const ev = evaluateTrade(s, { from: a, to: b, give: [out], receive: [inn] });
		expect(ev.legal).toBe(false);
		expect(ev.reasons.join(" ")).toMatch(/hard ceiling/);
	});

	it("a package books the need bonus once, not once per player", () => {
		const s = smallLeague("need");
		const a = s.teamIds[0]!;
		const b = s.teamIds[1]!;
		const three = byValue(s, a).slice(-3);
		const single = evaluateTrade(s, { from: a, to: b, give: [three[0]!], receive: [] });
		const packaged = evaluateTrade(s, { from: a, to: b, give: three, receive: [] });
		const sumOfSingles = three.reduce((acc, id) => acc + evaluateTrade(s, { from: a, to: b, give: [id], receive: [] }).toDelta, 0);
		expect(single.toDelta).toBeGreaterThan(0);
		// b values all three, but its weakest slot is filled once: the package is
		// worth less than the three valued in isolation.
		expect(packaged.toDelta).toBeLessThan(sumOfSingles);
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
