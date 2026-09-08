/**
 * Season awards, with no randomness.
 *
 * Awards are a pure read of the season's folded totals and the final table,
 * so running them twice gives the same names and they can never shift a
 * stream. Every ranking breaks ties by player id ascending. A race that
 * cannot be held honestly (no qualified rookie) is omitted, never decided.
 *
 * The slate used to be MVP, Best Warden, Rookie of the Year and one
 * All-League seven, which left the whole defensive and improvement side of the
 * season unrecorded and gave a reader a winner with no idea how close the race
 * had been. It now also names a Defender of the Year (open-play work, since
 * Best Warden already honours the bands), a Most Improved judged on the gain
 * over last season's own line, an All-Rookie and an All-League second seven,
 * and a Coach of the Year measured against what the roster's strength said to
 * expect rather than against the raw table. Every individual race publishes a
 * ballot: the top five with their scores and their share of the field.
 */

import { roleFits } from "../team/roles";
import { SLOT_IDS, SLOT_ROLE, type Role, type SlotId } from "../team/types";
import {
	AWARD_MIN_GP_SHARE,
	AWARD_WARDEN_MIN_SECONDS_SHARE,
	DEFENSIVE_WEIGHTS,
	FULL_MATCH_SEC,
	IMPROVED_MIN_GAIN,
	IMPROVED_MIN_PRIOR_GP_SHARE,
	LEADERS_PER_KEY,
	MVP_WEIGHTS,
	VOTES_PER_AWARD,
	WARDEN_WEIGHTS,
} from "./constants";
import { expectedWins } from "./coaches";
import { strengthShares } from "./frontOffice";
import { teamOf } from "./roster";
import { asPlayerLine } from "./stats";
import { LEADER_KEYS, type AwardVote, type BallotId, type CoachAward, type LeaderEntry, type LeaderKey, type LeagueState, type PlayerTotals, type SeasonAwards } from "./types";
import { wardenBlockRate } from "../stats/derived";
import { leaderRound, leaderValue } from "./leaders";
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
	WARDEN_WEIGHTS.blocksAsWarden * t.blocksAsWarden +
	WARDEN_WEIGHTS.onAxisBlocks * t.wardenOnAxisBlocks +
	WARDEN_WEIGHTS.blockRate * (wardenBlockRate(asPlayerLine(t)) ?? 0) +
	WARDEN_WEIGHTS.plusMinus * t.plusMinus;

/**
 * Open-play defence. A block made in the bands counts at a discount because
 * Best Warden already pays for it in full, and fouls are charged because
 * fouling is how a beaten defender makes his numbers look busy.
 */
export const defensiveScore = (t: PlayerTotals): number =>
	DEFENSIVE_WEIGHTS.intercepts * t.intercepts +
	DEFENSIVE_WEIGHTS.strips * t.strips +
	DEFENSIVE_WEIGHTS.blocksOpenPlay * Math.max(0, t.blocks - t.blocksAsWarden) +
	DEFENSIVE_WEIGHTS.blocksAsWarden * t.blocksAsWarden +
	DEFENSIVE_WEIGHTS.spoutsCollectedOpp * t.spoutsCollectedOpp +
	DEFENSIVE_WEIGHTS.fouls * t.fouls;

/**
 * Ballot shares: a softmax over the field at a temperature of one standard
 * deviation of the scores on it.
 *
 * There is no electorate to poll -- awards are RNG-free -- so this is not a
 * simulated vote. It is a scale-invariant reading of how close the race was: a
 * runaway winner takes most of the share, a two-horse race splits it. A field
 * with no spread at all splits evenly, which is the honest answer.
 */
