import { describe, expect, it } from "vitest";
import { draftPick } from "../../src/league/actions";
import { createLeague, advanceSeason, advanceToPhase } from "../../src/league/engine";
import { runLottery } from "../../src/league/draft";
import { draftBoard } from "../../src/league/queries";
import { Rng } from "../../src/rng/Rng";
import { engine, smallLeague } from "./helpers";

describe("draft", () => {
	it("the heaviest lottery entrant wins the first pick most often", () => {
		let top = 0;
		const entrants = [
			{ teamId: "w", weight: 14 },
			{ teamId: "x", weight: 6 },
			{ teamId: "y", weight: 3 },
			{ teamId: "z", weight: 1 },
		];
		for (let i = 0; i < 300; i++) if (runLottery(new Rng(`lot:${i}`), entrants, 3)[0] === "w") top++;
		expect(top).toBeGreaterThan(130);
		expect(top).toBeLessThan(220);
	});

	it("a CPU draft fills every slot with a prospect on the rookie scale", () => {
		const s = smallLeague("draft");
		advanceToPhase(s, engine, "resign");
		const d = s.history.drafts[0]!;
		expect(d.picks.length).toBe(16);
		expect(d.picks.map((p) => p.overall)).toEqual(Array.from({ length: 16 }, (_, i) => i + 1));
		for (const p of d.picks) {
			expect(s.careers[p.playerId]!.teamId).toBe(p.teamId);
			expect(s.careers[p.playerId]!.contract!.rookie).toBe(true);
			expect(s.careers[p.playerId]!.draft!.overall).toBe(p.overall);
		}
		expect(d.lottery.winners.length).toBe(3);
		expect(d.lottery.entrants.length).toBe(4);
		expect(d.picks[0]!.teamId).toBe(d.lottery.winners[0]);
	});

	it("stops at the human's slot, rejects a taken prospect, and resumes after the pick", () => {
		const s = createLeague({ seed: "human-draft", config: { teams: 8, humanTeamId: "t03" } });
		const r = advanceSeason(s, engine);
		expect(r.kind).toBe("blocked");
		if (r.kind !== "blocked") return;
		// Re-sign and roster gates may come first; walk to the draft decision.
		expect(s.pending!.kind).toBe("draftPick");
		const board = draftBoard(s);
		expect(board.length).toBeGreaterThan(0);
		const taken = s.draftProgress!.taken[0];
		if (taken) {
			const bad = draftPick(s, "t03", taken);
			expect(bad.ok).toBe(false);
			if (!bad.ok) expect(bad.error.code).toBe("alreadyTaken");
		}
		const wrongTeam = draftPick(s, "t01", board[0]!.playerId);
		expect(wrongTeam.ok).toBe(false);
		const ok = draftPick(s, "t03", board[0]!.playerId);
		expect(ok.ok).toBe(true);
		expect(s.teams.t03!.roster).toContain(board[0]!.playerId);
		// The second-round slot pends next.
		expect(s.pending?.kind).toBe("draftPick");
		const ok2 = draftPick(s, "t03", draftBoard(s)[0]!.playerId);
		expect(ok2.ok).toBe(true);
		expect(s.draftProgress).toBeUndefined();
		expect(s.history.drafts.length).toBe(1);
	});
});
