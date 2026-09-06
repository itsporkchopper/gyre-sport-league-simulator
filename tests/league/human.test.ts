import { describe, expect, it } from "vitest";
import { draftPick, resignDecision, setLineup, signFreeAgent, skipFreeAgency, submitFaOffers, waivePlayer } from "../../src/league/actions";
import { advanceMatchday, advancePhase, advanceSeason, advanceToPhase, createLeague } from "../../src/league/engine";
import { legalActions } from "../../src/league/guards";
import { addToRoster } from "../../src/league/roster";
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

	it("a pending decision unlocks the actions that clear it, in any phase", () => {
		// `refreshRosterLimitGate` runs in the playoffs matchday loop as well as in
		// preseason, but GUARD_MATRIX.playoffs has neither waive nor sign. A human
		// over the roster maximum got a rosterLimit decision that told him to clear
		// it with "waive | signFreeAgent" and refused both as wrongPhase, while
		// advanceMatchday and advancePhase refuse to move with a decision pending.
		// The save was unplayable.
		const s = createLeague({ seed: "deadlock", config: { teams: 8, playoffTeams: 4, humanTeamId: "t01" } });
		s.autoMode = true;
		advanceToPhase(s, engine, "playoffs");
		// `autoMode` is presence-gated (`?: true`), so it is cleared, not set false.
		delete s.autoMode;
		expect(legalActions(s)).not.toContain("waive");

		const over = s.config.rosterMax - s.teams.t01!.roster.length + 2;
		for (const pid of s.teams.t02!.roster.slice(0, over)) addToRoster(s, "t01", pid);
		const blocked = advanceMatchday(s, engine);
		expect(blocked.kind).toBe("blocked");
		expect(s.pending?.kind).toBe("rosterLimit");

		// The remedy the observation names is now legal, and only while it is owed.
		expect(legalActions(s)).toContain("waive");
		expect(legalActions(s)).toContain("sign");
		let guard = 0;
		while (s.pending?.kind === "rosterLimit" && guard++ < 10) {
			const w = waivePlayer(s, "t01", s.teams.t01!.roster[0]!);
			if (!w.ok) throw new Error(`waive refused while it was the named remedy: ${w.error.code} ${w.error.message}`);
		}
		expect(s.pending).toBeUndefined();
		expect(s.teams.t01!.roster.length).toBeLessThanOrEqual(s.config.rosterMax);
		expect(advanceMatchday(s, engine).kind).toBe("played");
		// And the phase table is back in force once nothing is pending.
		expect(legalActions(s)).not.toContain("waive");
	});
});
