/**
 * Awards and the season's entry in history.
 *
 * Runs the RNG-free awards over the season's totals and writes every
 * per-season ledger: champions, awards, season record, franchise lines,
 * season record book. Career award refs are stamped here too.
 */

import { computeAwards } from "../awards";
import type { PhaseDefinition } from "../definitions";
import { structuralInvariants } from "../invariants";
import { updateSeasonRecords } from "../records";
import { standingsTable } from "../standings";
import { playerName, pushNews, teamAbbrev } from "../support";
import { refreshWindows } from "../frontOffice";
import { reviewCoaches } from "../coaches";
import { learnPlaybooks } from "../learning";
import { SLOT_IDS, type SlotId } from "../../team/types";
import type { AwardId, FranchiseSeasonLine, SeasonRecord } from "../types";

export const awardsPhase: PhaseDefinition = {
	phase: "awards",
	enter({ state }) {
		const active = state.active;
		const outcome = state.pendingOutcome;
		if (!active || !outcome) throw new Error("awards: season not finished");
		const awards = computeAwards(state);
		state.history.awards.push(awards);
		state.history.champions.push({ season: state.season, teamId: outcome.champion, runnerUp: outcome.runnerUp });
		const table = standingsTable(state.teamIds, active.results);
		const best = table[0]!;
		const record: SeasonRecord = { season: state.season, champion: outcome.champion, runnerUp: outcome.runnerUp, bestRecord: { teamId: best.teamId, wins: best.wins, losses: best.losses }, mvp: awards.mvp, table };
		state.history.seasons.push(record);
		table.forEach((row, i) => {
			const line: FranchiseSeasonLine = { season: state.season, wins: row.wins, losses: row.losses, rank: i + 1, champion: row.teamId === outcome.champion, runnerUp: row.teamId === outcome.runnerUp };
			const seed = outcome.seeds.indexOf(row.teamId);
			if (seed >= 0) {
				line.seed = seed + 1;
				line.playoffRound = outcome.eliminatedRound[row.teamId] ?? 1;
			}
			state.teams[row.teamId]!.history.push(line);
		});
		const stamp = (pid: string, award: AwardId, slot?: SlotId): void => {
			const career = state.careers[pid];
			if (!career) return;
			career.awards.push(slot ? { season: state.season, award, slot } : { season: state.season, award });
		};
		stamp(awards.mvp, "mvp");
		stamp(awards.bestWarden, "bestWarden");
		if (awards.rookieOfYear) stamp(awards.rookieOfYear, "rookieOfYear");
		if (awards.finalsMvp) stamp(awards.finalsMvp, "finalsMvp");
		if (awards.defender) stamp(awards.defender, "defender");
		if (awards.mostImproved) stamp(awards.mostImproved, "mostImproved");
		for (const s of SLOT_IDS) stamp(awards.allLeague[s], "allLeague", s);
		if (awards.allLeagueSecond) for (const s of SLOT_IDS) stamp(awards.allLeagueSecond[s], "allLeagueSecond", s);
		if (awards.allRookie) for (const s of SLOT_IDS) stamp(awards.allRookie[s], "allRookie", s);
		for (const pid of state.teams[outcome.champion]!.roster) stamp(pid, "champion");
		updateSeasonRecords(
			state.history.records,
			state.season,
			active.playerTotals,
			(pid) => active.playerTeams[pid]?.at(-1) ?? state.careers[pid]?.teamId ?? "",
			table.map((r) => ({ teamId: r.teamId, wins: r.wins })),
		);
		pushNews(state, { importance: "headline", category: "award", text: `${playerName(state, awards.mvp)} is the season ${state.season} MVP; ${playerName(state, awards.bestWarden)} is Best Warden.`, teamIds: [], playerIds: [awards.mvp, awards.bestWarden] });
		if (awards.rookieOfYear) pushNews(state, { importance: "high", category: "award", text: `${playerName(state, awards.rookieOfYear)} is Rookie of the Year.`, teamIds: [], playerIds: [awards.rookieOfYear] });
		if (awards.defender) pushNews(state, { importance: "high", category: "award", text: `${playerName(state, awards.defender)} is Defender of the Year.`, teamIds: [], playerIds: [awards.defender] });
		if (awards.mostImproved) pushNews(state, { importance: "high", category: "award", text: `${playerName(state, awards.mostImproved)} is Most Improved.`, teamIds: [], playerIds: [awards.mostImproved] });
		if (awards.coachOfYear) {
			const c = awards.coachOfYear;
			const over = Math.round((c.wins - c.expected) * 10) / 10;
			pushNews(state, {
				importance: "high",
				category: "staff",
				text: `${state.coaches?.[c.coachId]?.name ?? c.coachId} of ${teamAbbrev(state, c.teamId)} is Coach of the Year: ${c.wins} wins against ${c.expected} expected, ${over} better than the roster deserved.`,
				teamIds: [c.teamId],
				playerIds: [],
			});
		}
		// Front offices read the season and set their window; owners judge their coaches.
		for (const change of refreshWindows(state)) {
			const word = change.to === "contend" ? "declare themselves contenders" : change.to === "rebuild" ? "begin a rebuild" : "will retool";
			pushNews(state, { importance: "medium", category: "staff", text: `${teamAbbrev(state, change.teamId)} ${word}.`, teamIds: [change.teamId], playerIds: [] });
		}
		// Every coach learns from the season's plays before the owners judge him and the boxes are cleared.
		learnPlaybooks(state);
		reviewCoaches(state);
		pushNews(state, { importance: "medium", category: "award", text: `All-League seven: ${SLOT_IDS.map((s) => `${s} ${playerName(state, awards.allLeague[s])} (${teamAbbrev(state, state.careers[awards.allLeague[s]]?.teamId ?? "")})`).join(", ")}.`, teamIds: [], playerIds: SLOT_IDS.map((s) => awards.allLeague[s]) });
	},
	isComplete() {
		return true;
	},
	invariants({ state }) {
		const out = structuralInvariants(state);
		const a = state.history.awards.at(-1);
		if (!a || a.season !== state.season) out.push("no awards for this season");
		else if (new Set(Object.values(a.allLeague)).size !== 7) out.push("All-League seven not distinct");
		return out;
	},
};
