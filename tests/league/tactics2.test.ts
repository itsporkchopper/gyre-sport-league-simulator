import { describe, expect, it } from "vitest";
import { coachOf } from "../../src/league/coaches";
import { advanceToPhase } from "../../src/league/engine";
import { familiarity, learnPlaybooks, LEARN_MIN_POSS } from "../../src/league/learning";
import { intelPriorOf, recordTacticalMemory, tacticalMemoryOf } from "../../src/league/memory";
import { prepareFixture } from "../../src/league/request";
import { scoutMatchesFor, scoutingReportOf } from "../../src/league/scouting";
import type { LeagueState, MatchBox } from "../../src/league/types";
import { emptyPlayerLine, emptyTeamLine } from "../../src/stats/fold";
import { engine, smallLeague } from "./helpers";

/** A synthetic box between two clubs with the tallies the tests care about. */
const syntheticBox = (state: LeagueState, home: string, away: string, matchday: number, tweak: (box: MatchBox) => void): MatchBox => {
	const hl = emptyTeamLine("home", home);
	const al = emptyTeamLine("away", away);
	const players = [...state.teams[home]!.roster.slice(0, 7).map((id) => emptyPlayerLine(id, "home", true)), ...state.teams[away]!.roster.slice(0, 7).map((id) => emptyPlayerLine(id, "away", true))];
	const box: MatchBox = {
		fixtureId: `syn:${home}:${away}:${matchday}`,
		season: state.season,
		matchday,
		stage: "regular",
		home,
		away,
		score: { home: 12, away: 10 },
		winner: "home",
		method: "regulation",
		byTurn: [],
		durationSec: 2700,
		engine: "synthetic",
		engineVersion: "0",
		rngState: [1, 2, 3, 4],
		homeLine: hl,
		awayLine: al,
		players,
		lineups: { home: { slots: {} as never, bench: [] }, away: { slots: {} as never, bench: [] } },
	};
	tweak(box);
	return box;
};

const inSeason = (seed: string): LeagueState => {
	const s = smallLeague(seed);
	advanceToPhase(s, engine, "regularSeason");
	return s;
};

describe("scouting 2", () => {
	it("sample depth follows the reading staff's quality", () => {
		expect(scoutMatchesFor(0)).toBe(3);
		expect(scoutMatchesFor(0.4)).toBe(5);
		expect(scoutMatchesFor(1)).toBe(8);
	});

	it("reports the top shooters, the foul-prone markers, the Warden, the play mix and Spout retention", () => {
		const s = inSeason("scout2");
		const [a, b] = [s.teamIds[0]!, s.teamIds[1]!];
		const shooter = s.teams[b]!.roster[3]!;
		const fouler = s.teams[b]!.roster[1]!;
		const box = syntheticBox(s, a, b, 1, (box) => {
			const line = box.awayLine;
			line.playsCalled.meet = 6;
			line.playsCalled.doubleShelf = 4;
			line.setsCalled.spoutPress = 5;
			line.setsCalled.axisDefence = 5;
			line.ownScores = 10;
			line.ownSpoutsCollected = 3;
			line.foulsInCone = 2;
			line.possessions = 40;
			line.wardenOrbitDegByTurn = [3600, 3600, 3600];
			line.wardenOnAxisShotsFaced = 10;
			line.wardenOnAxisBlocks = 4;
			const p = box.players.find((x) => x.playerId === shooter)!;
			p.shots = 9;
			p.shots2 = 6;
			p.shotsLeading = 7;
			p.scores = 4;
			box.players.find((x) => x.playerId === fouler)!.foulsInCone = 2;
		});
		s.active!.boxScores[box.fixtureId] = box;
		const report = scoutingReportOf(s, b)!;
		expect(report.matches).toBe(1);
		expect(report.players?.[0]).toMatchObject({ id: shooter, shots: 9 });
		expect(report.players?.[0]?.twoShare).toBeCloseTo(6 / 9, 2);
		expect(report.players?.[0]?.leadingShare).toBeCloseTo(7 / 9, 2);
		expect(report.markers?.[0]).toMatchObject({ id: fouler, foulsInCone: 2 });
		expect(report.plays?.meet).toBeCloseTo(0.6, 6);
		expect(report.sets?.spoutPress).toBeCloseTo(0.5, 6);
		expect(report.spoutRetention).toBeCloseTo(0.3, 6);
		expect(report.warden?.orbitPerTurn).toBeCloseTo(10, 6);
		expect(report.warden?.blockRate).toBeCloseTo(0.4, 6);
		expect(report.coneFoulRate).toBeCloseTo(2, 6);
	});

	it("a club with no boxes reports nothing, as before", () => {
		const s = inSeason("scout2b");
		expect(scoutingReportOf(s, s.teamIds[0]!)).toBeUndefined();
	});
});

