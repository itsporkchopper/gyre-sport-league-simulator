/**
 * The draft: class, lottery, order, and CPU selection.
 *
 * New talent enters only here. The class is minted with the generator at
 * draft age (so the age curve already makes rookies raw); the lottery is a
 * weighted draw without replacement over the non-playoff clubs; the order
 * puts the rest worst-first and the playoff clubs by how early they went
 * out. A CPU pick is value plus youth plus need plus a little noise on the
 * club's own fork, so adding a club never shifts another's pick.
 */

import type { GyreAttributes } from "../attributes/derive";
import { generatePlayer } from "../player/generate";
import type { Rng } from "../rng/Rng";
import { labels } from "../rng/labels";
import { attrsOfPlayer } from "../team/generate";
import { roleFit } from "../team/roles";
import { DRAFT_AGE_RANGE, DRAFT_PICK_NOISE_SD, DRAFT_QUALITY_SD, GROWTH_CLAMP, LOTTERY_PICKS, LOTTERY_WEIGHTS, TRADE_YOUTH_AGE, TRADE_YOUTH_PREMIUM } from "./constants";
import { teamOf } from "./roster";
import { standingsTable } from "./standings";
import { seasonRng } from "./support";
import type { DraftSlot, LeagueState, LotteryResult, PlayerCareer, SeasonOutcome } from "./types";
import { valueOfAttrs, weakestSlot } from "./value";

const idOrder = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Mint `size` prospects for `draftSeason`; returns their ids. */
export const mintDraftClass = (state: LeagueState, draftSeason: number, size: number): string[] => {
	const root = seasonRng(state);
	const ids: string[] = [];
	for (let i = 0; i < size; i++) {
		const seq = state.nextProspectSeq++;
		const id = `d${draftSeason}-${String(seq).padStart(4, "0")}`;
		const quality = root.fork(labels.draftQuality(id)).gaussTruncated(1, DRAFT_QUALITY_SD, 0.75, 1.25);
		const player = generatePlayer(root.fork(labels.genPlayer(id)), { id, quality, ageRange: [DRAFT_AGE_RANGE[0], DRAFT_AGE_RANGE[1]] });
		const career: PlayerCareer = {
			playerId: id,
			status: "active",
			growth: root.fork(labels.growth(id)).gaussClamped(0, 1, -GROWTH_CLAMP, GROWTH_CLAMP),
			majorsThisSeason: 0,
			seasons: [],
			awards: [],
		};
		state.players[id] = player;
		state.careers[id] = career;
		ids.push(id);
	}
	return ids;
};

/** Weighted draw without replacement; returns the winners in draw order. */
export const runLottery = (rng: Rng, entrants: readonly { teamId: string; weight: number }[], picks: number): string[] => {
	const pool = entrants.map((e) => ({ ...e }));
	const winners: string[] = [];
	while (winners.length < picks && pool.length > 0) {
		const w = rng.weightedPick(pool, pool.map((e) => e.weight));
		winners.push(w.teamId);
		pool.splice(pool.indexOf(w), 1);
	}
	return winners;
};

/** Club order for round one (lottery applied) and later rounds (pure record). */
export interface DraftOrder {
	lottery: LotteryResult;
	roundOne: string[];
	laterRounds: string[];
}

export const draftOrderOf = (state: LeagueState, outcome: SeasonOutcome, draftSeason: number): DraftOrder => {
	const active = state.active;
	if (!active) throw new Error("draftOrderOf: no active season");
	const table = standingsTable(state.teamIds, active.results);
	const rankOf = new Map(table.map((r, i) => [r.teamId, i]));
	const playoff = new Set(outcome.seeds);
	// Non-playoff clubs, worst first.
	const nonPlayoff = table.filter((r) => !playoff.has(r.teamId)).map((r) => r.teamId).reverse();
	// Playoff clubs: earliest exit first, then worse table position first; runner-up and champion last.
	const rest = outcome.seeds
		.filter((t) => t !== outcome.champion && t !== outcome.runnerUp)
		.sort((a, b) => (outcome.eliminatedRound[a] ?? 0) - (outcome.eliminatedRound[b] ?? 0) || (rankOf.get(b) ?? 0) - (rankOf.get(a) ?? 0) || idOrder(a, b));
	const playoffOrder = [...rest, outcome.runnerUp, outcome.champion].filter((t, i, arr) => arr.indexOf(t) === i);
	const entrants = nonPlayoff.map((teamId, i) => ({ teamId, weight: LOTTERY_WEIGHTS[i] ?? 1 }));
	const winners = runLottery(seasonRng(state).fork(labels.lottery(draftSeason)), entrants, Math.min(LOTTERY_PICKS, entrants.length));
	const lottery: LotteryResult = { season: draftSeason, entrants, winners };
	const roundOne = [...winners, ...nonPlayoff.filter((t) => !winners.includes(t)), ...playoffOrder];
	const laterRounds = [...nonPlayoff, ...playoffOrder];
	return { lottery, roundOne, laterRounds };
};

export const buildDraftSlots = (order: DraftOrder, rounds: number): DraftSlot[] => {
	const slots: DraftSlot[] = [];
	let overall = 1;
	for (let round = 1; round <= rounds; round++) {
		const clubs = round === 1 ? order.roundOne : order.laterRounds;
		clubs.forEach((teamId, i) => slots.push({ round, pick: i + 1, overall: overall++, teamId }));
	}
	return slots;
};

/** Value plus youth premium plus a need bonus for the club's weakest role, plus noise. */
export const cpuPick = (rng: Rng, state: LeagueState, teamId: string, prospects: readonly string[]): string => {
	const team = teamOf(state, teamId);
	const need = team.players.length >= 7 ? weakestSlot(team.depthChart.starters.slots, team.attrs) : undefined;
	let best: { id: string; score: number } | undefined;
	for (const id of [...prospects].sort(idOrder)) {
		const p = state.players[id];
		if (!p) continue;
		const attrs: GyreAttributes = attrsOfPlayer(p);
		let score = valueOfAttrs(attrs) + TRADE_YOUTH_PREMIUM * Math.max(0, TRADE_YOUTH_AGE - p.age) + rng.gauss(0, DRAFT_PICK_NOISE_SD);
		if (need) score += 0.15 * Math.max(0, roleFit(attrs, need.role) - need.fit);
		if (!best || score > best.score) best = { id, score };
	}
	if (!best) throw new Error(`cpuPick: no prospects left for ${teamId}`);
	return best.id;
};
