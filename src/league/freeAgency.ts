/**
 * The free-agent market.
 *
 * A multi-round sealed-bid market: every unsigned player asks a price from
 * his value, CPU clubs with room and a need bid up to it (a premium at their
 * weakest role), the player takes the most appealing offer (money, plus a
 * pull toward stronger clubs, plus a little taste on his own fork), and an
 * unsigned ask decays each round. The human club's offers enter the same
 * scoring. After the last round every club short of the roster floor or the
 * payroll floor fills up on minimum deals, deterministically.
 */

import type { Rng } from "../rng/Rng";
import { labels } from "../rng/labels";
import { teamStrength } from "../team/strength";
import { CONTRACT_YEARS_MAX, FA_ASK_DECAY, FA_NEED_PREMIUM, FA_PREF_NOISE_SD, FA_PREF_TEAM_STRENGTH, FA_ROUNDS } from "./constants";
import { canSign, capSpace, makeContract, payroll } from "./contracts";
import { addToRoster, freeAgentIds, isHuman, teamOf } from "./roster";
import { roleFit } from "../team/roles";
import { attrsOfPlayer } from "../team/generate";
import { playerName, pushNews, pushTransaction, seasonRng, teamAbbrev } from "./support";
import type { Contract, FaProgress, FaSigning, LeagueState } from "./types";
import { askYears, contractAsk, playerValue, weakestSlot } from "./value";

const idOrder = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

export interface HumanOffer {
	playerId: string;
	amount: number;
	years: number;
}

export interface FaOfferOutcome {
	playerId: string;
	status: "won" | "outbid" | "rejected";
	reason?: string;
	contract?: Contract;
	signedWith?: string;
}

export interface FaRoundResult {
	round: number;
	signings: FaSigning[];
	humanOutcomes: FaOfferOutcome[];
	remaining: number;
}

/** The season the contracts signed here start: the one about to be played. */
const contractSeason = (state: LeagueState): number => state.season + 1;

export const openMarket = (state: LeagueState): FaProgress => {
	const pool = freeAgentIds(state);
	const asks: Record<string, number> = {};
	for (const pid of pool) asks[pid] = contractAsk(playerValue(state.players[pid]!));
	return { season: contractSeason(state), round: 1, asks, pool, signings: [] };
};

const signTo = (state: LeagueState, teamId: string, playerId: string, contract: Contract, mechanism: "market" | "minimum" | "human", round: number, progress?: FaProgress): void => {
	addToRoster(state, teamId, playerId);
	state.careers[playerId]!.contract = contract;
	pushTransaction(state, { kind: "sign", season: contract.startSeason, teamId, playerId, contract, mechanism });
	if (progress) {
		progress.signings.push({ playerId, teamId, contract, round });
		progress.pool = progress.pool.filter((id) => id !== playerId);
		delete progress.asks[playerId];
	}
	pushNews(state, {
		importance: contract.amount >= 10 ? "high" : "low",
		category: "transaction",
		text: `${teamAbbrev(state, teamId)} sign ${playerName(state, playerId)} for ${contract.amount} over ${contract.endSeason - contract.startSeason + 1}.`,
		teamIds: [teamId],
		playerIds: [playerId],
	});
};

