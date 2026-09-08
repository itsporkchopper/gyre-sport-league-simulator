/**
 * The free-agent market.
 *
 * A multi-round sealed-bid market: every unsigned player asks a price from
 * his value, CPU clubs with room and a need bid up to it (a premium at their
 * weakest role), the player takes the most appealing offer, and an unsigned
 * ask decays each round. The human club's offers enter the same scoring.
 * After the last round every club short of the roster floor or the payroll
 * floor fills up on minimum deals, deterministically.
 *
 * What makes an offer appealing lives in `appeal.ts`, which also carries the
 * three things this market used not to know about: the club the player has
 * just left, whether a club has won anything lately, and who would coach him.
 * The winning breakdown comes back with the outcome so a human GM who is
 * outbid is told what actually beat him.
 */

import type { Rng } from "../rng/Rng";
import { labels } from "../rng/labels";
import { teamStrength } from "../team/strength";
import { CONTRACT_YEARS_MAX, FA_ASK_DECAY, FA_CONTEND_STARTER_PREMIUM, FA_NEED_PREMIUM, FA_PREF_NOISE_SD, FA_ROUNDS, REBUILD_FA_MAX_AGE, SPEND_SWING } from "./constants";
import { appealOf, clubPrestige, coachDraw, decidingTerm, incumbentOf, type AppealBreakdown } from "./appeal";
import { horizonValue } from "./value";
import { canSign, capSpace, makeContract, payroll, signContract } from "./contracts";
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
	/** What decided it, when a player chose between offers. */
	because?: string;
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

interface Bid {
	teamId: string;
	amount: number;
	years: number;
	appeal: number;
	breakdown?: AppealBreakdown;
}

/** Would this player start for the club at his best role? */
const startsFor = (state: LeagueState, teamId: string, attrs: ReturnType<typeof attrsOfPlayer>): boolean => {
	if (state.teams[teamId]!.roster.length < 7) return true;
	const t = teamOf(state, teamId);
	const need = weakestSlot(t.depthChart.starters.slots, t.attrs);
	return roleFit(attrs, need.role) > need.fit;
};

/**
 * A CPU club's bid: the ask, times the need premium, times the spend lean,
 * times the window (a contender pays up for a starter at its weakest slot,
 * a rebuilder sits out on players past its age line), capped by cap space
 * and what the player is worth at the club's horizon. Years follow window
 * and age. The neutral front office reproduces the old bid.
 */
export const cpuBid = (state: LeagueState, teamId: string, pid: string, ask: number, season: number, wouldStart?: Map<string, boolean>): Bid | undefined => {
	const team = state.teams[teamId]!;
	if (team.roster.length >= state.config.rosterMax) return undefined;
	const player = state.players[pid]!;
	const attrs = attrsOfPlayer(player);
	const fo = team.frontOffice;
	const starts = startsFor(state, teamId, attrs);
	wouldStart?.set(teamId, starts);
	const space = capSpace(state, teamId, season);
	let willing = ask * (starts ? FA_NEED_PREMIUM : 1);
	let years = askYears(player.age);
	if (fo) {
		if (fo.window === "rebuild" && player.age > REBUILD_FA_MAX_AGE && ask > state.config.contractMin) return undefined;
		willing *= 1 + SPEND_SWING * (fo.spend - 0.5);
		if (fo.window === "contend" && starts) willing *= FA_CONTEND_STARTER_PREMIUM / FA_NEED_PREMIUM;
		// Never above what he is worth to us at our horizon, with a little room for a need.
		const worth = contractAsk(horizonValue(state, teamId, pid)) * (starts ? 1.2 : 1.05);
		willing = Math.min(willing, Math.max(ask, worth));
		if (fo.window === "rebuild" && player.age <= 25) years = Math.min(CONTRACT_YEARS_MAX, years + 1);
		if (fo.window === "contend" && player.age >= 30) years = Math.max(1, years - 1);
	}
	const amount = Math.min(space, willing, state.config.contractMax);
	if (amount + 1e-9 < ask) return undefined;
	if (!canSign(state, teamId, amount, { season }).ok) return undefined;
	return { teamId, amount: Math.round(amount * 2) / 2, years, appeal: 0 };
};

