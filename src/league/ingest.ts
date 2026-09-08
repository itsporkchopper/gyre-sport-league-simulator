/**
 * From a `MatchResult` to everything the league remembers about it.
 *
 * The engine hands back a stats-only result and forgets the match. Ingest
 * writes the box score, the completed result the standings fold reads, the
 * season totals, the record book, the suspensions the stat lines imply, the
 * injuries rolled on the fixture's own fork, the absence ticks for everyone
 * who sat out, and the news. It runs in fixture-id order on the main thread
 * whether the matches were simulated inline or on worker shards.
 */

import { resolveComposites } from "../attributes/composites";
import { recordTacticalMemory } from "./memory";
import type { MatchResult } from "../engine/types";
import { labels } from "../rng/labels";
import { checkConservation } from "../stats/invariants";
import { disciplineFor } from "./discipline";
import { addFragility, applyInjury, injuryPhrase, recoverKnocks, rollInjuries, tickAbsence, type InjuryContext } from "./injuries";
import { updateSingleMatchRecords } from "./records";
import { isHuman } from "./roster";
import type { CompletedResult } from "./standings";
import { addPlayerLine, addTeamLine, emptyPlayerTotals, emptyTeamTotals } from "./stats";
import { playerName, pushNews, pushTransaction, seasonRng, teamAbbrev } from "./support";
import type { LeagueState, MatchBox, PreparedMatch } from "./types";

export class LeagueIngestError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "LeagueIngestError";
	}
}

const pruneEvents = (state: LeagueState): void => {
	const active = state.active;
	if (!active) return;
	const withEvents = Object.values(active.boxScores)
		.filter((b) => b.events !== undefined)
		.sort((a, b) => b.matchday - a.matchday || (a.fixtureId < b.fixtureId ? 1 : -1));
	for (const box of withEvents.slice(state.config.eventWindow)) delete box.events;
};

