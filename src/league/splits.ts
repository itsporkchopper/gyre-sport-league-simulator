/**
 * Splits: the same season, cut the ways a reader wants to cut it.
 *
 * `seasonTotals` was the whole query surface for a player -- one row, this
 * season, everything summed. There was no way to ask whether a man was
 * different at home, whether he had ever done anything against the club he was
 * about to be traded to, whether he had faded after the turn of the year, or
 * what his career looked like. All of it was already in the box scores; none of
 * it was reachable.
 *
 * Everything here is a pure re-fold of `MatchBox.players` through
 * `addPlayerLine`, which is the same function the season totals are built with,
 * so a split can never disagree with the total it came out of. Nothing draws or
 * mutates.
 */

import { boxScore } from "./queries";
import { addPlayerLine, emptyPlayerTotals } from "./stats";
import type { LeagueState, MatchBox, PlayerTotals } from "./types";

/** One cut of a player's season, with the label the cut was made on. */
export interface Split {
	key: string;
	label: string;
	totals: PlayerTotals;
}

export type SplitBy = "venue" | "opponent" | "month" | "result" | "stage";

/**
 * Matchdays to a "month".
 *
 * Gyre has no calendar -- a season is a run of matchdays -- so a month is a
 * block of `MATCHDAYS_PER_MONTH` of them. That is the honest way to ask "how
 * did he start the season, and how did he finish it" without inventing dates
 * the league does not have.
 */
export const MATCHDAYS_PER_MONTH = 6;

const boxesFor = (state: LeagueState, playerId: string): { box: MatchBox; side: "home" | "away" }[] => {
	const seen = new Set<string>();
	const out: { box: MatchBox; side: "home" | "away" }[] = [];
	const consider = (id: string): void => {
		if (seen.has(id)) return;
		seen.add(id);
		const box = boxScore(state, id);
		if (!box) return;
		const line = box.players.find((p) => p.playerId === playerId && p.secondsPlayed > 0);
		if (line) out.push({ box, side: line.side });
	};
	for (const id of Object.keys(state.active?.boxScores ?? {})) consider(id);
	for (const id of Object.keys(state.history.boxScores)) consider(id);
	return out.sort((a, b) => a.box.season - b.box.season || a.box.matchday - b.box.matchday || (a.box.fixtureId < b.box.fixtureId ? -1 : 1));
};

const keyOf = (by: SplitBy, box: MatchBox, side: "home" | "away"): { key: string; label: string } => {
	switch (by) {
		case "venue":
			return side === "home" ? { key: "home", label: "at home" } : { key: "away", label: "away" };
		case "opponent": {
			const opp = side === "home" ? box.away : box.home;
			return { key: opp, label: `against ${opp}` };
		}
		case "month": {
			const block = Math.floor((box.matchday - 1) / MATCHDAYS_PER_MONTH) + 1;
			return { key: `m${block}`, label: `matchdays ${(block - 1) * MATCHDAYS_PER_MONTH + 1}-${block * MATCHDAYS_PER_MONTH}` };
		}
		case "result": {
			const won = box.winner === side;
			return won ? { key: "won", label: "in wins" } : { key: "lost", label: "in defeats" };
		}
		case "stage":
			return box.stage === "regular" ? { key: "regular", label: "regular season" } : { key: "playoffs", label: "playoffs" };
	}
};

/**
 * A player's season (or career, with `seasons: "all"`), cut by one dimension.
 *
 * Splits come back in a stable order -- the order the first match of each key
 * was played -- so two runs over the same league give the same rows.
 */
export const splits = (
	state: LeagueState,
	playerId: string,
	opts: { by: SplitBy; season?: number | "all" } = { by: "venue" },
): Split[] => {
	const season = opts.season ?? state.season;
	const rows = new Map<string, Split>();
	for (const { box, side } of boxesFor(state, playerId)) {
		if (season !== "all" && box.season !== season) continue;
		const { key, label } = keyOf(opts.by, box, side);
		let row = rows.get(key);
		if (!row) {
			row = { key, label, totals: emptyPlayerTotals(playerId) };
			rows.set(key, row);
		}
		const line = box.players.find((p) => p.playerId === playerId);
		if (line) addPlayerLine(row.totals, line);
	}
	return [...rows.values()];
};

/**
 * Everything a player has done, regular season and playoffs, across every
 * season on record.
 *
 * `careers[].seasons` already holds a line per season, but it is written at the
 * season's close, so a player mid-season has nothing there for the season he is
 * playing. This folds the stored lines and then adds the season in progress, so
 * the answer is current on any matchday.
 */
export const careerTotals = (state: LeagueState, playerId: string, opts: { playoffs?: boolean } = {}): PlayerTotals => {
	const out = emptyPlayerTotals(playerId);
	const add = (t: PlayerTotals | undefined): void => {
		if (!t) return;
		for (const [k, v] of Object.entries(t)) {
			if (k === "playerId") continue;
			if (typeof v === "number") (out as unknown as Record<string, number>)[k] = ((out as unknown as Record<string, number>)[k] ?? 0) + v;
			else if (v && typeof v === "object" && !Array.isArray(v)) {
				const inner = ((out as unknown as Record<string, Record<string, number>>)[k] ??= {});
				for (const [ik, iv] of Object.entries(v as Record<string, number>)) inner[ik] = (inner[ik] ?? 0) + iv;
			}
		}
	};
	const current = state.season;
	for (const line of state.careers[playerId]?.seasons ?? []) {
		if (line.season === current) continue;
		add(line.regular);
		if (opts.playoffs) add(line.playoffs);
	}
	add(state.active?.playerTotals[playerId]);
	if (opts.playoffs) add(state.active?.playerPlayoffTotals[playerId]);
	return out;
};

/** A player's line against one club this season, or undefined if they have not met. */
export const versus = (state: LeagueState, playerId: string, opponentId: string, season?: number | "all"): PlayerTotals | undefined =>
	splits(state, playerId, season === undefined ? { by: "opponent" } : { by: "opponent", season }).find((s) => s.key === opponentId)?.totals;