export const ballotShares = (scores: readonly number[]): number[] => {
	if (scores.length === 0) return [];
	const mean = scores.reduce((a, b) => a + b, 0) / scores.length;
	const sd = Math.sqrt(scores.reduce((a, b) => a + (b - mean) ** 2, 0) / scores.length);
	if (!(sd > 0)) return scores.map(() => 1 / scores.length);
	const exps = scores.map((x) => Math.exp((x - Math.max(...scores)) / sd));
	const sum = exps.reduce((a, b) => a + b, 0);
	return exps.map((x) => x / sum);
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

	const defencePool = qualified.length > 0 ? qualified : ids;
	const defender = rank(defencePool, (pid) => defensiveScore(totals[pid]!))[0];

	/**
	 * Most Improved is judged per APPEARANCE, against the player's own line
	 * last season -- a player who simply played more games is not improved, he
	 * is available. The prior season needs only a quarter of the matchdays,
	 * because the classic improved player is one who was hurt or buried last
	 * year, and a rookie has no prior line and cannot enter.
	 */
	const priorMinGp = Math.ceil(IMPROVED_MIN_PRIOR_GP_SHARE * active.regularMatchdays);
	const priorLine = (pid: string): PlayerTotals | undefined => {
		const prior = state.careers[pid]?.seasons.find((x) => x.season === season - 1);
		return prior && prior.regular.gp >= priorMinGp ? prior.regular : undefined;
	};
	const improvementScore = (pid: string): number => {
		const now = totals[pid]!;
		const before = priorLine(pid);
		if (!before || now.gp === 0) return Number.NEGATIVE_INFINITY;
		return mvpScore(now, 0) / now.gp - mvpScore(before, 0) / before.gp;
	};
	const improvedPool = qualified.filter((pid) => priorLine(pid) !== undefined);
	const improvedOrder = rank(improvedPool, improvementScore);
	const mostImproved = improvedOrder[0] !== undefined && improvementScore(improvedOrder[0]) >= IMPROVED_MIN_GAIN ? improvedOrder[0] : undefined;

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
	// A Warden is judged on Warden work; everyone else on the MVP score.
	const scoreOf = (pid: string): number => (roleFor(pid) === "W" ? wardenScore(totals[pid]!) : mvpScore(totals[pid]!, winsOf(pid)));

	/**
	 * Fill a seven by slot from an ordered pool, skipping anyone already taken
	 * by an earlier seven. `taken` is shared across calls, so the second team
	 * is the best remaining player at each slot rather than a copy of the
	 * first. Returns undefined when the pool cannot fill all seven, so a thin
	 * rookie class omits its seven rather than padding it out with the same
	 * name twice.
	 */
	const sevenFrom = (order: readonly string[], taken: Set<string>): Record<SlotId, string> | undefined => {
		const seven = {} as Record<SlotId, string>;
		for (const s of SLOT_IDS) {
			const role = SLOT_ROLE[s];
			const pool = order.filter((pid) => !taken.has(pid) && roleFor(pid) === role);
			const pick = rank(pool, scoreOf)[0] ?? order.find((pid) => !taken.has(pid));
			if (pick === undefined) return undefined;
			seven[s] = pick;
			taken.add(pick);
		}
		return seven;
	};

	const taken = new Set<string>();
	// The first seven always fills: the MVP order is never empty, and the
	// fallback re-uses the MVP rather than leaving a slot open.
	const allLeague = sevenFrom(mvpOrder, taken) ?? (Object.fromEntries(SLOT_IDS.map((s) => [s, mvp])) as Record<SlotId, string>);
	const allLeagueSecond = sevenFrom(mvpOrder, taken);
	const allRookie = sevenFrom(rank(rookies, (pid) => mvpScore(totals[pid]!, winsOf(pid))), new Set());

	const leaders = {} as Record<LeaderKey, LeaderEntry[]>;
	for (const key of LEADER_KEYS) {
		const pool = (qualified.length > 0 ? qualified : ids).filter((id) => leaderValue(key, totals[id]!) !== null);
		leaders[key] = rank(pool, (pid) => leaderValue(key, totals[pid]!) ?? 0)
			.slice(0, LEADERS_PER_KEY)
			.map((pid) => ({ playerId: pid, teamId: creditedTeam(state, pid), value: leaderRound(key, leaderValue(key, totals[pid]!) ?? 0), gp: totals[pid]!.gp }));
	}

	const ballot = (pool: readonly string[], score: (pid: string) => number): AwardVote[] => {
		const top = rank(pool, score).slice(0, VOTES_PER_AWARD);
		const scores = top.map(score);
		const shares = ballotShares(scores);
		return top.map((pid, i) => ({ playerId: pid, teamId: creditedTeam(state, pid), score: round2(scores[i]!), share: round3(shares[i]!) }));
	};
	const ballots: Partial<Record<BallotId, AwardVote[]>> = {
		mvp: ballot(qualified.length > 0 ? qualified : ids, (pid) => mvpScore(totals[pid]!, winsOf(pid))),
		bestWarden: ballot(wardenPool.length > 0 ? wardenPool : mvpOrder.slice(0, VOTES_PER_AWARD), (pid) => wardenScore(totals[pid]!)),
		defender: ballot(defencePool, (pid) => defensiveScore(totals[pid]!)),
	};
	if (rookies.length > 0) ballots.rookieOfYear = ballot(rookies, (pid) => mvpScore(totals[pid]!, winsOf(pid)));
	if (improvedPool.length > 0) ballots.mostImproved = ballot(improvedPool, improvementScore);

	const out: SeasonAwards = { season, mvp, bestWarden, allLeague, leaders, ballots };
	if (rookieOfYear !== undefined) out.rookieOfYear = rookieOfYear;
	if (defender !== undefined) out.defender = defender;
	if (mostImproved !== undefined) out.mostImproved = mostImproved;
	if (allLeagueSecond) out.allLeagueSecond = allLeagueSecond;
	if (allRookie) out.allRookie = allRookie;
	const coach = coachOfTheYear(state);
	if (coach) out.coachOfYear = coach;
	if (state.pendingOutcome?.finalsMvp) out.finalsMvp = state.pendingOutcome.finalsMvp;
	return out;
};