export const ingestResult = (state: LeagueState, prepared: PreparedMatch, result: MatchResult): MatchBox => {
	const active = state.active;
	if (!active) throw new LeagueIngestError("ingestResult: no active season");
	if (result.matchId !== prepared.fixtureId) throw new LeagueIngestError(`ingestResult: result ${result.matchId} does not match fixture ${prepared.fixtureId}`);
	const violations = checkConservation(result);
	if (violations.length > 0) throw new LeagueIngestError(`ingestResult: ${prepared.fixtureId} failed conservation: ${violations.slice(0, 3).join("; ")}`);
	const home = prepared.request.home.teamId;
	const away = prepared.request.away.teamId;
	const season = state.season;

	const box: MatchBox = {
		fixtureId: prepared.fixtureId,
		season,
		matchday: prepared.matchday,
		stage: prepared.stage,
		home,
		away,
		score: { ...result.score },
		winner: result.winner,
		method: result.method,
		byTurn: result.byTurn.map((t) => ({ ...t })),
		durationSec: result.durationSec,
		engine: result.engine,
		engineVersion: result.engineVersion,
		rngState: [...result.replay.rngState],
		homeLine: result.home,
		awayLine: result.away,
		players: result.players,
		lineups: prepared.lineups,
	};
	if (result.events && (prepared.retainEvents || isHuman(state, home) || isHuman(state, away))) box.events = result.events;
	active.boxScores[box.fixtureId] = box;
	recordTacticalMemory(state, box);
	pruneEvents(state);

	const completed: CompletedResult = {
		fixtureId: box.fixtureId,
		season,
		matchday: box.matchday,
		home,
		away,
		homePts: result.score.home,
		awayPts: result.score.away,
		method: result.method,
	};
	const homeWon = result.winner === "home";
	if (prepared.stage === "regular") {
		active.results.push(completed);
		const th = (active.teamTotals[home] ??= emptyTeamTotals(home));
		const ta = (active.teamTotals[away] ??= emptyTeamTotals(away));
		addTeamLine(th, result.home, homeWon);
		addTeamLine(ta, result.away, !homeWon);
	} else {
		active.playoffResults.push(completed);
	}
	const totals = prepared.stage === "regular" ? active.playerTotals : active.playerPlayoffTotals;
	for (const line of result.players) {
		const t = (totals[line.playerId] ??= emptyPlayerTotals(line.playerId));
		addPlayerLine(t, line);
		const teamId = line.side === "home" ? home : away;
		const seen = (active.playerTeams[line.playerId] ??= []);
		if (!seen.includes(teamId)) seen.push(teamId);
	}
	updateSingleMatchRecords(state.history.records, box);

	// Discipline from the stat lines.
	for (const line of result.players) {
		const career = state.careers[line.playerId];
		if (!career) continue;
		const teamId = line.side === "home" ? home : away;
		const outcome = disciplineFor(line, career.majorsThisSeason);
		career.majorsThisSeason = outcome.majorsAfter;
		if (outcome.suspension) {
			if (career.suspension) career.suspension.matchesOut += outcome.suspension.matchesOut;
			else career.suspension = outcome.suspension;
			pushTransaction(state, { kind: "suspension", season, fixtureId: box.fixtureId, teamId, playerId: line.playerId, suspension: { ...outcome.suspension } });
			pushNews(state, {
				importance: "medium",
				category: "discipline",
				text: `${playerName(state, line.playerId)} (${teamAbbrev(state, teamId)}) banned for ${outcome.suspension.matchesOut} after a ${outcome.suspension.reason === "dismissal" ? "dismissal" : "fifth major foul"}.`,
				teamIds: [teamId],
				playerIds: [line.playerId],
				matchday: box.matchday,
			});
		}
	}

	// Injuries on the fixture's own fork.
	const rng = seasonRng(state).fork(labels.leagueInjury(box.fixtureId));
	const contextOf = (pid: string): InjuryContext => {
		const p = state.players[pid];
		const ctx: InjuryContext = { robustness: p ? resolveComposites(p.raw, p.anthro).robustness : 50 };
		if (p) ctx.age = p.age;
		const fragility = state.careers[pid]?.fragility;
		if (fragility !== undefined) ctx.fragility = fragility;
		return ctx;
	};
	const appeared = new Set(result.players.filter((l) => l.secondsPlayed > 0).map((l) => l.playerId));
	for (const roll of rollInjuries(rng, result.players, contextOf, season, box.fixtureId)) {
		const career = state.careers[roll.playerId];
		if (!career) continue;
		addFragility(career, roll.injury.kind);
		const teamId = career.teamId ?? (result.players.find((l) => l.playerId === roll.playerId)?.side === "home" ? home : away);
		applyInjury(career, structuredClone(roll.injury));
		pushTransaction(state, { kind: "injury", season, fixtureId: box.fixtureId, teamId, playerId: roll.playerId, injury: structuredClone(roll.injury) });
		pushNews(state, {
			importance: roll.injury.kind === "major" ? "high" : roll.injury.kind === "minor" ? "medium" : "low",
			category: "injury",
			text:
				roll.injury.kind === "knock"
					? `${playerName(state, roll.playerId)} (${teamAbbrev(state, teamId)}) picked up ${injuryPhrase(roll.injury)}.`
					: `${playerName(state, roll.playerId)} (${teamAbbrev(state, teamId)}) out ${roll.injury.matchesOut} with ${injuryPhrase(roll.injury)}.`,
			teamIds: [teamId],
			playerIds: [roll.playerId],
			matchday: box.matchday,
		});
	}
	// Knocks heal for those who played; absences tick for those who did not.
	for (const teamId of [home, away]) {
		for (const pid of state.teams[teamId]?.roster ?? []) {
			const career = state.careers[pid];
			if (!career) continue;
			if (appeared.has(pid)) recoverKnocks(career);
			else tickAbsence(career);
		}
	}

	const winnerId = homeWon ? home : away;
	const loserId = homeWon ? away : home;
	pushNews(state, {
		importance: prepared.stage === "playoff" ? "medium" : "low",
		category: "match",
		text: `${teamAbbrev(state, winnerId)} beat ${teamAbbrev(state, loserId)} ${Math.max(result.score.home, result.score.away)}-${Math.min(result.score.home, result.score.away)}${result.method === "regulation" ? "" : result.method === "suddenTurn" ? " in a Sudden Turn" : " in a shootout"}.`,
		teamIds: [home, away],
		playerIds: [],
		matchday: box.matchday,
	});
	return box;
};
