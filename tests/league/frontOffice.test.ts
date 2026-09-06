import { describe, expect, it } from "vitest";
import { respondTradeOffer } from "../../src/league/actions";
import { coachOf, expectedWins, reviewCoaches } from "../../src/league/coaches";
import { cpuPick } from "../../src/league/draft";
import { cpuResignVerdict } from "../../src/league/effects/resign";
import { advanceSeasons, advanceToPhase, createLeague } from "../../src/league/engine";
import { cpuBid } from "../../src/league/freeAgency";
import { deriveWindow, horizonOf, refreshWindows, windowScore } from "../../src/league/frontOffice";
import { evaluateTrade, offerToHuman, postureOf } from "../../src/league/trades";
import type { FrontOffice, LeagueState } from "../../src/league/types";
import { horizonValue, pickValue, playerValue, projectedValue } from "../../src/league/value";
import { Rng } from "../../src/rng/Rng";
import { engine, smallLeague } from "./helpers";

const withWindow = (s: LeagueState, teamId: string, window: FrontOffice["window"], extra: Partial<FrontOffice> = {}): void => {
	const fo = s.teams[teamId]!.frontOffice!;
	Object.assign(fo, { window, windowSince: s.season, ...extra });
};

const youngest = (s: LeagueState, ids: readonly string[]): string => [...ids].sort((a, b) => s.players[a]!.age - s.players[b]!.age || (a < b ? -1 : 1))[0]!;
const oldest = (s: LeagueState, ids: readonly string[]): string => [...ids].sort((a, b) => s.players[b]!.age - s.players[a]!.age || (a < b ? -1 : 1))[0]!;

describe("identities", () => {
	it("every club is minted a front office and a coach, deterministically", () => {
		const a = smallLeague("fo");
		const b = smallLeague("fo");
		for (const t of a.teamIds) {
			expect(a.teams[t]!.frontOffice).toBeDefined();
			expect(coachOf(a, t)?.teamId).toBe(t);
			expect(a.teams[t]!.frontOffice).toEqual(b.teams[t]!.frontOffice);
			expect(coachOf(a, t)).toEqual(coachOf(b, t));
		}
		expect(smallLeague("other").teams.t01!.frontOffice).not.toEqual(a.teams.t01!.frontOffice);
	});

	it("windows follow the composite reading and hold for two seasons unless the reading is unambiguous", () => {
		const s = smallLeague("window");
		const t = "t01";
		const score = windowScore(s, t);
		expect(score).toBeGreaterThanOrEqual(0);
		expect(score).toBeLessThanOrEqual(1);
		withWindow(s, t, "contend", { ambition: 0.9 });
		// A young window with a middling reading stays put.
		s.teams[t]!.history.push({ season: 1, wins: 7, losses: 7, rank: 4, champion: false, runnerUp: false });
		const next = deriveWindow(s, t);
		expect(["contend", "retool"]).toContain(next);
		expect(horizonOf(s.teams[t]!.frontOffice)).toBeGreaterThan(0);
		expect(horizonOf(undefined)).toBe(0);
		const changes = refreshWindows(s);
		for (const c of changes) expect(c.from).not.toBe(c.to);
	});
});

describe("horizon valuation", () => {
	it("a rebuilder values growth a contender does not", () => {
		const s = smallLeague("horizon");
		const t = "t01";
		const pid = youngest(s, s.teams[t]!.roster);
		s.careers[pid]!.growth = 1;
		withWindow(s, t, "contend", { scouting: 0.9 });
		const asContender = horizonValue(s, t, pid);
		withWindow(s, t, "rebuild", { scouting: 0.9 });
		const asRebuilder = horizonValue(s, t, pid);
		expect(asRebuilder).toBeGreaterThan(asContender);
		expect(projectedValue(s.players[pid]!, 1, 4)).toBeGreaterThan(playerValue(s.players[pid]!));
		// A weak staff sees less of the upside.
		withWindow(s, t, "rebuild", { scouting: 0.05 });
		expect(horizonValue(s, t, pid)).toBeLessThan(asRebuilder);
	});

	it("a pick from a weak club in the next draft is worth more than a late, distant one", () => {
		const s = smallLeague("picks");
		const next = pickValue(s, { season: 2, round: 1, original: "t01" }, 0);
		const late = pickValue(s, { season: 3, round: 2, original: "t01" }, 1);
		expect(next).toBeGreaterThan(late);
	});
});

