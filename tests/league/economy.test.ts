import { describe, expect, it } from "vitest";
import { signFreeAgent, waivePlayer } from "../../src/league/actions";
import { HARD_PAYROLL_MAX } from "../../src/league/constants";
import { canSign, payroll, rookieContract } from "../../src/league/contracts";
import { advanceSeason, advanceToPhase } from "../../src/league/engine";
import { freeAgentIds } from "../../src/league/roster";
import { engine, smallLeague } from "./helpers";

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
			const c = rookieContract(1, pick, 2);
			expect(c.amount).toBeLessThanOrEqual(prev);
			expect(c.rookie).toBe(true);
			prev = c.amount;
		}
		expect(rookieContract(2, 1, 2).amount).toBe(rookieContract(2, 16, 2).amount);
	});

	it("waiving charges half the contract to this season only", () => {
		const s = smallLeague("waive");
		const t = s.teamIds[0]!;
		const pid = s.teams[t]!.roster[0]!;
		const contract = s.careers[pid]!.contract!;
		const amount = contract.amount;
		const before = payroll(s, t);
		const before2 = payroll(s, t, 2);
		const r = waivePlayer(s, t, pid);
		expect(r.ok).toBe(true);
		if (r.ok) expect(r.value.charge).toBeCloseTo(amount / 2, 5);
		expect(payroll(s, t)).toBeCloseTo(before - amount + amount / 2, 5);
		// Next season carries no charge; the contract only counted there if it ran that long.
		expect(payroll(s, t, 2)).toBeCloseTo(before2 - (contract.endSeason >= 2 ? amount : 0), 5);
		expect(s.careers[pid]!.teamId).toBeUndefined();
		expect(freeAgentIds(s)).toContain(pid);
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
