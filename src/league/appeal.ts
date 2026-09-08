/**
 * Why a player signs where he signs.
 *
 * The free-agent market scored an offer on money, a pull toward stronger
 * clubs, whether he would start, and a little taste. That left three things a
 * player obviously cares about out of the model entirely: the club he had just
 * left, whether that club or any other had ever won anything, and the man who
 * would coach him. A ten-year one-club player walked for half a salary unit,
 * and a perennial champion recruited no better than the club that finished
 * last.
 *
 * Every new term is centred on the LEAGUE, not on an absolute -- prestige and
 * coaching are deviations from the league mean, the way club strength already
 * was -- so none of them inflates every offer at once, a league with no
 * history behind it reproduces the old market exactly, and the terms stay
 * comparable across leagues of different sizes and ages.
 *
 * The breakdown is returned rather than summed away so the market can tell a
 * human GM WHY he was outbid, which is the difference between a result and a
 * lesson.
 */

import {
	COACH_DRAW_FULL,
	FA_HISTORY_SEASONS,
	FA_LOYALTY_FULL_SEASONS,
	FA_PREF_COACH,
	FA_PREF_LOYALTY,
	FA_PREF_OPPORTUNITY,
	FA_PREF_TEAM_STRENGTH,
	FA_PREF_WINNING,
	PRESTIGE_CHAMPION,
	PRESTIGE_PLAYOFF_BASE,
	PRESTIGE_PLAYOFF_PER_ROUND,
	PRESTIGE_RUNNER_UP,
} from "./constants";
import type { FranchiseSeasonLine, LeagueState } from "./types";

/** What one season at a club is worth to a recruit reading the record book. */
export const seasonPrestige = (line: FranchiseSeasonLine): number => {
	if (line.champion) return PRESTIGE_CHAMPION;
	if (line.runnerUp) return PRESTIGE_RUNNER_UP;
	if (line.playoffRound === undefined) return 0;
	return PRESTIGE_PLAYOFF_BASE + PRESTIGE_PLAYOFF_PER_ROUND * (line.playoffRound - 1);
};

/**
 * A club's pull from its recent record. Zero for a club with no history, which
 * is every club in a league's first offseason.
 */
export const clubPrestige = (state: LeagueState, teamId: string): number => {
	const history = state.teams[teamId]?.history ?? [];
	const recent = history.slice(-FA_HISTORY_SEASONS);
	if (recent.length === 0) return 0;
	return recent.reduce((a, l) => a + seasonPrestige(l), 0) / recent.length;
};

/**
 * A coach's pull: how far his clubs have finished above what their rosters
 * said to expect, per match, capped where a reputation stops growing. Zero
 * for a club with no coach and for a coach with no seasons behind him.
 */
export const coachDraw = (state: LeagueState, teamId: string): number => {
	const coachId = state.teams[teamId]?.coachId;
	const record = coachId ? state.coaches?.[coachId]?.record : undefined;
	if (!record || record.length === 0) return 0;
	const matches = state.active?.regularMatchdays ?? 0;
	if (matches <= 0) return 0;
	const over = record.reduce((a, r) => a + (r.wins - r.expected), 0) / record.length / matches;
	return Math.max(-1, Math.min(1, over / COACH_DRAW_FULL));
};

/** The last club a player appeared for, or undefined if he has never played. */
export const incumbentOf = (state: LeagueState, playerId: string): { teamId: string; seasons: number } | undefined => {
	const lines = state.careers[playerId]?.seasons ?? [];
	const last = lines.at(-1)?.teamIds.at(-1);
	if (!last) return undefined;
	let seasons = 0;
	for (let i = lines.length - 1; i >= 0; i--) {
		if (!lines[i]!.teamIds.includes(last)) break;
		seasons += 1;
	}
	return { teamId: last, seasons };
};

export interface AppealBreakdown {
	money: number;
	strength: number;
	opportunity: number;
	loyalty: number;
	winning: number;
	coach: number;
	taste: number;
	total: number;
}

export interface AppealInputs {
	amount: number;
	/** The club's strength less the league mean; the term this scale was built around. */
	strengthAboveMean: number;
	starts: boolean;
	/** Set when this club is the one the player has just left. */
	incumbentSeasons?: number;
	/** How hard the club holds on to its own; absent means no front office and no loyalty term. */
	loyaltyLean?: number;
	/** Club prestige and coach draw, each already less the league mean. */
	prestigeAboveMean: number;
	coachAboveMean: number;
	taste: number;
}

export const appealOf = (x: AppealInputs): AppealBreakdown => {
	const money = x.amount;
	const strength = FA_PREF_TEAM_STRENGTH * x.strengthAboveMean;
	const opportunity = x.starts ? FA_PREF_OPPORTUNITY : 0;
	const tenure = Math.min(1, (x.incumbentSeasons ?? 0) / FA_LOYALTY_FULL_SEASONS);
	// A club with no front office courts its own no harder than anyone else's.
	const loyalty = x.loyaltyLean === undefined ? 0 : FA_PREF_LOYALTY * (0.5 + x.loyaltyLean) * tenure;
	const winning = FA_PREF_WINNING * x.prestigeAboveMean;
	const coach = FA_PREF_COACH * x.coachAboveMean;
	const total = money + strength + opportunity + loyalty + winning + coach + x.taste;
	return { money, strength, opportunity, loyalty, winning, coach, taste: x.taste, total };
};

/** The single term that most separated this offer from the field, for a one-line explanation. */
export const decidingTerm = (a: AppealBreakdown): { name: string; value: number } => {
	const terms: { name: string; value: number }[] = [
		{ name: "the money", value: a.money },
		{ name: "the squad around him", value: a.strength },
		{ name: "the chance to start", value: a.opportunity },
		{ name: "loyalty to his club", value: a.loyalty },
		{ name: "the club's recent record", value: a.winning },
		{ name: "the coach", value: a.coach },
	];
	// Money is always the largest term in absolute size and never explains a
	// choice on its own, so it only wins when nothing else moved at all.
	const others = terms.slice(1).sort((p, q) => q.value - p.value);
	const best = others[0]!;
	return best.value > 1e-9 ? best : terms[0]!;
};
