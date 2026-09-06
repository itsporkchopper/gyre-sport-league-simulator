import { describe, expect, it } from "vitest";
import { createLeague } from "../../src/league/engine";
import { HARD_PAYROLL_MAX } from "../../src/league/constants";
import { payroll } from "../../src/league/contracts";
import { structuralInvariants } from "../../src/league/invariants";

describe("createLeague", () => {
	it("absent config equals empty config, byte for byte", () => {
		expect(createLeague({ seed: "c" })).toEqual(createLeague({ seed: "c", config: {} }));
	});

	it("builds sixteen clubs of fourteen contracted players, sorted, legal, nothing pending", () => {
		const s = createLeague({ seed: "c" });
		expect(s.teamIds.length).toBe(16);
		expect(s.teamIds).toEqual([...s.teamIds].sort());
		for (const t of s.teamIds) {
			const team = s.teams[t]!;
			expect(team.roster.length).toBe(14);
			expect(team.roster).toEqual([...team.roster].sort());
			expect(payroll(s, t)).toBeLessThanOrEqual(HARD_PAYROLL_MAX);
			for (const pid of team.roster) expect(s.careers[pid]!.contract!.endSeason).toBeGreaterThanOrEqual(1);
		}
		expect(structuralInvariants(s, { requireContracts: true })).toEqual([]);
		expect(s.pending).toBeUndefined();
		expect(s.phase.phase).toBe("preseason");
		expect(s.active!.fixtures.length).toBe(240);
		expect(s.teams.t01!.name).toBe("Harbour Gyre");
	});

	it("rejects an unknown human club", () => {
		expect(() => createLeague({ seed: "c", config: { humanTeamId: "t99" } })).toThrow(/t99/);
	});
});
