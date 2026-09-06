/**
 * The regular season, one matchday at a time.
 *
 * A matchday is blocked while the human club is outside the roster band or
 * cannot field seven. Otherwise the CPU market runs on its cadence, the
 * day's fixtures are simulated on their own forks and ingested in order,
 * and the cursor moves. The phase is complete when every fixture has a
 * result.
 */

import { labels } from "../../rng/labels";
import type { PhaseDefinition } from "../definitions";
import { ingestMatchday, prepareMatchday } from "../matchday";
import { fixturesOn } from "../schedule";
import { seasonRng } from "../support";
import { expireOffers, runCpuTradeRound } from "../trades";
import type { LeagueState } from "../types";
import { refreshRosterLimitGate } from "./preseason";
import { structuralInvariants } from "../invariants";

export const regularSeasonComplete = (state: LeagueState): boolean => !!state.active && state.active.matchday > state.active.regularMatchdays;

export const regularSeasonPhase: PhaseDefinition = {
	phase: "regularSeason",
	enter({ state }) {
		if (state.active) state.phase.matchday = state.active.matchday;
	},
	matchday: {
		begin({ state }) {
			const active = state.active;
			if (!active) throw new Error("regularSeason: no active season");
			if (refreshRosterLimitGate(state) && state.pending) return { kind: "blocked", pending: state.pending };
			const matchday = active.matchday;
			expireOffers(state, matchday);
			if (state.config.cpuTrades && matchday <= state.config.tradeDeadlineMatchday && matchday - active.lastCpuTradeMatchday >= state.config.tradeCadence) {
				runCpuTradeRound(seasonRng(state).fork(labels.trades(state.season, matchday)), state, matchday);
				active.lastCpuTradeMatchday = matchday;
			}
			return { kind: "begun", season: state.season, matchday, stage: "regular", prepared: prepareMatchday(state, fixturesOn(active.fixtures, matchday), "regular") };
		},
		finish({ state }, begun, results) {
			const active = state.active;
			if (!active) throw new Error("regularSeason: no active season");
			const boxes = ingestMatchday(state, begun.prepared, results);
			active.matchday += 1;
			state.phase.matchday = active.matchday;
			return { kind: "played", season: state.season, matchday: begun.matchday, stage: "regular", fixtureIds: boxes.map((b) => b.fixtureId), phaseComplete: regularSeasonComplete(state) };
		},
	},
	isComplete({ state }) {
		return regularSeasonComplete(state);
	},
	invariants({ state }) {
		const out = structuralInvariants(state, { requireContracts: true });
		const active = state.active;
		if (!active) return [...out, "no active season"];
		if (active.results.length !== active.fixtures.length) out.push(`${active.results.length} results for ${active.fixtures.length} fixtures`);
		return out;
	},
};
