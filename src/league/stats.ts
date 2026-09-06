/**
 * Season totals as additive folds over match stat lines.
 *
 * A `PlayerStatLine` is one match; a season needs the same counters summed
 * across appearances, with the three non-additive fields (`side`, `started`,
 * `dismissed`) turned into counts. Nothing here invents a statistic the fold
 * cannot derive: the derived ratios of TDD 12.2 are re-run over the sums
 * through the adapters at the bottom, so `src/stats` stays the only place
 * that knows how a ratio is defined.
 */

import { deriveTeam, type DerivedTeamStats } from "../stats/derived";
import { emptyPlayerLine, emptyTeamLine } from "../stats/fold";
import type { PlayerStatLine, TeamStatLine } from "../stats/types";
import type { PlayerTotals, TeamTotals } from "./types";

const PLAYER_SKIP = new Set(["playerId", "side", "started", "dismissed"]);
const TEAM_SKIP = new Set(["teamId", "side", "pointsByTurn", "wardenOrbitDegByTurn"]);

export const emptyPlayerTotals = (playerId: string): PlayerTotals => {
	const { side: _s, started: _st, dismissed: _d, ...rest } = emptyPlayerLine(playerId, "home", false);
	return { ...rest, gp: 0, gs: 0, dismissals: 0 };
};

export const emptyTeamTotals = (teamId: string): TeamTotals => {
	const { side: _s, pointsByTurn: _p, wardenOrbitDegByTurn: _w, ...rest } = emptyTeamLine("home", teamId);
	return { ...rest, gp: 0, wins: 0, losses: 0 };
};

const addCounters = (target: Record<string, unknown>, source: Record<string, unknown>, skip: ReadonlySet<string>): void => {
	for (const key of Object.keys(source)) {
		if (skip.has(key)) continue;
		const v = source[key];
		if (typeof v === "number") {
			target[key] = ((target[key] as number | undefined) ?? 0) + v;
		} else if (v !== null && typeof v === "object" && !Array.isArray(v)) {
			const inner = ((target[key] as Record<string, number> | undefined) ?? {}) as Record<string, number>;
			for (const [k, n] of Object.entries(v as Record<string, number>)) inner[k] = (inner[k] ?? 0) + n;
			target[key] = inner;
		}
	}
};

export const addPlayerLine = (totals: PlayerTotals, line: PlayerStatLine): void => {
	addCounters(totals as unknown as Record<string, unknown>, line as unknown as Record<string, unknown>, PLAYER_SKIP);
	totals.gp += 1;
	if (line.started) totals.gs += 1;
	if (line.dismissed) totals.dismissals += 1;
};

export const addTeamLine = (totals: TeamTotals, line: TeamStatLine, won: boolean): void => {
	addCounters(totals as unknown as Record<string, unknown>, line as unknown as Record<string, unknown>, TEAM_SKIP);
	totals.gp += 1;
	if (won) totals.wins += 1;
	else totals.losses += 1;
};

/** View totals through the per-match shape so `src/stats/derived.ts` can read them unchanged. */
export const asPlayerLine = (t: PlayerTotals): PlayerStatLine => ({ ...t, side: "home", started: false, dismissed: false });
export const asTeamLine = (t: TeamTotals): TeamStatLine => ({ ...t, side: "home", pointsByTurn: [], wardenOrbitDegByTurn: [] });

export const derivedOfTotals = (t: TeamTotals): DerivedTeamStats => deriveTeam(asTeamLine(t));

export const perGame = (value: number, gp: number): number | null => (gp > 0 ? value / gp : null);