/** One market round. Mutates state and `progress`. The human club bids by CPU policy on autopilot. */
export const runFaRound = (state: LeagueState, progress: FaProgress, humanOffers: readonly HumanOffer[] = [], cpuHuman = false): FaRoundResult => {
	const round = progress.round;
	const season = progress.season;
	const root = seasonRng(state);
	const humanOutcomes: FaOfferOutcome[] = [];
	const signings: FaSigning[] = [];
	const strengths = new Map(state.teamIds.map((t) => [t, state.teams[t]!.roster.length >= 7 ? teamStrength(teamOf(state, t)) : 0]));
	const meanStrength = [...strengths.values()].reduce((s, x) => s + x, 0) / Math.max(1, strengths.size);
	// Prestige and coaching are read as deviations from the league, exactly as
	// strength already was, so neither can lift every offer in the market at once.
	const prestige = new Map(state.teamIds.map((t) => [t, clubPrestige(state, t)]));
	const meanPrestige = [...prestige.values()].reduce((s, x) => s + x, 0) / Math.max(1, prestige.size);
	const draws = new Map(state.teamIds.map((t) => [t, coachDraw(state, t)]));
	const meanDraw = [...draws.values()].reduce((s, x) => s + x, 0) / Math.max(1, draws.size);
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
			continue;
		}
		// The ask is a reserve price, not a suggestion. `cpuBid` walks away below it
		// (line: `if (amount + 1e-9 < ask) return undefined`), and the human offer
		// went straight into the bid list, so in a round where no CPU club could bid
		// -- routine late, when clubs are capped or full -- a 1 beat an ask of 13.
		const reserve = progress.asks[o.playerId] ?? contractAsk(playerValue(state.players[o.playerId]!));
		if (o.amount + 1e-9 < reserve) {
			humanOutcomes.push({ playerId: o.playerId, status: "rejected", reason: `${playerName(state, o.playerId)} is asking ${reserve}; ${o.amount} will not be considered.` });
			humanBy.delete(o.playerId);
		}
	}

	const ordered = [...progress.pool].sort((a, b) => playerValue(state.players[b]!) - playerValue(state.players[a]!) || idOrder(a, b));
	for (const pid of ordered) {
		const player = state.players[pid]!;
		const ask = progress.asks[pid] ?? contractAsk(playerValue(player));
		const attrs = attrsOfPlayer(player);
		const bids: Bid[] = [];
		const wouldStart = new Map<string, boolean>();
		for (const teamId of state.teamIds) {
			if (isHuman(state, teamId) && !cpuHuman) continue;
			const bid = cpuBid(state, teamId, pid, ask, season, wouldStart);
			if (bid) bids.push(bid);
		}
		const human = humanBy.get(pid);
		if (human && humanId) bids.push({ teamId: humanId, amount: human.amount, years: human.years, appeal: 0 });
		if (bids.length === 0) {
			progress.asks[pid] = Math.max(state.config.contractMin, Math.round(ask * FA_ASK_DECAY * 2) / 2);
			if (human) humanOutcomes.push({ playerId: pid, status: "outbid", reason: "He is holding out for more; his ask has come down for next round." });
			continue;
		}
		const rng = root.fork(labels.fa(season, round, pid));
		const incumbent = incumbentOf(state, pid);
		for (const b of bids.sort((x, y) => idOrder(x.teamId, y.teamId))) {
			const starts = wouldStart.get(b.teamId) ?? startsFor(state, b.teamId, attrs);
			const fo = state.teams[b.teamId]?.frontOffice;
			b.breakdown = appealOf({
				amount: b.amount,
				strengthAboveMean: (strengths.get(b.teamId) ?? meanStrength) - meanStrength,
				starts,
				...(incumbent && incumbent.teamId === b.teamId ? { incumbentSeasons: incumbent.seasons } : {}),
				...(incumbent && incumbent.teamId === b.teamId && fo ? { loyaltyLean: fo.loyalty } : {}),
				prestigeAboveMean: (prestige.get(b.teamId) ?? meanPrestige) - meanPrestige,
				coachAboveMean: (draws.get(b.teamId) ?? meanDraw) - meanDraw,
				taste: rng.gauss(0, FA_PREF_NOISE_SD),
			});
			b.appeal = b.breakdown.total;
		}
		bids.sort((x, y) => y.appeal - x.appeal || idOrder(x.teamId, y.teamId));
		const winner = bids[0]!;
		const contract = signContract(state, winner.amount, winner.years, season);
		const mechanism = winner.teamId === humanId && !cpuHuman ? "human" : "market";
		signTo(state, winner.teamId, pid, contract, mechanism, round, progress);
		signings.push({ playerId: pid, teamId: winner.teamId, contract, round });
		if (human) {
			if (winner.teamId === humanId) humanOutcomes.push({ playerId: pid, status: "won", contract });
			else {
				const term = winner.breakdown ? decidingTerm(winner.breakdown) : undefined;
				const outcome: FaOfferOutcome = { playerId: pid, status: "outbid", signedWith: winner.teamId, reason: `Signed with ${teamAbbrev(state, winner.teamId)} for ${winner.amount}.` };
				if (term) outcome.because = term.name;
				humanOutcomes.push(outcome);
			}
		}
	}
	progress.round += 1;
	return { round, signings, humanOutcomes, remaining: progress.pool.length };
};

/** Fill every CPU club short of the roster floor or the payroll floor with minimum deals. RNG-free. */
export const finalizeMarket = (state: LeagueState, progress: FaProgress, cpuHuman = false): void => {
	const season = progress.season;
	for (const teamId of state.teamIds) {
		if (isHuman(state, teamId) && !cpuHuman) continue;
		const team = state.teams[teamId]!;
		let guard = 0;
		while ((team.roster.length < state.config.rosterMin || payroll(state, teamId, season) < state.config.capFloor) && team.roster.length < state.config.rosterMax && guard++ < 32) {
			const pool = [...progress.pool].sort((a, b) => horizonValue(state, teamId, b) - horizonValue(state, teamId, a) || idOrder(a, b));
			const pid = pool[0];
			if (!pid) break;
			const underFloor = payroll(state, teamId, season) < state.config.capFloor;
			// A club under the payroll floor may pay the ask; one merely short of bodies pays the minimum.
			const amount = underFloor ? Math.min(progress.asks[pid] ?? state.config.contractMin, state.config.contractMax) : state.config.contractMin;
			const contract = signContract(state, amount, askYears(state.players[pid]!.age), season);
			signTo(state, teamId, pid, contract, "minimum", progress.round, progress);
		}
	}
};

export const runCpuFreeAgency = (state: LeagueState, progress: FaProgress, cpuHuman = false): void => {
	while (progress.round <= FA_ROUNDS) runFaRound(state, progress, [], cpuHuman);
	finalizeMarket(state, progress, cpuHuman);
};
