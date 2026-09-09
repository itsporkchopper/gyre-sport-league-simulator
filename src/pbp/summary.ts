/**
 * Box score and match summary printers, including the TDD section 12.2
 * derived statistics block.
 *
 * The basic table is counting stats and prints one line per player. The
 * advanced table beside it prints the numbers the fold has always produced and
 * nobody ever saw -- drops, wall passes, still shots, exclusions, band
 * switches, ground covered -- together with the rates that make a reserve
 * comparable to a starter. A box score that hides two thirds of what the
 * engine records is a box score you cannot argue with.
 */

import type { MatchResult } from "../engine/types";
import { derivePlayers, deriveTeam, type DerivedPlayerStats } from "../stats/derived";
import type { PlayerStatLine } from "../stats/types";

const pct = (v: number | null): string => (v === null ? "  n/a" : `${(v * 100).toFixed(0).padStart(4)}%`);
const num = (v: number | null, d = 2): string => (v === null ? "n/a" : v.toFixed(d));

const row = (p: PlayerStatLine, nameOf: (id: string) => string): string => {
	const cone = p.shotsInCone > 0 ? `${((p.scoresInCone / p.shotsInCone) * 100).toFixed(0)}%` : "-";
	return [
		nameOf(p.playerId).padEnd(18).slice(0, 18),
		String(p.minutes).padStart(3),
		String(p.points).padStart(4),
		`${p.scores1}-${p.shots1}`.padStart(6),
		`${p.scores2}-${p.shots2}`.padStart(6),
		cone.padStart(5),
		String(p.assists).padStart(4),
		String(p.turnovers).padStart(3),
		String(p.fouls).padStart(3),
		String(p.blocks).padStart(4),
		String(p.intercepts + p.strips).padStart(4),
		String(p.spoutsCollected).padStart(4),
		Math.round(p.secondsAsWarden / 60).toString().padStart(5),
		(p.wardenOrbitDeg / 360).toFixed(1).padStart(6),
		(p.plusMinus >= 0 ? `+${p.plusMinus}` : String(p.plusMinus)).padStart(4),
	].join(" ");
};

const advancedRow = (p: PlayerStatLine, d: DerivedPlayerStats, nameOf: (id: string) => string): string => {
	const still = p.stillShotAttempts > 0 ? `${p.stillShotMade}-${p.stillShotAttempts}` : "-";
	const wall = p.wallPasses > 0 ? `${p.wallPassesComplete}-${p.wallPasses}` : "-";
	return [
		nameOf(p.playerId).padEnd(18).slice(0, 18),
		String(p.minutes).padStart(3),
		num(d.pointsPer, 1).padStart(6),
		num(d.pointsPerShot, 2).padStart(5),
		pct(d.usageRate),
		`${p.passesComplete}-${p.passes}`.padStart(8),
		wall.padStart(6),
		still.padStart(6),
		String(p.drops).padStart(4),
		String(p.bobbles).padStart(4),
		String(p.breakups).padStart(4),
		num(d.turnoverPerShot, 2).padStart(5),
		`${p.bandsIn}/${p.bandsOut}`.padStart(6),
		String(p.exclusions).padStart(4),
		Math.round(p.distanceM).toString().padStart(6),
	].join(" ");
};

/** The second table: rates and the counters the basic line has no room for. */
export const renderAdvancedBox = (result: MatchResult, nameOf: (id: string) => string, teamName: (side: "home" | "away") => string): string[] => {
	const out: string[] = [];
	const derived = derivePlayers(result);
	const header = ["Player".padEnd(18), "MIN", "PTS/45", "  P/S", "  USG", " PASSES", "  WALL", " STILL", " DRP", " BOB", " BRK", " TO/S", " BANDS", " EXC", "  DIST"].join(" ");
	for (const side of ["home", "away"] as const) {
		out.push(`${teamName(side)}  advanced`);
		out.push(header);
		for (const p of result.players.filter((x) => x.side === side)) out.push(advancedRow(p, derived[p.playerId]!, nameOf));
		out.push("");
	}
	return out;
};