const round2 = (x: number): number => Math.round(x * 100) / 100;
const round3 = (x: number): number => Math.round(x * 1000) / 1000;

/**
 * Coach of the Year: the largest win total ABOVE what the roster's strength
 * said to expect.
 *
 * The raw table would hand it to whoever inherited the best squad. `expected`
 * is the same figure the owners use when they decide whether to keep a man
 * (`reviewCoaches`), so the award and the sack are judged on one yardstick.
 * Wins are read off `teamTotals` rather than the club's history line, because
 * awards run before that line is written.
 */
export const coachOfTheYear = (state: LeagueState): CoachAward | undefined => {
	const active = state.active;
	if (!active || !state.coaches) return undefined;
	const shares = strengthShares(state);
	const matches = active.regularMatchdays;
	let best: CoachAward | undefined;
	for (const teamId of [...state.teamIds].sort(idOrder)) {
		const coachId = state.teams[teamId]?.coachId;
		if (!coachId || !state.coaches[coachId]) continue;
		const wins = active.teamTotals[teamId]?.wins;
		if (wins === undefined) continue;
		const expected = expectedWins(shares.get(teamId) ?? 0.5, matches);
		if (!best || wins - expected > best.wins - best.expected + 1e-9) best = { coachId, teamId, wins, expected };
	}
	return best;
};


/** Finals MVP: the champion's best playoff MVP score. RNG-free. */
export const finalsMvpOf = (state: LeagueState, champion: string): string | undefined => {
	const active = state.active;
	if (!active) return undefined;
	const pool = Object.keys(active.playerPlayoffTotals)
		.filter((pid) => (active.playerTeams[pid] ?? []).includes(champion) && state.careers[pid]?.teamId === champion)
		.sort(idOrder);
	return [...pool].sort((a, b) => mvpScore(active.playerPlayoffTotals[b]!, 0) - mvpScore(active.playerPlayoffTotals[a]!, 0) || idOrder(a, b))[0];
};
