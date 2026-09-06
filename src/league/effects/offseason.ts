/**
 * Closing the season.
 *
 * Season totals become career lines, box scores move to the archive (and
 * seasons past the retention window drop out of it), the active season is
 * deleted, and the conductor rolls the year.
 */

import type { PhaseDefinition } from "../definitions";
import { structuralInvariants } from "../invariants";
import type { LeagueState, PlayerSeasonLine } from "../types";

export const closeSeason = (state: LeagueState): void => {
	const active = state.active;
	if (!active) throw new Error("offseason: no active season");
	const ids = new Set([...Object.keys(active.playerTotals), ...Object.keys(active.playerPlayoffTotals)]);
	for (const pid of [...ids].sort()) {
		const career = state.careers[pid];
		if (!career) continue;
		const regular = active.playerTotals[pid];
		const playoffs = active.playerPlayoffTotals[pid];
		const line: PlayerSeasonLine = { season: state.season, teamIds: [...(active.playerTeams[pid] ?? [])], regular: regular ?? { ...(playoffs as NonNullable<typeof playoffs>), gp: 0 } };
		if (regular === undefined) {
			// Appeared only in the playoffs: an empty regular line keeps the shape uniform.
			const empty = structuredClone(playoffs!);
			for (const k of Object.keys(empty) as (keyof typeof empty)[]) {
				const v = empty[k];
				if (typeof v === "number") (empty as Record<string, unknown>)[k] = 0;
				else if (v && typeof v === "object") for (const kk of Object.keys(v)) (v as Record<string, number>)[kk] = 0;
			}
			empty.playerId = pid;
			line.regular = empty;
		}
		if (playoffs) line.playoffs = playoffs;
		career.seasons.push(line);
	}
	for (const [fid, box] of Object.entries(active.boxScores)) state.history.boxScores[fid] = box;
	const oldest = state.season - state.config.boxScoreSeasonsKept + 1;
	for (const [fid, box] of Object.entries(state.history.boxScores)) if (box.season < oldest) delete state.history.boxScores[fid];
	delete state.active;
	delete state.pendingOutcome;
	delete state.phase.matchday;
};

export const offseasonPhase: PhaseDefinition = {
	phase: "offseason",
	enter({ state }) {
		closeSeason(state);
	},
	isComplete() {
		return true;
	},
	invariants({ state }) {
		const out = structuralInvariants(state, { requireContracts: true, contractSeason: state.season + 1 });
		if (state.active) out.push("active season not closed");
		return out;
	},
};