export const renderBoxScore = (result: MatchResult, nameOf: (id: string) => string, teamName: (side: "home" | "away") => string): string[] => {
	const out: string[] = [];
	const header = ["Player".padEnd(18), "MIN", " PTS", "   1PT", "   2PT", " CONE", " AST", " TO", " FL", " BLK", " STL", " SPT", " WARD", " ORBIT", "  +/-"].join(" ");
	for (const side of ["home", "away"] as const) {
		out.push(`${teamName(side)}  ${result[side].points}`);
		out.push(header);
		for (const p of result.players.filter((x) => x.side === side)) out.push(row(p, nameOf));
		out.push("");
	}
	return out;
};

export const renderMatchSummary = (result: MatchResult, teamName: (side: "home" | "away") => string): string[] => {
	const out: string[] = [];
	out.push(`${teamName("away")} ${result.score.away} @ ${teamName("home")} ${result.score.home}  (${result.method})`);
	out.push(
		`by Turn: ${result.byTurn.map((b) => `${b.turn <= 3 ? `T${b.turn}` : b.turn === 4 ? "ST" : "SO"} ${b.home}-${b.away}`).join(" | ")}`,
	);
	const h = deriveTeam(result.home);
	const a = deriveTeam(result.away);
	const line = (label: string, hv: string, av: string, src: string): void => {
		out.push(`  ${label.padEnd(22)} ${hv.padStart(8)} ${av.padStart(8)}   ${src}`);
	};
	out.push(`  ${"".padEnd(22)} ${teamName("home").slice(0, 8).padStart(8)} ${teamName("away").slice(0, 8).padStart(8)}`);
	line("points per revolution", num(h.ppr), num(a.ppr), "12.2 PPR");
	line("cone conversion", pct(h.coneConversion), pct(a.coneConversion), "12.2");
	line("edge ratio", num(h.edgeRatio), num(a.edgeRatio), "12.2 leading/trailing");
	line("spout retention", pct(h.spoutRetention), pct(a.spoutRetention), "12.2");
	line("spout steal", pct(h.spoutSteal), pct(a.spoutSteal), "12.2");
	line("warden block rate", pct(h.wardenBlockRate), pct(a.wardenBlockRate), "12.2");
	line("orbit load (rev/Turn)", h.orbitLoad.map((x) => x.toFixed(1)).join("/"), a.orbitLoad.map((x) => x.toFixed(1)).join("/"), "12.2");
	line("cone-foul rate", pct(h.coneFoulRate), pct(a.coneFoulRate), "12.2");
	line("one-point conversion", pct(h.conversion1), pct(a.conversion1), "14");
	line("two-point conversion", pct(h.conversion2), pct(a.conversion2), "14");
	line("two-point share", pct(h.twoPointShare), pct(a.twoPointShare), "14");
	line("pass completion", pct(h.passCompletion), pct(a.passCompletion), "");
	// Both of these are section 14 adjustment triggers and both were computed and
	// then not shown: wall-pass completion over 90% or a steps/seconds share under
	// 5% is a reason to change the sport, so a reader of a box score should see them.
	line("wall-pass completion", pct(h.wallPassCompletion), pct(a.wallPassCompletion), "14 coping height");
	line("steps/seconds share", pct(h.stepsSecondsShare), pct(a.stepsSecondsShare), "14 four-and-four");
	// Pace: two clubs on the same points are not the same club if one of them
	// needed forty more possessions to get there.
	line("points per possession", num(h.pointsPerPossession), num(a.pointsPerPossession), "");
	line("shots per possession", num(h.shotsPerPossession), num(a.shotsPerPossession), "");
	line("possessions per Turn", num(h.possessionsPerTurn, 1), num(a.possessionsPerTurn, 1), "");
	line("seconds per possession", num(h.secondsPerPossession, 1), num(a.secondsPerPossession, 1), "12.2 one revolution");
	line("turnover rate", pct(h.turnoverRate), pct(a.turnoverRate), "");
	line("assisted share", pct(h.assistRate), pct(a.assistRate), "");
	line("turnovers", String(result.home.turnovers), String(result.away.turnovers), "");
	line("fouls (majors)", `${result.home.fouls} (${result.home.foulsMajor})`, `${result.away.fouls} (${result.away.foulsMajor})`, "7.8");
	return out;
};
