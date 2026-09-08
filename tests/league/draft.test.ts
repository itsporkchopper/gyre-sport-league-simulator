import { describe, expect, it } from "vitest";
import { draftPick } from "../../src/league/actions";
import { createLeague, advanceSeason, advanceToPhase } from "../../src/league/engine";
import { buildDraftSlots, draftClassShape, drawMold, drawQuality, lotteryPicks, lotteryWeight, runLottery } from "../../src/league/draft";
import { DRAFT_TIERS } from "../../src/league/constants";
import { MOLDS } from "../../src/player/archetypes";
import { labels } from "../../src/rng/labels";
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

	it("gives a club one board for the whole draft and every club a different one", () => {
		// Scouting error used to be drawn per SLOT, so a club's read of a prospect
		// changed with every pick. It is now drawn per (club, draft) and forked per
		// prospect: two picks a club holds in one round read the same board, which
		// is the point of a board, and no two clubs share one.
		const order = { lottery: { season: 2, entrants: [], winners: [] }, roundOne: ["t01", "t02", "t03", "t04"], laterRounds: ["t01", "t02", "t03", "t04"] };
		const owners: Record<string, string> = { "1:t03": "t01" };
		const slots = buildDraftSlots(order, 2, (round, original) => owners[`${round}:${original}`] ?? original);
		expect(slots.filter((x) => x.teamId === "t01" && x.round === 1)).toHaveLength(2);
		const boards = slots.map((slot) => labels.draftBoard(2, slot.teamId));
		expect(new Set(boards).size).toBe(new Set(slots.map((x) => x.teamId)).size);
		const readOf = (teamId: string, prospect: string): number => new Rng("y2").fork(labels.draftBoard(2, teamId)).fork(labels.prospect(prospect)).gauss(0, 1);
		expect(readOf("t01", "d2-0001")).toBe(readOf("t01", "d2-0001"));
		expect(readOf("t01", "d2-0001")).not.toBe(readOf("t02", "d2-0001"));
		expect(readOf("t01", "d2-0001")).not.toBe(readOf("t01", "d2-0002"));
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
		// Four clubs miss the playoffs in an eight-club league, and the lottery
		// decides a share of the entrants rather than a fixed three -- deciding
		// three of four slots by draw is not a lottery, it is the order.
		expect(d.lottery.entrants.length).toBe(4);
		expect(d.lottery.winners.length).toBe(2);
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

describe("the shape of a class", () => {
	it("keeps the tier table a partition centred on the league average", () => {
		expect(DRAFT_TIERS.reduce((a, t) => a + t.share, 0)).toBeCloseTo(1, 9);
		expect(DRAFT_TIERS.reduce((a, t) => a + t.share * t.center, 0)).toBeCloseTo(1, 2);
	});

	it("redistributes the same population rather than moving it", () => {
		// The tiers exist to give a class a top and a tail. If they also moved the
		// mean or widened the spread much, every rookie in the league would change
		// with them, so both are held against the single bell they replaced.
		const qualities: number[] = [];
		for (let season = 1; season <= 200; season++) {
			const root = new Rng(`y${season}`);
			const shape = draftClassShape(root.fork(labels.draftClass(season)));
			for (let i = 0; i < 36; i++) qualities.push(drawQuality(root.fork(labels.draftQuality(`d${season}-${i}`)), shape.strength));
		}
		const mean = qualities.reduce((a, b) => a + b, 0) / qualities.length;
		const sd = Math.sqrt(qualities.reduce((a, b) => a + (b - mean) ** 2, 0) / qualities.length);
		expect(mean).toBeCloseTo(1, 2);
		expect(sd).toBeGreaterThan(0.09);
		expect(sd).toBeLessThan(0.13);
		// A top of the board the old single bell could not reach.
		expect(Math.max(...qualities)).toBeGreaterThan(1.25);
	});

	it("makes classes differ from one another", () => {
		const means: number[] = [];
		for (let season = 1; season <= 40; season++) {
			const root = new Rng(`y${season}`);
			const shape = draftClassShape(root.fork(labels.draftClass(season)));
			const q: number[] = [];
			for (let i = 0; i < 36; i++) q.push(drawQuality(root.fork(labels.draftQuality(`d${season}-${i}`)), shape.strength));
			means.push(q.reduce((a, b) => a + b, 0) / q.length);
		}
		expect(Math.max(...means) - Math.min(...means)).toBeGreaterThan(0.04);
	});

	it("is short of one role and long on another, and never the same one", () => {
		const scarce = new Set<string>();
		for (let season = 1; season <= 40; season++) {
			const shape = draftClassShape(new Rng(`y${season}`).fork(labels.draftClass(season)));
			expect(shape.scarce).not.toBe(shape.glut);
			scarce.add(shape.scarce);
		}
		expect(scarce.size).toBeGreaterThan(1);
	});

	it("draws the scarce role rarer than the role it is long on", () => {
		const shape = { strength: 0, scarce: "S" as const, glut: "A" as const };
		const counts: Record<string, number> = {};
		for (let i = 0; i < 4000; i++) {
			const id = drawMold(new Rng(`mold:${i}`), shape);
			counts[id] = (counts[id] ?? 0) + 1;
		}
		const roleCount = (role: string): number => MOLDS.filter((m) => m.role === role).reduce((a, m) => a + (counts[m.id] ?? 0), 0);
		expect(roleCount("A")).toBeGreaterThan(roleCount("S"));
	});
});

describe("lottery odds", () => {
	it("flatten across the worst few so there is no prize for finishing last", () => {
		expect(lotteryWeight(0)).toBe(lotteryWeight(1));
		expect(lotteryWeight(1)).toBe(lotteryWeight(2));
		expect(lotteryWeight(3)).toBeLessThan(lotteryWeight(2));
	});

	it("keep decaying past the eighth club instead of flattening to one", () => {
		// The old hard-coded list ran out at eight and gave every club after that
		// the same weight, so a 32-club league could not tell twelfth-worst from
		// twenty-fourth.
		for (let i = 3; i < 20; i++) expect(lotteryWeight(i + 1)).toBeLessThanOrEqual(lotteryWeight(i));
		expect(lotteryWeight(9)).toBeGreaterThan(lotteryWeight(15));
		expect(lotteryWeight(60)).toBeGreaterThanOrEqual(1);
	});

	it("reproduce the odds the hard-coded list encoded, at the size it was written for", () => {
		const generated = [0, 1, 2, 3, 4, 5, 6, 7].map(lotteryWeight);
		const legacy = [14, 14, 14, 12.5, 10.5, 9, 7.5, 6];
		for (let i = 0; i < legacy.length; i++) expect(Math.abs(generated[i]! - legacy[i]!)).toBeLessThan(0.6);
	});

	it("draw a share of the entrants rather than a fixed three", () => {
		expect(lotteryPicks(8)).toBe(3);
		expect(lotteryPicks(4)).toBe(2);
		expect(lotteryPicks(1)).toBe(1);
		expect(lotteryPicks(24)).toBe(4);
	});
});
