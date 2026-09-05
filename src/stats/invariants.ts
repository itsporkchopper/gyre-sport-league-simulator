/**
 * Conservation invariants over a result. Returns human-readable violations;
 * an empty array is a pass. These are the checks that catch a stat counted
 * twice, a score without a stat, or a Turn that did not end on time.
 */

import type { MatchEvent } from "../engine/events";
import type { MatchResult } from "../engine/types";
import type { MatchStats, PlayerStatLine, TeamStatLine } from "./types";

const sum = (xs: readonly number[]): number => xs.reduce((s, x) => s + x, 0);
const near = (a: number, b: number, eps = 1e-6): boolean => Math.abs(a - b) <= eps;

const missTotal = (l: TeamStatLine | PlayerStatLine): number => sum(Object.values(l.missesBy));

export const checkConservation = (result: MatchResult, refold?: MatchStats, insidePoints = 1, outsidePoints = 2): string[] => {
	const v: string[] = [];
	const { home, away, players, events } = result;
	const sides = [home, away] as const;
	for (const t of sides) {
		const ps = players.filter((p) => p.side === t.side);
		if (t.points !== result.score[t.side]) v.push(`${t.side}: team points ${t.points} != score ${result.score[t.side]}`);
		if (t.points !== sum(ps.map((p) => p.points))) v.push(`${t.side}: team points != sum of player points`);
		if (!near(t.points, sum(t.pointsByTurn))) v.push(`${t.side}: team points != sum by Turn`);
		if (!near(t.points, sum(result.byTurn.map((b) => b[t.side])))) v.push(`${t.side}: team points != sum of byTurn`);
		// Makes are by nominal value; a deflected two (4.4) is worth one, so points sit between the two bounds.
		if (t.points > insidePoints * t.scores1 + outsidePoints * t.scores2 || t.points < insidePoints * (t.scores1 + t.scores2))
			v.push(`${t.side}: points ${t.points} outside [${insidePoints}*${t.scores1 + t.scores2}, ${insidePoints}*${t.scores1} + ${outsidePoints}*${t.scores2}]`);
		if (t.shots !== t.scores + missTotal(t)) v.push(`${t.side}: shots ${t.shots} != scores ${t.scores} + misses ${missTotal(t)}`);
		if (t.shots !== t.shots1 + t.shots2) v.push(`${t.side}: shots != shots1 + shots2`);
		if (t.shotsInCone < t.scoresInCone) v.push(`${t.side}: scoresInCone > shotsInCone`);
		if (t.shotsLeading + t.shotsTrailing !== t.shots) v.push(`${t.side}: leading + trailing != shots`);
		if (t.foulsMinor + t.foulsMajor !== t.fouls) v.push(`${t.side}: minor + major != fouls`);
		if (t.turnovers !== sum(Object.values(t.turnoversBy))) v.push(`${t.side}: turnovers != sum by cause`);
		if (t.ownScores !== t.scores) v.push(`${t.side}: ownScores != scores`);
		if (t.ownSpoutsCollected > t.ownScores) v.push(`${t.side}: ownSpoutsCollected > ownScores`);
		for (const p of ps) {
			if (p.shots !== p.scores + missTotal(p)) v.push(`${p.playerId}: shots != scores + misses`);
			if (p.foulsMajor >= 2 && !p.dismissed) v.push(`${p.playerId}: two majors without dismissal`);
			if (p.scores1 > p.shots1 || p.scores2 > p.shots2) v.push(`${p.playerId}: more makes than attempts`);
		}
	}
	if (home.oppScores !== away.scores || away.oppScores !== home.scores) v.push("oppScores mismatch");
	if (home.oppSpoutsCollected > away.scores || away.oppSpoutsCollected > home.scores) v.push("oppSpouts > opponent scores");
	if (result.winner !== (result.score.home > result.score.away ? "home" : "away")) v.push("winner inconsistent with score");
	if ((result.method === "regulation") !== (result.byTurn.length === 3)) v.push("method/byTurn mismatch");

	if (events) {
		const count = (k: MatchEvent["kind"]): number => events.filter((e) => e.kind === k).length;
		if (count("score") !== home.scores + away.scores) v.push("score events != scores");
		if (count("shot") !== missTotal(home) + missTotal(away)) v.push("shot events != misses");
		if (count("turnover") !== home.turnovers + away.turnovers) v.push("turnover events != turnovers");
		if (count("foul") !== home.fouls + away.fouls) v.push("foul events != fouls");
		let lastEject: MatchEvent["kind"] | null = null;
		for (const e of events) {
			if (e.kind === "score" || e.kind === "spin" || e.kind === "spoutRestart") lastEject = e.kind;
			else if (e.kind === "stillShot" && e.made) lastEject = e.kind;
			else if (e.kind === "spout") {
				if (!lastEject) v.push(`spout at t=${e.t} without a preceding ejection`);
				lastEject = null;
			}
		}
		for (const e of events) {
			if (e.kind === "turnEnd" && e.turn <= 3 && !near(e.clock, 0, 0.011)) v.push(`turn ${e.turn} ended with clock ${e.clock}`);
		}
		const turnEnds = events.filter((e) => e.kind === "turnEnd");
		for (const e of turnEnds) {
			if (e.kind !== "turnEnd") continue;
			for (const side of sides) {
				let warden = 0;
				for (const pid of Object.keys(e.lines)) {
					const p = players.find((x) => x.playerId === pid);
					if (p?.side === side.side) warden += e.lines[pid]!.secondsAsWarden;
				}
				const turnLen = result.byTurn.find((b) => b.turn === e.turn)?.seconds ?? 900;
				if (warden > turnLen + 0.5) v.push(`${side.side}: ${warden.toFixed(1)} Warden-seconds in Turn ${e.turn} > ${turnLen}`);
			}
		}
	}
	if (refold) {
		const strip = (s: MatchStats): MatchStats => ({ home: s.home, away: s.away, players: s.players });
		if (JSON.stringify(strip(refold)) !== JSON.stringify(strip(result))) v.push("refold differs from result stats");
	}
	return v;
};
