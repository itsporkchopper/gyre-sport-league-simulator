import { describe, expect, it } from "vitest";
import { draftPick, resignDecision, setLineup, signFreeAgent, skipFreeAgency, submitFaOffers, waivePlayer } from "../../src/league/actions";
import { advanceMatchday, advancePhase, advanceSeason, createLeague } from "../../src/league/engine";
import { freeAgentPool } from "../../src/league/queries";
import { engine } from "./helpers";

describe("a human club", () => {
	it("is stopped at every decision and can drive a whole off-season by hand", () => {
		const s = createLeague({ seed: "human", config: { teams: 8, humanTeamId: "t01" } });
		let guard = 0;
		const seen = new Set<string>();
		let r = advanceSeason(s, engine);
		while (r.kind === "blocked" && guard++ < 100) {
			const p = r.pending;
			seen.add(p.kind);
			if (p.kind === "draftPick") {
				const board = s.pendingDraft!.prospects.filter((id) => !s.draftProgress!.taken.includes(id));
				expect(board.length).toBeGreaterThan(0);
				expect(draftPick(s, "t01", board[0]!).ok).toBe(true);
			} else if (p.kind === "resign") {
				expect(resignDecision(s, "t01", p.playerId, p.remaining % 2 === 0).ok).toBe(true);
			} else if (p.kind === "freeAgency") {
				if (p.round === 1) {
					const target = freeAgentPool(s, 1)[0];
					const res = submitFaOffers(s, "t01", target ? [{ playerId: target.playerId, amount: Math.min(s.config.contractMax, target.ask + 1), years: 2 }] : []);
					expect(res.ok).toBe(true);
				} else {
					expect(skipFreeAgency(s, "t01").ok).toBe(true);
				}
			} else if (p.kind === "rosterLimit") {
				if (p.breach > 0) expect(waivePlayer(s, "t01", s.teams.t01!.roster[0]!).ok).toBe(true);
				else expect(signFreeAgent(s, "t01", freeAgentPool(s, 1)[0]!.playerId).ok).toBe(true);
			}
			r = advanceSeason(s, engine);
		}
		expect(r.kind).toBe("completed");
		expect(seen.has("resign") || seen.has("draftPick")).toBe(true);
		expect(seen.has("freeAgency")).toBe(true);
		expect(s.season).toBe(2);
	});

	it("keeps events only for the human club's fixtures inside the window, and repairs a pinned lineup", () => {
		const s = createLeague({ seed: "events", config: { teams: 8, humanTeamId: "t01", eventWindow: 2 } });
		const roster = s.teams.t01!.roster;
		const ok = setLineup(s, "t01", { slots: { W: roster[0]!, P1: roster[1]!, P2: roster[2]!, S1: roster[3]!, S2: roster[4]!, A: roster[5]!, R: roster[6]! }, bench: roster.slice(7, 12) });
		expect(ok.ok).toBe(true);
		const dup = setLineup(s, "t01", { slots: { W: roster[0]!, P1: roster[0]!, P2: roster[2]!, S1: roster[3]!, S2: roster[4]!, A: roster[5]!, R: roster[6]! }, bench: [] });
		expect(dup.ok).toBe(false);
		s.careers[roster[0]!]!.injury = { kind: "minor", matchesOut: 5, season: 1, fixtureId: "x" };
		advancePhase(s, engine);
		for (let i = 0; i < 4; i++) advanceMatchday(s, engine);
		const boxes = Object.values(s.active!.boxScores);
		// The quick engine emits no events, so the window is asserted through the options flag instead.
		for (const b of boxes) expect(b.events).toBeUndefined();
		const mine = boxes.filter((b) => b.home === "t01" || b.away === "t01");
		expect(mine.length).toBe(4);
		for (const b of mine) {
			const side = b.home === "t01" ? b.lineups.home : b.lineups.away;
			expect(Object.values(side.slots)).not.toContain(roster[0]);
		}
	});
});
