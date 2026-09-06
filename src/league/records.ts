/**
 * The record book.
 *
 * A record is a monotone maximum, so the book is updated from each match box
 * as it is ingested and from season totals when a season closes; nothing is
 * recomputed from history. Ties keep the earlier holder (first to the mark).
 */

import type { MatchBox, PlayerTotals, RecordBook, RecordEntry, TeamRecordEntry } from "./types";
import { RECORD_KEYS } from "./types";

export const emptyRecordBook = (): RecordBook => ({ singleMatch: {}, season: {} });

const better = (value: number, current: RecordEntry | TeamRecordEntry | undefined): boolean => current === undefined || value > current.value;

export const updateSingleMatchRecords = (book: RecordBook, box: MatchBox): void => {
	for (const line of box.players) {
		const teamId = line.side === "home" ? box.home : box.away;
		for (const key of RECORD_KEYS) {
			const value = line[key];
			if (value > 0 && better(value, book.singleMatch[key])) {
				book.singleMatch[key] = { value, playerId: line.playerId, teamId, season: box.season, fixtureId: box.fixtureId };
			}
		}
	}
	for (const [teamId, pts] of [
		[box.home, box.score.home],
		[box.away, box.score.away],
	] as const) {
		if (better(pts, book.teamSingleMatchPoints)) book.teamSingleMatchPoints = { value: pts, teamId, season: box.season, fixtureId: box.fixtureId };
	}
};

export const updateSeasonRecords = (
	book: RecordBook,
	season: number,
	playerTotals: Record<string, PlayerTotals>,
	teamOfPlayer: (playerId: string) => string,
	teamWins: { teamId: string; wins: number }[],
): void => {
	for (const pid of Object.keys(playerTotals).sort()) {
		const t = playerTotals[pid]!;
		for (const key of RECORD_KEYS) {
			const value = t[key];
			if (value > 0 && better(value, book.season[key])) book.season[key] = { value, playerId: pid, teamId: teamOfPlayer(pid), season };
		}
	}
	for (const { teamId, wins } of teamWins) if (better(wins, book.teamSeasonWins)) book.teamSeasonWins = { value: wins, teamId, season };
};
