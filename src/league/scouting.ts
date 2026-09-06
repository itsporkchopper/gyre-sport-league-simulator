/**
 * League-level scouting: an opponent's tendencies read from its box scores.
 *
 * The engine's adaptive plan reads the opponent's attributes through noise;
 * it never knew what the opponent had actually been doing. This folds the
 * last few box scores of a club into a `ScoutingReport` (two-point share,
 * press rate, shelf and leading-edge shares, pace) that travels through the
 * seam as `coach.scouting`. RNG-free; a club with no matches yet reports
 * nothing and the plan falls back to the attribute read alone.
 */

import type { ScoutingReport } from "../tactics/coach";
import { ATTACK_PLAYS, DEFENCE_PLAYS, type AttackPlayId, type DefencePlayId } from "../tactics/playbook";
import type { PlayerStatLine, TeamStatLine } from "../stats/types";
import { boxScore, recentFor } from "./queries";
import type { LeagueState, MatchBox } from "./types";

export const SCOUT_MATCHES = 6;
/** Matches a staff of quality `scouting` (0..1) reads: three for a poor one, eight for the best. */
export const scoutMatchesFor = (scouting: number): number => 3 + Math.round(5 * Math.max(0, Math.min(1, scouting)));
/** Shooters and markers named in a report. */
export const SCOUT_TOP_N = 3;

const lineOf = (state: LeagueState, fixtureId: string, teamId: string): TeamStatLine | undefined => {
	const box = boxScore(state, fixtureId);
	if (!box) return undefined;
	return box.home === teamId ? box.homeLine : box.away === teamId ? box.awayLine : undefined;
};

/** Mean possessions per team per match across every box this season, or the prior. */
const leaguePace = (state: LeagueState): number => {
	const boxes = Object.values(state.active?.boxScores ?? {});
	if (boxes.length === 0) return 0;
	let sum = 0;
	for (const b of boxes) sum += (b.homeLine.possessions + b.awayLine.possessions) / 2;
	return sum / boxes.length;
};

const playersOf = (box: MatchBox, teamId: string): PlayerStatLine[] => box.players.filter((p) => p.side === (box.home === teamId ? "home" : "away"));

export const scoutingReportOf = (state: LeagueState, teamId: string, matches = SCOUT_MATCHES): ScoutingReport | undefined => {
	const recent = recentFor(state, teamId, matches);
	const boxes = recent.map((b) => boxScore(state, b.fixtureId)).filter((b): b is MatchBox => !!b);
	const lines = boxes.map((b) => (b.home === teamId ? b.homeLine : b.awayLine)).filter((l): l is TeamStatLine => !!l);
	if (lines.length === 0) return undefined;
	let shots = 0;
	let shots2 = 0;
	let leading = 0;
	let contested = 0;
	let oppScores = 0;
	let possessions = 0;
	let ownScores = 0;
	let ownSpouts = 0;
	let foulsInCone = 0;
	let orbitDeg = 0;
	let turns = 0;
	let axisFaced = 0;
	let axisBlocks = 0;
	const plays: Record<AttackPlayId, number> = { meet: 0, trail: 0, doubleShelf: 0, wallAndGo: 0, bandSwitchAttack: 0 };
	const sets: Record<DefencePlayId, number> = { axisDefence: 0, edgeShade: 0, spoutPress: 0 };
	for (const l of lines) {
		shots += l.shots;
		shots2 += l.shots2;
		leading += l.shotsLeading;
		contested += l.spoutsContested;
		oppScores += l.oppScores;
		possessions += l.possessions;
		ownScores += l.ownScores;
		ownSpouts += l.ownSpoutsCollected;
		foulsInCone += l.foulsInCone;
		for (const d of l.wardenOrbitDegByTurn) {
			orbitDeg += d;
			turns += 1;
		}
		axisFaced += l.wardenOnAxisShotsFaced;
		axisBlocks += l.wardenOnAxisBlocks;
		for (const p of ATTACK_PLAYS) plays[p] += l.playsCalled[p];
		for (const s of DEFENCE_PLAYS) sets[s] += l.setsCalled[s];
	}
	// Per-player tendencies: the shooters who shoot most and the markers who foul in the cone.
	const shooters = new Map<string, { shots: number; shots2: number; leading: number; scores: number }>();
	const markers = new Map<string, number>();
	for (const box of boxes) {
		for (const p of playersOf(box, teamId)) {
			const s = shooters.get(p.playerId) ?? { shots: 0, shots2: 0, leading: 0, scores: 0 };
			s.shots += p.shots;
			s.shots2 += p.shots2;
			s.leading += p.shotsLeading;
			s.scores += p.scores;
			shooters.set(p.playerId, s);
			if (p.foulsInCone > 0) markers.set(p.playerId, (markers.get(p.playerId) ?? 0) + p.foulsInCone);
		}
	}
	const pace = leaguePace(state);
	const r2 = (x: number): number => Math.round(x * 100) / 100;
	const totalPlays = Object.values(plays).reduce((a, b) => a + b, 0);
	const totalSets = Object.values(sets).reduce((a, b) => a + b, 0);
	const report: ScoutingReport = {
		matches: lines.length,
		twoShare: r2(shots > 0 ? shots2 / shots : 0.5),
		pressRate: r2(oppScores > 0 ? Math.min(1, contested / oppScores) : 0),
		shelfShare: r2(shots > 0 ? shots2 / shots : 0.5),
		leadingShare: r2(shots > 0 ? leading / shots : 0.5),
		pace: r2(pace > 0 ? possessions / lines.length / pace : 1),
		coneFoulRate: r2(foulsInCone / lines.length),
	};
	if (ownScores > 0) report.spoutRetention = r2(ownSpouts / ownScores);
	if (turns > 0) report.warden = { orbitPerTurn: r2(orbitDeg / turns / 360), blockRate: r2(axisFaced > 0 ? axisBlocks / axisFaced : 0) };
	if (totalPlays > 0) {
		report.plays = {};
		for (const p of ATTACK_PLAYS) if (plays[p] > 0) report.plays[p] = r2(plays[p] / totalPlays);
	}
	if (totalSets > 0) {
		report.sets = {};
		for (const s of DEFENCE_PLAYS) if (sets[s] > 0) report.sets[s] = r2(sets[s] / totalSets);
	}
	const top = [...shooters.entries()].filter(([, s]) => s.shots > 0).sort((a, b) => b[1].shots - a[1].shots || (a[0] < b[0] ? -1 : 1)).slice(0, SCOUT_TOP_N);
	if (top.length > 0) {
		report.players = top.map(([id, s]) => ({ id, shots: s.shots, twoShare: r2(s.shots2 / s.shots), leadingShare: r2(s.leading / s.shots), heat: r2(Math.max(-1, Math.min(1, (2 * s.scores - s.shots) / s.shots))) }));
	}
	const worst = [...markers.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, SCOUT_TOP_N);
	if (worst.length > 0) report.markers = worst.map(([id, fouls]) => ({ id, foulsInCone: fouls }));
	return report;
};
