import { describe, expect, it } from "vitest";
import { emptyPlayerLine, emptyTeamLine } from "./fold";
import {
	REGULATION_SEC,
	RATE_FLOOR_SEC,
	derivePlayer,
	derivePlayers,
	deriveTeam,
	perFullMatch,
	pointsPerPossession,
	possessionsPerTurn,
	secondsPerPossession,
	shotsPerPossession,
	turnoverRate,
	usageRate,
} from "./derived";
import type { PlayerStatLine, TeamStatLine } from "./types";

const team = (over: Partial<TeamStatLine> = {}): TeamStatLine => ({ ...emptyTeamLine("home", "H"), ...over });
const player = (over: Partial<PlayerStatLine> = {}): PlayerStatLine => ({ ...emptyPlayerLine("h1", "home", true), ...over });

describe("per-possession team rates", () => {
	it("divide pace out of the counting stats", () => {
		const t = team({ points: 84, shots: 70, turnovers: 12, possessions: 120, possessionSec: 1800, pointsByTurn: [28, 28, 28] });
		expect(pointsPerPossession(t)).toBeCloseTo(0.7, 6);
		expect(shotsPerPossession(t)).toBeCloseTo(70 / 120, 6);
		expect(turnoverRate(t)).toBeCloseTo(0.1, 6);
		expect(secondsPerPossession(t)).toBeCloseTo(15, 6);
		expect(possessionsPerTurn(t)).toBeCloseTo(40, 6);
	});

	it("report null rather than a false zero when the club had no possessions", () => {
		const d = deriveTeam(team({ points: 0 }));
		expect(d.pointsPerPossession).toBeNull();
		expect(d.turnoverRate).toBeNull();
		expect(d.possessionsPerTurn).toBeNull();
	});
});

describe("player rates", () => {
	it("scale a count to a full regulation match of exposure", () => {
		expect(perFullMatch(10, REGULATION_SEC)).toBeCloseTo(10, 6);
		expect(perFullMatch(10, REGULATION_SEC / 2)).toBeCloseTo(20, 6);
	});

	it("refuse a rate below the exposure floor rather than extrapolating from a sliver", () => {
		expect(perFullMatch(1, RATE_FLOOR_SEC - 1)).toBeNull();
		expect(perFullMatch(1, RATE_FLOOR_SEC)).toBeCloseTo(REGULATION_SEC / RATE_FLOOR_SEC, 6);
	});

	it("compare a reserve and a starter on the same yardstick", () => {
		const starter = player({ playerId: "h1", secondsPlayed: REGULATION_SEC, points: 20, shots: 18 });
		const reserve = player({ playerId: "h2", secondsPlayed: REGULATION_SEC / 3, points: 9, shots: 8 });
		const a = derivePlayer(starter);
		const b = derivePlayer(reserve);
		expect(a.pointsPer).toBeCloseTo(20, 6);
		expect(b.pointsPer).toBeCloseTo(27, 6);
		expect(b.pointsPer!).toBeGreaterThan(a.pointsPer!);
	});

	it("measure usage against the possessions the player was on for, not the club's total", () => {
		const p = player({ secondsPlayed: 900, shots: 12, turnovers: 3 });
		const ctx = { possessions: 120, sideSecondsPlayed: 900 * 7 };
		// The player was on for a seventh of the side's playing time: 120/7 possessions.
		expect(usageRate(p, ctx)).toBeCloseTo(15 / (120 / 7), 6);
	});

	it("give every line in a match its own side's context", () => {
		const players = [
			player({ playerId: "h1", side: "home", secondsPlayed: 900, shots: 10 }),
			player({ playerId: "a1", side: "away", secondsPlayed: 900, shots: 10 }),
		];
		const out = derivePlayers({ home: team({ possessions: 100 }), away: { ...team({ possessions: 50 }), side: "away", teamId: "A" }, players });
		expect(out.h1!.usageRate).toBeCloseTo(10 / 100, 6);
		expect(out.a1!.usageRate).toBeCloseTo(10 / 50, 6);
	});

	it("report the share of the match a player wore the bands", () => {
		expect(derivePlayer(player({ secondsPlayed: 1800, secondsAsWarden: 900 })).wardenShare).toBeCloseTo(0.5, 6);
	});
});
