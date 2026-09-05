import { describe, expect, it } from "vitest";
import type { MatchEvent, TurnLine } from "../engine/events";
import { resolveRuleset } from "../engine/ruleset";
import { emptyZoneSeconds } from "../geometry/zones";
import { coneConversion, edgeRatio, ppr, spoutRetention } from "./derived";
import { foldEvents, type FoldContext } from "./fold";

const ctx: FoldContext = {
	home: { teamId: "H", roster: ["h1", "h2", "h3", "h4", "h5", "h6", "h7", "h8"], starters: ["h1", "h2", "h3", "h4", "h5", "h6", "h7"] },
	away: { teamId: "A", roster: ["a1", "a2", "a3", "a4", "a5", "a6", "a7"], starters: ["a1", "a2", "a3", "a4", "a5", "a6", "a7"] },
	ruleset: resolveRuleset(),
};

const line = (over: Partial<TurnLine> = {}): TurnLine => ({
	secondsPlayed: 900,
	secondsAsWarden: 0,
	distanceM: 1000,
	wardenOrbitDeg: 0,
	zoneSec: emptyZoneSeconds(),
	wardenOnAxisShotsFaced: 0,
	wardenOnAxisBlocks: 0,
	...over,
});

const hdr = (t: number, score: [number, number], heading = 0): { t: number; turn: 1; clock: number; heading: number; score: [number, number] } => ({
	t,
	turn: 1,
	clock: 900 - t,
	heading,
	score,
});

const attempt = { radiusM: 10, radiusBin: 10, offsetDeg: 12, offsetBin: 10, inCone: true, kicked: false } as const;

describe("foldEvents", () => {
	const events: MatchEvent[] = [
		{ ...hdr(0, [0, 0]), kind: "turnStart", direction: "cw", durationSec: 900 },
		{ ...hdr(0, [0, 0]), kind: "spin", spoutHeading: 180 },
		{ ...hdr(2, [0, 0]), kind: "spout", side: "home", player: "h6", contested: false, secondsLipToFirstTouch: 1.2, afterScoreBy: "away" },
		{ ...hdr(5, [0, 0]), kind: "pass", side: "home", from: "h6", to: "h4", distanceM: 8, complete: true },
		{ ...hdr(20, [2, 0], 120), kind: "score", side: "home", player: "h4", value: 2, points: 2, headingAtEntry: 120, deflected: false, assist: "h6", ...attempt },
		{ ...hdr(22, [2, 0], 132), kind: "spout", side: "away", player: "a6", contested: true, secondsLipToFirstTouch: 0.8, afterScoreBy: "home" },
		{ ...hdr(40, [2, 0], 240), kind: "shot", side: "away", player: "a4", value: 2, outcome: "blocked_warden", blocker: "h1", ...attempt, offsetDeg: -8, offsetBin: -10 },
		{ ...hdr(45, [2, 0], 270), kind: "turnover", side: "away", player: "a4", cause: "strip", by: "h2" },
		{ ...hdr(50, [2, 0], 300), kind: "foul", side: "away", offender: "a2", victim: "h2", class: "major", type: "holding", inCone: true, sanction: "stillShotExclusion" },
		{ ...hdr(50, [2, 0], 300), kind: "exclusionStart", side: "away", player: "a2", untilT: 170 },
		{ ...hdr(50, [3, 0], 300), kind: "stillShot", side: "home", shooter: "h4", made: true, context: "major", bearing: 300 },
		{ ...hdr(50, [3, 0], 300), kind: "score", side: "home", player: "h4", value: 1, points: 1, headingAtEntry: 300, deflected: false, ...attempt, radiusM: 8, radiusBin: 8, offsetDeg: 0, offsetBin: 0 },
		{ ...hdr(52, [3, 0], 312), kind: "spout", side: "home", player: "h6", contested: false, secondsLipToFirstTouch: 1.5, afterScoreBy: "home" },
		{ ...hdr(900, [3, 0], 0), kind: "turnEnd", lines: { h1: line({ secondsAsWarden: 900, wardenOrbitDeg: 3600, wardenOnAxisShotsFaced: 1, wardenOnAxisBlocks: 1 }), h4: line(), a2: line({ secondsPlayed: 780 }) } },
		{ ...hdr(900, [3, 0], 0), kind: "matchEnd", winner: "home", method: "regulation" },
	];
	const stats = foldEvents(events, ctx);
	const h4 = stats.players.find((p) => p.playerId === "h4")!;
	const h1 = stats.players.find((p) => p.playerId === "h1")!;

	it("credits scores, values and assists", () => {
		expect(stats.home.points).toBe(3);
		expect(stats.home.scores2).toBe(1);
		expect(stats.home.scores1).toBe(1);
		expect(h4.points).toBe(3);
		expect(h4.shots).toBe(2);
		expect(stats.players.find((p) => p.playerId === "h6")!.assists).toBe(1);
		expect(h4.stillShotMade).toBe(1);
	});

	it("credits misses, blocks, turnovers and fouls", () => {
		expect(stats.away.shots).toBe(1);
		expect(stats.away.missesBy.blocked_warden).toBe(1);
		expect(h1.blocksAsWarden).toBe(1);
		expect(stats.home.strips).toBe(1);
		expect(stats.away.turnoversBy.strip).toBe(1);
		expect(stats.away.foulsMajor).toBe(1);
		expect(stats.away.foulsInCone).toBe(1);
		expect(stats.away.exclusions).toBe(1);
	});

	it("tracks spouts, possessions and revolutions", () => {
		expect(stats.home.ownScores).toBe(2);
		expect(stats.home.ownSpoutsCollected).toBe(1);
		expect(stats.away.oppSpoutsCollected).toBe(1);
		expect(stats.home.oppSpoutsCollected).toBe(1);
		expect(spoutRetention(stats.home)).toBe(0.5);
		expect(stats.home.possessions).toBe(3);
		expect(stats.away.possessions).toBe(1);
		// Home possession 2 -> 20 s: 18 s * 6 deg/s = 108 deg = 0.3 rev; home 2 (strip 45 -> foul 50 -> score 50) and 52 -> 900.
		expect(stats.home.possessionRevolutions).toBeCloseTo((18 + 5 + 848) * 6 / 360, 6);
		expect(ppr(stats.home)).toBeCloseTo(3 / stats.home.possessionRevolutions, 9);
	});

	it("folds the Turn snapshot and derived ratios", () => {
		expect(h1.secondsAsWarden).toBe(900);
		expect(h1.wardenOrbitDeg).toBe(3600);
		expect(stats.home.wardenOrbitDegByTurn[0]).toBe(3600);
		expect(h4.minutes).toBe(15);
		expect(coneConversion(stats.home)).toBe(1);
		expect(edgeRatio(stats.home)).toBeNull();
		expect(stats.home.pointsByTurn[0]).toBe(3);
		expect(stats.home.biggestLead).toBe(3);
		expect(h4.plusMinus).toBe(3);
		expect(stats.players.find((p) => p.playerId === "a2")!.plusMinus).toBe(-2);
	});
});
