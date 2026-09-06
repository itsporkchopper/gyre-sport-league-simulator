/**
 * Shared league plumbing: the season stream, ledgers and lookups.
 *
 * The master `rngState` is never advanced; every effect forks a labelled
 * child off `seasonRng`, so a subsystem added later cannot shift a stream
 * that already existed. News and transactions have exactly one writer each
 * so their order is the order things happened.
 */

import { Rng } from "../rng/Rng";
import { labels } from "../rng/labels";
import type { LeagueState, NewsItem, Transaction } from "./types";

export const seasonRng = (state: LeagueState): Rng => Rng.fromState(state.rngState).fork(labels.season(state.season));

export type NewsInput = Omit<NewsItem, "season" | "phase" | "matchday"> & Partial<Pick<NewsItem, "season" | "phase" | "matchday">>;

export const pushNews = (state: LeagueState, item: NewsInput): void => {
	const out: NewsItem = {
		season: item.season ?? state.season,
		phase: item.phase ?? state.phase.phase,
		importance: item.importance,
		category: item.category,
		text: item.text,
		teamIds: item.teamIds,
		playerIds: item.playerIds,
	};
	const matchday = item.matchday ?? state.phase.matchday;
	if (matchday !== undefined) out.matchday = matchday;
	state.news.push(out);
};

export const pushTransaction = (state: LeagueState, t: Transaction): void => {
	state.transactions.push(t);
};

export const playerName = (state: LeagueState, playerId: string): string => state.players[playerId]?.name ?? playerId;
export const teamName = (state: LeagueState, teamId: string): string => state.teams[teamId]?.name ?? teamId;
export const teamAbbrev = (state: LeagueState, teamId: string): string => state.teams[teamId]?.abbrev ?? teamId;
