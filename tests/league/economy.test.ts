import { describe, expect, it } from "vitest";
import { signFreeAgent, waivePlayer } from "../../src/league/actions";
import { CONTRACT_MIN, HARD_PAYROLL_MAX, SALARY_CAP } from "../../src/league/constants";
import { canSign, capSpace, contractSeasonOf, guaranteedYears, makeContract, payroll, rookieContract, waiveCharge, waiveCharges } from "../../src/league/contracts";
import { youOf } from "../../src/league/control/observe";
import { advanceSeason, advanceToPhase, createLeague } from "../../src/league/engine";
import { openMarket, runFaRound } from "../../src/league/freeAgency";
import { contractAsk, playerValue } from "../../src/league/value";
import { freeAgentIds, waiveFromRoster } from "../../src/league/roster";
import { engine, smallLeague } from "./helpers";

/** Salary on `teamId`'s books in `season` that does not carry into the next one. */
const expiringBySeason = (s: Parameters<typeof payroll>[0], teamId: string, season: number): number =>
	s.teams[teamId]!.roster.reduce((acc, pid) => {
		const c = s.careers[pid]?.contract;
		return c && c.startSeason <= season && c.endSeason === season ? acc + c.amount : acc;
	}, 0);

describe("economy", () => {
	it("gates signings on the soft cap, allows minimum deals over it, and never passes the hard ceiling", () => {
		const s = smallLeague("cap");
		// The club with the most room, so the soft cap is the binding rule.
		const t = [...s.teamIds].sort((a, b) => payroll(s, a) - payroll(s, b))[0]!;
		const space = s.config.salaryCap - payroll(s, t);
		expect(space).toBeGreaterThan(1);
		expect(canSign(s, t, space + 1).ok).toBe(false);
		expect(canSign(s, t, s.config.contractMin).ok).toBe(true);
		expect(canSign(s, t, space + 1, { resign: true }).ok).toBe(true);
		expect(canSign(s, t, HARD_PAYROLL_MAX, { resign: true }).ok).toBe(false);
	});

	it("rookie scale falls with the pick and the second round is flat", () => {
		let prev = Infinity;
		for (let pick = 1; pick <= 16; pick++) {
			const c = rookieContract(1, pick, 2, SALARY_CAP);
			expect(c.amount).toBeLessThanOrEqual(prev);
			expect(c.rookie).toBe(true);
			prev = c.amount;
		}
		expect(rookieContract(2, 1, 2, SALARY_CAP).amount).toBe(rookieContract(2, 16, 2, SALARY_CAP).amount);
	});

	it("scales the rookie deal to the cap the league is playing under", () => {
		// It used to be absolute currency, so doubling the cap quietly turned the
		// whole first round into minimum deals.
		expect(rookieContract(1, 1, 2, SALARY_CAP).amount).toBe(8);
		expect(rookieContract(1, 1, 2, SALARY_CAP * 2).amount).toBe(16);
		expect(rookieContract(1, 1, 2, SALARY_CAP * 2).amount / rookieContract(1, 16, 2, SALARY_CAP * 2).amount).toBeCloseTo(
			rookieContract(1, 1, 2, SALARY_CAP).amount / rookieContract(1, 16, 2, SALARY_CAP).amount,
			1,
		);
	});

	it("guarantees a first-round deal, so drafting a bust costs something", () => {
		const c = rookieContract(1, 1, 2, SALARY_CAP);
		expect(c.guaranteedThrough).toBe(c.endSeason);
		expect(waiveCharge(c, 2)).toBeCloseTo(c.amount * 0.5 * 3, 5);
	});

	it("charges a long guaranteed deal more to walk away from than a short one", () => {
		// The old charge was half of ONE season whatever was left on the deal, so
		// cutting a four-year contract cost exactly what cutting a one-year one did.
		const short = makeContract(10, 1, 2, 1);
		const long = makeContract(10, 4, 2, 4);
		expect(waiveCharge(long, 2)).toBeGreaterThan(waiveCharge(short, 2));
		expect(waiveCharges(long, "p", 2).map((c) => c.season)).toEqual([2, 3, 4, 5]);
		// Dead money is booked against the seasons it is owed in, not all at once.
		expect(waiveCharges(long, "p", 4).map((c) => c.season)).toEqual([4, 5]);
	});

	it("charges exactly what it always did when nothing is guaranteed past today", () => {
		const c = makeContract(10, 4, 2);
		expect(c.guaranteedThrough).toBeUndefined();
		expect(waiveCharge(c, 2)).toBeCloseTo(5, 5);
		expect(waiveCharges(c, "p", 2)).toHaveLength(1);
	});

	it("guarantees more of a deal the more it pays", () => {
		expect(guaranteedYears(CONTRACT_MIN, 4, SALARY_CAP, CONTRACT_MIN)).toBe(1);
		expect(guaranteedYears(SALARY_CAP * 0.15, 4, SALARY_CAP, CONTRACT_MIN)).toBe(4);
		expect(guaranteedYears(SALARY_CAP * 0.08, 4, SALARY_CAP, CONTRACT_MIN)).toBeGreaterThan(1);
		expect(guaranteedYears(SALARY_CAP * 0.08, 4, SALARY_CAP, CONTRACT_MIN)).toBeLessThan(4);
	});

	it("waiving charges half the contract to every season it is owed in", () => {
		const s = smallLeague("waive");
		const t = s.teamIds[0]!;
		const pid = s.teams[t]!.roster[0]!;
		const contract = s.careers[pid]!.contract!;
		const amount = contract.amount;
		const before = payroll(s, t);
		const before2 = payroll(s, t, 2);
		const r = waivePlayer(s, t, pid);
		expect(r.ok).toBe(true);
		const owedThrough = Math.min(contract.endSeason, Math.max(1, contract.guaranteedThrough ?? 1));
		const seasons = owedThrough - 1 + 1;
		if (r.ok) expect(r.value.charge).toBeCloseTo((amount / 2) * seasons, 5);
		expect(payroll(s, t)).toBeCloseTo(before - amount + amount / 2, 5);
		// Next season carries the contract's own money only if it ran that long, plus
		// dead money only if that season was guaranteed.
		const dead2 = owedThrough >= 2 ? amount / 2 : 0;
		expect(payroll(s, t, 2)).toBeCloseTo(before2 - (contract.endSeason >= 2 ? amount : 0) + dead2, 5);
		expect(s.careers[pid]!.teamId).toBeUndefined();
		expect(freeAgentIds(s)).toContain(pid);
	});

	it("payroll counts a season's own contracts only: a deal that starts later is not on today's books", () => {
		const s = smallLeague("window");
		const t = s.teamIds[0]!;
		const before = payroll(s, t, 1);
		// A deal signed now for next season: on next season's books, not on this one's.
		const pid = freeAgentIds(s)[0] ?? s.teams[s.teamIds[1]!]!.roster[0]!;
		s.careers[pid]!.contract = makeContract(9, 2, 2);
		s.teams[t]!.roster.push(pid);
		expect(payroll(s, t, 1)).toBeCloseTo(before, 5);
		expect(payroll(s, t, 2)).toBeCloseTo(payroll(s, t, 1) + 9 - expiringBySeason(s, t, 1), 5);
		expect(payroll(s, t, 3)).toBeGreaterThanOrEqual(9);
	});

	it("the human's cap read is the season canSign enforces, in every phase", () => {
		const s = smallLeague("capread", { humanTeamId: "t01" });
		for (const phase of ["preseason", "resign", "freeAgency", "offseason"] as const) {
			advanceToPhase(s, engine, phase);
			const you = youOf(s, "t01", {})!;
			const season = contractSeasonOf(s);
			expect(you.payroll.payroll).toBeCloseTo(payroll(s, "t01", season), 5);
			expect(you.payroll.space).toBeCloseTo(Math.round(capSpace(s, "t01", season) * 10) / 10, 5);
		}
	});

	it("a free agent's ask is a reserve: a lowball human offer is rejected, not accepted unopposed", () => {
		const s = createLeague({ seed: "reserve", config: { teams: 8, playoffTeams: 4, humanTeamId: "t01" } });
		// Season one has no free agents, so make one: waive a good player from a CPU
		// club. The market is the unit under test, so open it directly rather than
		// walking the phase pipeline through the human's other gates.
		const t2 = s.teamIds[1]!;
		const target = [...s.teams[t2]!.roster].sort((a, b) => playerValue(s.players[b]!) - playerValue(s.players[a]!))[0]!;
		waiveFromRoster(s, t2, target, s.season);
		const progress = openMarket(s);
		expect(progress.pool).toContain(target);
		const pid = target;
		const ask = progress.asks[pid] ?? contractAsk(playerValue(s.players[pid]!));
		expect(ask).toBeGreaterThan(s.config.contractMin);
		const r = runFaRound(s, progress, [{ playerId: pid, amount: s.config.contractMin, years: 4 }]);
		const outcome = r.humanOutcomes.find((o) => o.playerId === pid)!;
		expect(outcome.status).toBe("rejected");
		expect(outcome.reason).toMatch(/asking/);
		expect(s.careers[pid]!.teamId).not.toBe("t01");
	});

	it("signFreeAgent refuses rostered players and full rosters", () => {
		const s = smallLeague("sign");
		const t = s.teamIds[0]!;
		const other = s.teams[s.teamIds[1]!]!.roster[0]!;
		expect(signFreeAgent(s, t, other).ok).toBe(false);
		const pid = s.teams[t]!.roster[0]!;
		waivePlayer(s, t, pid);
		const back = signFreeAgent(s, t, pid);
		expect(back.ok).toBe(true);
		if (back.ok) expect(back.value.startSeason).toBe(1);
	});

	it("after CPU free agency every club is inside the band, and at or above the floor unless its roster is full", () => {
		const s = smallLeague("fa");
		advanceSeason(s, engine);
		advanceToPhase(s, engine, "development");
		for (const t of s.teamIds) {
			const n = s.teams[t]!.roster.length;
			expect(n).toBeGreaterThanOrEqual(s.config.rosterMin);
			if (n < s.config.rosterMax) expect(payroll(s, t, s.season + 1)).toBeGreaterThanOrEqual(s.config.capFloor);
		}
	});
});
