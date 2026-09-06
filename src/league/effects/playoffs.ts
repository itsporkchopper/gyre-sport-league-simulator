/**
 * The playoffs.
 *
 * The final table seeds a bracket; each matchday plays the next game of
 * every live series (ids continue the season's numbering so a playoff game
 * is a fixture like any other), and the bracket decides who advances. On
 * completion the outcome is staged for the awards phase.
 */

import type { PhaseDefinition } from "../definitions";
import { finalsMvpOf } from "../awards";
import { structuralInvariants } from "../invariants";
import { ingestMatchday, prepareMatchday } from "../matchday";
import { createBracket, isBracketComplete, nextGames, recordSeriesResult, seedOf } from "../playoffs";
import type { Fixture } from "../schedule";
import { standingsTable } from "../standings";
import { pushNews, teamAbbrev } from "../support";
import type { LeagueState, SeasonOutcome } from "../types";
import { refreshRosterLimitGate } from "./preseason";

const stageOutcome = (state: LeagueState): void => {
	const active = state.active!;
	const b = active.bracket!;
	const eliminatedRound: Record<string, number> = {};
	for (const round of b.rounds) for (const s of round) for (const t of [s.high, s.low]) eliminatedRound[t] = Math.max(eliminatedRound[t] ?? 0, s.round);
	const outcome: SeasonOutcome = { season: state.season, champion: b.champion!, runnerUp: b.runnerUp!, seeds: [...b.seeds], eliminatedRound };
	const mvp = finalsMvpOf(state, b.champion!);
	if (mvp) outcome.finalsMvp = mvp;
	state.pendingOutcome = outcome;
	pushNews(state, { importance: "headline", category: "season", text: `${teamAbbrev(state, b.champion!)} are champions of season ${state.season}, beating ${teamAbbrev(state, b.runnerUp!)} in the Final.`, teamIds: [b.champion!, b.runnerUp!], playerIds: mvp ? [mvp] : [] });
};

export const playoffsPhase: PhaseDefinition = {
	phase: "playoffs",
	enter({ state }) {
		const active = state.active;
		if (!active) throw new Error("playoffs: no active season");
		const table = standingsTable(state.teamIds, active.results);
		const seeds = table.slice(0, state.config.playoffTeams).map((r) => r.teamId);
		active.bracket = createBracket({ season: state.season, seeds, bestOf: state.config.bestOf });
		state.phase.matchday = active.matchday;
		pushNews(state, { importance: "high", category: "season", text: `Playoffs: ${seeds.map((t, i) => `${i + 1} ${teamAbbrev(state, t)}`).join(", ")}.`, teamIds: seeds, playerIds: [] });
	},
	matchday: {
		begin({ state }) {
			const active = state.active;
			const b = active?.bracket;
			if (!active || !b) throw new Error("playoffs: no bracket");
			if (refreshRosterLimitGate(state) && state.pending) return { kind: "blocked", pending: state.pending };
			const matchday = active.matchday;
			const games = nextGames(b);
			const fixtures: Fixture[] = games.map((g) => ({
				id: `s${state.season}:po:r${g.round}:${g.seriesId.split(":").pop()}:g${g.gameNumber}:${g.home}-${g.away}`,
				season: state.season,
				matchday,
				home: g.home,
				away: g.away,
			}));
			active.playoffFixtures.push(...fixtures);
			const prepared = prepareMatchday(state, fixtures, "playoff");
			// Align the series list with the prepared (id-sorted) order.
			const byFixture = new Map(fixtures.map((f, i) => [f.id, games[i]!]));
			return { kind: "begun", season: state.season, matchday, stage: "playoff", prepared, games: prepared.map((p) => byFixture.get(p.fixtureId)!) };
		},
		finish({ state }, begun, results) {
			const active = state.active;
			const b = active?.bracket;
			if (!active || !b) throw new Error("playoffs: no bracket");
			const boxes = ingestMatchday(state, begun.prepared, results);
			boxes.forEach((box, i) => {
				const g = begun.games![i]!;
				recordSeriesResult(b, g.seriesId, box.fixtureId, box.winner === "home" ? box.home : box.away);
			});
			active.matchday += 1;
			state.phase.matchday = active.matchday;
			const complete = isBracketComplete(b);
			if (complete) stageOutcome(state);
			return { kind: "played", season: state.season, matchday: begun.matchday, stage: "playoff", fixtureIds: boxes.map((x) => x.fixtureId), phaseComplete: complete };
		},
	},
	isComplete({ state }) {
		return !!state.active?.bracket && isBracketComplete(state.active.bracket);
	},
	invariants({ state }) {
		const out = structuralInvariants(state);
		const b = state.active?.bracket;
		if (!b || !isBracketComplete(b)) out.push("bracket incomplete");
		else {
			if (state.pendingOutcome?.champion !== b.champion) out.push("outcome champion differs from bracket");
			if (seedOf(b, b.champion!) < 1) out.push("champion not seeded");
		}
		return out;
	},
};