describe("head-to-head memory", () => {
	it("folds a box into both clubs' memory of each other and seeds a prior scaled by adaptability", () => {
		const s = inSeason("memory");
		const [a, b] = [s.teamIds[0]!, s.teamIds[1]!];
		const box = syntheticBox(s, a, b, 1, (box) => {
			box.homeLine.playsCalled.meet = 10;
			box.homeLine.pointsByPlay.meet = 12;
			box.homeLine.setsCalled.spoutPress = 8;
			box.homeLine.pointsConcededBySet.spoutPress = 4;
		});
		recordTacticalMemory(s, box);
		const mine = tacticalMemoryOf(s, a, b)!;
		expect(mine.ppr.meet).toEqual({ pts: 12, poss: 10 });
		expect(mine.conceded.spoutPress).toEqual({ pts: 4, poss: 8 });
		expect(tacticalMemoryOf(s, b, a)?.ppr).toEqual({});
		expect(tacticalMemoryOf(s, a, s.teamIds[2]!)).toBeUndefined();
		const prior = intelPriorOf(mine, 50)!;
		expect(prior.weight).toBe(2);
		expect(intelPriorOf(mine, 100)!.weight).toBe(4);
		// A second box accumulates.
		recordTacticalMemory(s, syntheticBox(s, b, a, 2, (box) => { box.awayLine.playsCalled.meet = 5; box.awayLine.pointsByPlay.meet = 3; }));
		expect(tacticalMemoryOf(s, a, b)!.ppr.meet).toEqual({ pts: 15, poss: 15 });
	});

	it("is forgotten when the season changes and travels through the match request", () => {
		const s = inSeason("memory2");
		const [a, b] = [s.teamIds[0]!, s.teamIds[1]!];
		recordTacticalMemory(s, syntheticBox(s, a, b, 1, (box) => { box.homeLine.playsCalled.trail = 4; box.homeLine.pointsByPlay.trail = 8; }));
		const fixture = s.active!.fixtures.find((f) => (f.home === a && f.away === b) || (f.home === b && f.away === a))!;
		const prepared = prepareFixture(s, fixture, "regular");
		const side = fixture.home === a ? prepared.request.home : prepared.request.away;
		expect(side.coach?.memory?.ppr.trail).toEqual({ pts: 8, poss: 4 });
		s.season += 1;
		expect(tacticalMemoryOf(s, a, b)).toBeUndefined();
	});
});

describe("familiarity and the learning coach", () => {
	it("a new coach's system is only part installed", () => {
		expect(familiarity(0)).toBeCloseTo(0.6, 6);
		expect(familiarity(1)).toBeCloseTo(0.8, 6);
		expect(familiarity(2)).toBe(1);
		expect(familiarity(5)).toBe(1);
		const s = inSeason("familiar");
		const a = s.teamIds[0]!;
		const coach = coachOf(s, a)!;
		const fixture = s.active!.fixtures.find((f) => f.home === a || f.away === a)!;
		const prepared = prepareFixture(s, fixture, "regular");
		const side = fixture.home === a ? prepared.request.home : prepared.request.away;
		expect(side.coach?.identity.imprint).toBeCloseTo(coach.imprint * familiarity(s.season - coach.hired), 6);
	});

	it("moves the playbook toward what out-produced the anchor, inside the clamps, on its own fork", () => {
		const s = inSeason("learn");
		const [a, b] = [s.teamIds[0]!, s.teamIds[1]!];
		const coach = coachOf(s, a)!;
		coach.adaptability = 80;
		const before = { ...coach.playbook };
		for (let m = 1; m <= 4; m++) {
			s.active!.boxScores[`l${m}`] = syntheticBox(s, a, b, m, (box) => {
				box.homeLine.playsCalled.meet = LEARN_MIN_POSS / 2;
				box.homeLine.pointsByPlay.meet = LEARN_MIN_POSS;
				box.homeLine.playsCalled.trail = LEARN_MIN_POSS / 2;
				box.homeLine.pointsByPlay.trail = 2;
				box.homeLine.setsCalled.spoutPress = LEARN_MIN_POSS / 2;
				box.homeLine.pointsConcededBySet.spoutPress = LEARN_MIN_POSS;
			});
		}
		const twin = structuredClone(s);
		learnPlaybooks(s);
		learnPlaybooks(twin);
		const after = coachOf(s, a)!.playbook;
		expect(after.meet ?? 1).toBeGreaterThan(before.meet ?? 1);
		expect(after.trail ?? 1).toBeLessThan(before.trail ?? 1);
		expect(after.spoutPress ?? 1).toBeLessThan(before.spoutPress ?? 1);
		for (const v of Object.values(after)) {
			expect(v).toBeGreaterThanOrEqual(0.6);
			expect(v).toBeLessThanOrEqual(1.6);
		}
		expect(after).toEqual(coachOf(twin, a)!.playbook);
		// A club with too few possessions learns nothing.
		expect(coachOf(s, s.teamIds[3]!)!.playbook).toEqual(coachOf(twin, s.teamIds[3]!)!.playbook);
	});
});
