/**
 * Season awards, with no randomness.
 *
 * Awards are a pure read of the season's folded totals and the final table,
 * so running them twice gives the same names and they can never shift a
 * stream. Every ranking breaks ties by player id ascending. A race that
 * cannot be held honestly (no qualified rookie) is omitted, never decided.
 */

import { roleFits } from "../team/roles";
import { SLOT_IDS, SLOT_ROLE, type Role, type SlotId } from "../team/types";
import { AWARD_MIN_GP_SHARE, AWARD_WARDEN_MIN_SECONDS_SHARE, FULL_MATCH_SEC, LEADERS_PER_KEY, MVP_WEIGHTS } from "./constants";
import { teamOf } from "./roster";
import { asPlayerLine } from "./stats";
import { LEADER_KEYS, type LeaderEntry, type LeaderKey, type LeagueState, type PlayerTotals, type SeasonAwards } from "./types";
import { wardenBlockRate } from "../stats/derived";
import { attrsOfPlayer } from "../team/generate";

const idOrder = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

export const mvpScore = (t: PlayerTotals, teamWins: number): number =>
	MVP_WEIGHTS.points * t.points +
	MVP_WEIGHTS.assists * t.assists +
	MVP_WEIGHTS.intercepts * t.intercepts +
	MVP_WEIGHTS.strips * t.strips +
	MVP_WEIGHTS.blocks * t.blocks +
	MVP_WEIGHTS.turnovers * t.turnovers +
	MVP_WEIGHTS.plusMinus * t.plusMinus +
	MVP_WEIGHTS.teamWins * teamWins;

export const wardenScore = (t: PlayerTotals): number =>
	t.blocksAsWarden + 0.5 * t.wardenOnAxisBlocks + 20 * (wardenBlockRate(asPlayerLine(t)) ?? 0) + 0.1 * t.plusMinus;

const leaderValue = (key: LeaderKey, t: PlayerTotals): number | null => {
	if (key === "wardenBlockRate") return wardenBlockRate(asPlayerLine(t));
	return t[key];
};

/** The club a player is credited to: the last one he appeared for this season. */
const creditedTeam = (state: LeagueState, playerId: string): string => {
	const teams = state.active?.playerTeams[playerId];
	return teams && teams.length > 0 ? teams[teams.length - 1]! : (state.careers[playerId]?.teamId ?? "");
};

export const computeAwards = (state: LeagueState): SeasonAwards => {
	const active = state.active;
	if (!active) throw new Error("computeAwards: no active season");
	const season = state.season;
	const minGp = Math.ceil(AWARD_MIN_GP_SHARE * active.regularMatchdays);
	const totals = active.playerTotals;
	const ids = Object.keys(totals).sort(idOrder);
	const qualified = ids.filter((id) => totals[id]!.gp >= minGp);
	const winsOf = (pid: string): number => active.teamTotals[creditedTeam(state, pid)]?.wins ?? 0;

	const rank = (pool: readonly string[], score: (pid: string) => number): string[] =>
		[...pool].sort((a, b) => score(b) - score(a) || idOrder(a, b));

	const mvpOrder = rank(qualified.length > 0 ? qualified : ids, (pid) => mvpScore(totals[pid]!, winsOf(pid)));
	const mvp = mvpOrder[0] ?? "";

	const wardenPool = qualified.filter((id) => totals[id]!.secondsAsWarden >= AWARD_WARDEN_MIN_SECONDS_SHARE * FULL_MATCH_SEC * totals[id]!.gp);
	const bestWarden = rank(wardenPool.length > 0 ? wardenPool : mvpOrder, (pid) => wardenScore(totals[pid]!))[0] ?? mvp;

	const rookies = qualified.filter((id) => state.careers[id]?.draft?.season === season);
	const rookieOfYear = rank(rookies, (pid) => mvpScore(totals[pid]!, winsOf(pid)))[0];

	// All-League seven: each qualified player is filed under his club's current slot role, else his best fit.
	const roleOf = new Map<string, Role>();
	for (const teamId of state.teamIds) {
		const team = teamOf(state, teamId);
		for (const s of SLOT_IDS) roleOf.set(team.depthChart.starters.slots[s], SLOT_ROLE[s]);
	}
	const roleFor = (pid: string): Role => {
		const r = roleOf.get(pid);
		if (r) return r;
		const p = state.players[pid];
		if (!p) return "R";
		const fits = roleFits(attrsOfPlayer(p));
		return (Object.keys(fits) as Role[]).sort((a, b) => fits[b] - fits[a] || idOrder(a, b))[0]!;
	};
	const taken = new Set<string>();
	const allLeague = {} as Record<SlotId, string>;
	const scoreOf = (pid: string): number => (SLOT_ROLE_W(pid) ? wardenScore(totals[pid]!) : mvpScore(totals[pid]!, winsOf(pid)));
	function SLOT_ROLE_W(pid: string): boolean {
		return roleFor(pid) === "W";
	}
	for (const s of SLOT_IDS) {
		const role = SLOT_ROLE[s];
		const pool = mvpOrder.filter((pid) => !taken.has(pid) && roleFor(pid) === role);
		const pick = rank(pool, scoreOf)[0] ?? mvpOrder.find((pid) => !taken.has(pid)) ?? mvp;
		allLeague[s] = pick;
		taken.add(pick);
	}

	const leaders = {} as Record<LeaderKey, LeaderEntry[]>;
	for (const key of LEADER_KEYS) {
		const pool = (qualified.length > 0 ? qualified : ids).filter((id) => leaderValue(key, totals[id]!) !== null);
		leaders[key] = rank(pool, (pid) => leaderValue(key, totals[pid]!) ?? 0)
			.slice(0, LEADERS_PER_KEY)
			.map((pid) => ({ playerId: pid, teamId: creditedTeam(state, pid), value: round2(leaderValue(key, totals[pid]!) ?? 0), gp: totals[pid]!.gp }));
	}

	const out: SeasonAwards = { season, mvp, bestWarden, allLeague, leaders };
	if (rookieOfYear !== undefined) out.rookieOfYear = rookieOfYear;
	if (state.pendingOutcome?.finalsMvp) out.finalsMvp = state.pendingOutcome.finalsMvp;
	return out;
};

const round2 = (x: number): number => Math.round(x * 100) / 100;

/** Finals MVP: the champion's best playoff MVP score. RNG-free. */
export const finalsMvpOf = (state: LeagueState, champion: string): string | undefined => {
	const active = state.active;
	if (!active) return undefined;
	const pool = Object.keys(active.playerPlayoffTotals)
		.filter((pid) => (active.playerTeams[pid] ?? []).includes(champion) && state.careers[pid]?.teamId === champion)
		.sort(idOrder);
	return [...pool].sort((a, b) => mvpScore(active.playerPlayoffTotals[b]!, 0) - mvpScore(active.playerPlayoffTotals[a]!, 0) || idOrder(a, b))[0];
};