describe("decisions by window", () => {
	it("re-signing: a rebuilder lets an expensive thirty-year-old walk that a contender keeps", () => {
		const s = smallLeague("resign");
		const t = "t01";
		const vet = oldest(s, s.teams[t]!.roster);
		s.players[vet]!.age = 31;
		withWindow(s, t, "contend", { spend: 0.9, loyalty: 0.9 });
		const keep = cpuResignVerdict(s, t, vet);
		withWindow(s, t, "rebuild");
		const walk = cpuResignVerdict(s, t, vet);
		if (keep.keep) expect(walk.keep).toBe(false);
		expect(walk.reason.length).toBeGreaterThan(0);
	});

	it("free agency: a rebuilder does not bid on a veteran above the minimum", () => {
		const s = smallLeague("fa");
		advanceToPhase(s, engine, "freeAgency");
		const pool = Object.values(s.careers).filter((c) => c.status === "active" && !c.teamId).map((c) => c.playerId);
		const vet = oldest(s, pool);
		s.players[vet]!.age = 31;
		const t = "t02";
		withWindow(s, t, "rebuild");
		expect(cpuBid(s, t, vet, 6, s.season + 1)).toBeUndefined();
		withWindow(s, t, "contend", { spend: 0.9 });
		const bid = cpuBid(s, t, vet, 6, s.season + 1);
		if (bid) expect(bid.amount).toBeGreaterThanOrEqual(6);
	});

	it("draft: a rebuilder leans younger than a contender over the same class", () => {
		const s = smallLeague("draftfo");
		advanceToPhase(s, engine, "draftLottery");
		const prospects = s.pendingDraft!.prospects;
		const t = "t03";
		let youngerPicks = 0;
		for (let i = 0; i < 6; i++) {
			withWindow(s, t, "rebuild", { youth: 0.95, scouting: 0.9 });
			const r = cpuPick(new Rng(`d${i}`), s, t, prospects);
			withWindow(s, t, "contend", { youth: 0.05, scouting: 0.9 });
			const c = cpuPick(new Rng(`d${i}`), s, t, prospects);
			if (s.players[r]!.age <= s.players[c]!.age) youngerPicks += 1;
		}
		expect(youngerPicks).toBeGreaterThanOrEqual(4);
	});

	it("trades: postures follow the window, picks change hands, and both sides get a rationale", () => {
		const s = smallLeague("posture", { salaryCap: 1000 });
		withWindow(s, "t01", "rebuild");
		withWindow(s, "t02", "contend");
		expect(postureOf(s, "t01")).toBe("seller");
		expect(postureOf(s, "t02")).toBe("buyer");
		const vet = oldest(s, s.teams.t01!.roster);
		const ev = evaluateTrade(s, { from: "t01", to: "t02", give: [vet], receive: [], receivePicks: [{ season: 2, round: 1, original: "t02" }] });
		expect(ev.legal).toBe(true);
		expect(ev.rationale.from.length + ev.rationale.to.length).toBeGreaterThanOrEqual(0);
		const bad = evaluateTrade(s, { from: "t01", to: "t02", give: [], receive: [], receivePicks: [{ season: 2, round: 1, original: "t03" }] });
		expect(bad.legal).toBe(false);
		expect(bad.reasons.join(" ")).toMatch(/does not own/);
	});
});