/** One market round. Mutates state and `progress`. */
export const runFaRound = (state: LeagueState, progress: FaProgress, humanOffers: readonly HumanOffer[] = []): FaRoundResult => {
	const round = progress.round;
	const season = progress.season;
	const root = seasonRng(state);
	const humanOutcomes: FaOfferOutcome[] = [];
	const signings: FaSigning[] = [];
	const strengths = new Map(state.teamIds.map((t) => [t, state.teams[t]!.roster.length >= 7 ? teamStrength(teamOf(state, t)) : 0]));
	const meanStrength = [...strengths.values()].reduce((s, x) => s + x, 0) / Math.max(1, strengths.size);
	const humanBy = new Map(humanOffers.map((o) => [o.playerId, o]));
	const humanId = state.config.humanTeamId;

	// Reject malformed human offers up front so the agent sees every verdict.
	for (const o of humanOffers) {
		if (!humanId) {
			humanOutcomes.push({ playerId: o.playerId, status: "rejected", reason: "No human club." });
			humanBy.delete(o.playerId);
			continue;
		}
		if (!progress.pool.includes(o.playerId)) {
			humanOutcomes.push({ playerId: o.playerId, status: "rejected", reason: `${o.playerId} is not on the market.` });
			humanBy.delete(o.playerId);
			continue;
		}
		if (!(o.amount >= state.config.contractMin && o.amount <= state.config.contractMax) || !(o.years >= 1 && o.years <= CONTRACT_YEARS_MAX)) {
			humanOutcomes.push({ playerId: o.playerId, status: "rejected", reason: `Offer must be ${state.config.contractMin}..${state.config.contractMax} over 1..${CONTRACT_YEARS_MAX} years.` });
			humanBy.delete(o.playerId);
			continue;
		}
		const check = canSign(state, humanId, o.amount, { season });
		if (!check.ok) {
			humanOutcomes.push({ playerId: o.playerId, status: "rejected", reason: check.error.message });
			humanBy.delete(o.playerId);
			continue;
		}
		if (state.teams[humanId]!.roster.length >= state.config.rosterMax) {
			humanOutcomes.push({ playerId: o.playerId, status: "rejected", reason: `Roster is at the maximum of ${state.config.rosterMax}.` });
			humanBy.delete(o.playerId);
		}
	}

	const ordered = [...progress.pool].sort((a, b) => playerValue(state.players[b]!) - playerValue(state.players[a]!) || idOrder(a, b));
	for (const pid of ordered) {
		const player = state.players[pid]!;
		const ask = progress.asks[pid] ?? contractAsk(playerValue(player));
		const attrs = attrsOfPlayer(player);
		interface Bid {
			teamId: string;
			amount: number;
			years: number;
			appeal: number;
		}
		const bids: Bid[] = [];
		for (const teamId of state.teamIds) {
			if (isHuman(state, teamId)) continue;
			const team = state.teams[teamId]!;
			if (team.roster.length >= state.config.rosterMax) continue;
			const space = capSpace(state, teamId, season);
			const t = teamOf(state, teamId);
			const need = t.players.length >= 7 ? weakestSlot(t.depthChart.starters.slots, t.attrs) : undefined;
			const fillsNeed = need !== undefined && roleFit(attrs, need.role) > need.fit;
			const willing = ask * (fillsNeed ? FA_NEED_PREMIUM : 1);
			const amount = Math.min(space, willing, state.config.contractMax);
			if (amount + 1e-9 < ask) continue;
			if (!canSign(state, teamId, amount, { season }).ok) continue;
			bids.push({ teamId, amount: Math.round(amount * 2) / 2, years: askYears(player.age), appeal: 0 });
		}
		const human = humanBy.get(pid);
		if (human && humanId) bids.push({ teamId: humanId, amount: human.amount, years: human.years, appeal: 0 });
		if (bids.length === 0) {
			progress.asks[pid] = Math.max(state.config.contractMin, Math.round(ask * FA_ASK_DECAY * 2) / 2);
			if (human) humanOutcomes.push({ playerId: pid, status: "outbid", reason: "He is holding out for more; his ask has come down for next round." });
			continue;
		}
		const rng = root.fork(labels.fa(season, round, pid));
		for (const b of bids.sort((x, y) => idOrder(x.teamId, y.teamId))) {
			b.appeal = b.amount + FA_PREF_TEAM_STRENGTH * ((strengths.get(b.teamId) ?? meanStrength) - meanStrength) + rng.gauss(0, FA_PREF_NOISE_SD);
		}
		bids.sort((x, y) => y.appeal - x.appeal || idOrder(x.teamId, y.teamId));
		const winner = bids[0]!;
		const contract = makeContract(winner.amount, winner.years, season);
		const mechanism = winner.teamId === humanId ? "human" : "market";
		signTo(state, winner.teamId, pid, contract, mechanism, round, progress);
		signings.push({ playerId: pid, teamId: winner.teamId, contract, round });
		if (human) {
			if (winner.teamId === humanId) humanOutcomes.push({ playerId: pid, status: "won", contract });
			else humanOutcomes.push({ playerId: pid, status: "outbid", signedWith: winner.teamId, reason: `Signed with ${teamAbbrev(state, winner.teamId)} for ${winner.amount}.` });
		}
	}
	progress.round += 1;
	return { round, signings, humanOutcomes, remaining: progress.pool.length };
};

/** Fill every CPU club short of the roster floor or the payroll floor with minimum deals. RNG-free. */
export const finalizeMarket = (state: LeagueState, progress: FaProgress): void => {
	const season = progress.season;
	for (const teamId of state.teamIds) {
		if (isHuman(state, teamId)) continue;
		const team = state.teams[teamId]!;
		let guard = 0;
		while ((team.roster.length < state.config.rosterMin || payroll(state, teamId, season) < state.config.capFloor) && team.roster.length < state.config.rosterMax && guard++ < 32) {
			const pool = [...progress.pool].sort((a, b) => playerValue(state.players[b]!) - playerValue(state.players[a]!) || idOrder(a, b));
			const pid = pool[0];
			if (!pid) break;
			const underFloor = payroll(state, teamId, season) < state.config.capFloor;
			// A club under the payroll floor may pay the ask; one merely short of bodies pays the minimum.
			const amount = underFloor ? Math.min(progress.asks[pid] ?? state.config.contractMin, state.config.contractMax) : state.config.contractMin;
			const contract = makeContract(amount, askYears(state.players[pid]!.age), season);
			signTo(state, teamId, pid, contract, "minimum", progress.round, progress);
		}
	}
};

export const runCpuFreeAgency = (state: LeagueState, progress: FaProgress): void => {
	while (progress.round <= FA_ROUNDS) runFaRound(state, progress);
	finalizeMarket(state, progress);
};
