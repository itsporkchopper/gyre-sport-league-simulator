/**
 * Preseason: the calendar and the clean slate.
 *
 * Every season starts by forgetting last year's card counts, building the
 * fixture list on the season's own fork, and checking the human club is
 * inside the roster band before a ball is thrown.
 */

import { generateSchedule, matchdayCount } from "../schedule";
import { labels } from "../../rng/labels";
import { rosterBandBreach } from "../roster";
import { pushNews, seasonRng } from "../support";
import type { ActiveSeason, LeagueState } from "../types";
import type { PhaseDefinition } from "../definitions";
import { structuralInvariants } from "../invariants";

/** Sets or clears the human club's roster-band gate; returns whether it is set. */
export const refreshRosterLimitGate = (state: LeagueState): boolean => {
	const human = state.config.humanTeamId;
	if (state.pending && state.pending.kind !== "rosterLimit") return false;
	if (!human) {
		delete state.pending;
		return false;
	}
	const breach = rosterBandBreach(state, human);
	if (breach === 0) {
		if (state.pending?.kind === "rosterLimit") delete state.pending;
		return false;
	}
	state.pending = { kind: "rosterLimit", teamId: human, size: state.teams[human]!.roster.length, breach };
	return true;
};

export const preseasonPhase: PhaseDefinition = {
	phase: "preseason",
	enter({ state }) {
		for (const career of Object.values(state.careers)) career.majorsThisSeason = 0;
		delete state.pendingOutcome;
		delete state.pendingDraft;
		delete state.draftProgress;
		delete state.resignProgress;
		delete state.faProgress;
		const fixtures = generateSchedule(seasonRng(state).fork(labels.schedule(state.season)), {
			season: state.season,
			teamIds: state.teamIds,
			roundsPerOpponent: state.config.roundsPerOpponent,
		});
		const active: ActiveSeason = {
			season: state.season,
			fixtures,
			regularMatchdays: matchdayCount(fixtures),
			matchday: 1,
			results: [],
			playoffFixtures: [],
			playoffResults: [],
			boxScores: {},
			playerTotals: {},
			playerPlayoffTotals: {},
			teamTotals: {},
			playerTeams: {},
			lastCpuTradeMatchday: 0,
		};
		state.active = active;
		refreshRosterLimitGate(state);
		pushNews(state, { importance: "medium", category: "season", text: `Season ${state.season} opens: ${active.regularMatchdays} matchdays, ${fixtures.length} fixtures.`, teamIds: [], playerIds: [] });
	},
	isComplete({ state }) {
		return !refreshRosterLimitGate(state);
	},
	invariants({ state }) {
		const out = structuralInvariants(state, { requireContracts: true });
		if (!state.active) out.push("no active season");
		else if (state.active.fixtures.length === 0) out.push("no fixtures");
		return out;
	},
};