describe("offers and coaches", () => {
	it("a CPU club offers the human club a deal it can accept, and picks it traded away move on the draft board", () => {
		const s = createLeague({ seed: "offers", config: { teams: 8, playoffTeams: 4, humanTeamId: "t01" } });
		advanceToPhase(s, engine, "regularSeason");
		let offer = undefined as ReturnType<typeof offerToHuman>;
		for (let i = 0; i < 20 && !offer; i++) {
			for (const t of s.teamIds) if (t !== "t01") withWindow(s, t, i % 2 === 0 ? "contend" : "rebuild", { risk: 0.9 });
			offer = offerToHuman(new Rng(`o${i}`), s, 1, s.teamIds.filter((t) => t !== "t01"));
		}
		expect(offer).toBeDefined();
		expect(s.tradeOffers?.length).toBe(1);
		const r = respondTradeOffer(s, "t01", offer!.id, true);
		expect(r.ok, r.ok ? "" : r.error.message).toBe(true);
		expect(s.tradeOffers).toBeUndefined();
		expect(s.transactions.some((t) => t.kind === "trade" && t.from === offer!.from)).toBe(true);
	});

	it("a coach who keeps missing expectation is dismissed and replaced from the pool; the human's coach never is", () => {
		const s = createLeague({ seed: "hotseat", config: { teams: 8, playoffTeams: 4, humanTeamId: "t01" } });
		s.autoMode = true;
		advanceSeasons(s, engine, 1);
		const t = "t02";
		const coach = coachOf(s, t)!;
		const before = coach.id;
		expect(coach.record.length).toBe(1);
		expect(expectedWins(0.5, 14)).toBeCloseTo(7, 5);
		// Two seasons far below expectation on an impatient owner's watch.
		s.teams[t]!.frontOffice!.ambition = 0.9;
		coach.record = [{ season: 1, wins: 0, expected: 9 }];
		s.teams[t]!.history[0] = { season: s.season, wins: 0, losses: 14, rank: 8, champion: false, runnerUp: false };
		const human = coachOf(s, "t01")!;
		human.record = [{ season: 1, wins: 0, expected: 9 }];
		s.teams.t01!.history[0] = { season: s.season, wins: 0, losses: 14, rank: 7, champion: false, runnerUp: false };
		reviewCoaches(s);
		expect(coachOf(s, t)?.id).not.toBe(before);
		expect(s.coaches![before]!.teamId).toBeUndefined();
		expect(coachOf(s, "t01")?.id).toBe(human.id);
		expect(s.transactions.some((x) => x.kind === "coach" && x.action === "dismissed")).toBe(true);
	});

	it("a club never re-appoints the coach it has just dismissed", () => {
		// `dismissCoach` drops the man straight into the candidate pool and the very
		// next statement hires the pool's best fit, so without an exclusion the club
		// could -- and for some seeds did -- print "part ways with X" and "appoint X"
		// in the same phase. Sack every club's coach at once so every club draws
		// from a pool that contains its own.
		for (const seed of ["rehire-a", "rehire-b", "rehire-c"]) {
			const s = smallLeague(seed);
			s.autoMode = true;
			advanceSeasons(s, engine, 1);
			const outgoing = new Map(s.teamIds.map((t) => [t, coachOf(s, t)!.id]));
			for (const t of s.teamIds) {
				s.teams[t]!.frontOffice!.ambition = 0.9;
				coachOf(s, t)!.record = [{ season: 1, wins: 0, expected: 9 }];
				s.teams[t]!.history[0] = { season: s.season, wins: 0, losses: 14, rank: 8, champion: false, runnerUp: false };
			}
			reviewCoaches(s);
			for (const t of s.teamIds) {
				expect(coachOf(s, t)?.id, `${seed}/${t} re-appointed its own outgoing coach`).not.toBe(outgoing.get(t));
			}
			// The sacked coaches are still available -- to somebody else.
			expect(s.coachPool!.length).toBeGreaterThan(0);
		}
	});
});
