/**
 * The draft: class, lottery, order, and CPU selection.
 *
 * New talent enters only here. The class is minted with the generator at
 * draft age (so the age curve already makes rookies raw); the lottery is a
 * weighted draw without replacement over the non-playoff clubs; the order
 * puts the rest worst-first and the playoff clubs by how early they went
 * out. A CPU pick is value plus youth plus need plus the club's own read of
 * the man, so adding a club never shifts another's pick.
 *
 * A class has a shape. It is stronger or weaker than the last one, it has a
 * top tier and a long tail rather than one bell curve, and it is short of one
 * role and long on another -- so the scarcity term in `cpuPick` measures a
 * shortage that exists rather than one the draw happened not to produce. The
 * tiers are chosen to leave the class MEAN and SPREAD where they were, so this
 * redistributes the same population instead of moving league balance.
 */

import type { GyreAttributes } from "../attributes/derive";
import { generatePlayer } from "../player/generate";
import type { Rng } from "../rng/Rng";
import { labels } from "../rng/labels";
import { attrsOfPlayer } from "../team/generate";
import { roleFit } from "../team/roles";
import {
	DRAFT_AGE_RANGE,
	DRAFT_BOARD_NOISE_SD,
	DRAFT_CLASS_STRENGTH_CLAMP,
	DRAFT_CLASS_STRENGTH_SD,
	DRAFT_HORIZON_MIN,
	DRAFT_QUALITY_RANGE,
	DRAFT_ROLE_GLUT_MULT,
	DRAFT_ROLE_SCARCE_MULT,
	DRAFT_SCARCITY_GAIN,
	DRAFT_SCARCITY_POOL,
	DRAFT_TIERS,
	GROWTH_CLAMP,
	LOTTERY_DECAY,
	LOTTERY_FLAT_TOP,
	LOTTERY_MIN_WEIGHT,
	LOTTERY_PICKS_MAX,
	LOTTERY_PICKS_SHARE,
	LOTTERY_TOP_WEIGHT,
	TRADE_YOUTH_AGE,
	TRADE_YOUTH_PREMIUM,
} from "./constants";
import { MOLDS, type ArchetypeId, type IntendedRole } from "../player/archetypes";
import { horizonOf } from "./frontOffice";
import { teamOf } from "./roster";
import { standingsTable } from "./standings";
import { seasonRng } from "./support";
import type { DraftSlot, LeagueState, LotteryResult, PlayerCareer, SeasonOutcome } from "./types";
import { growthRead, projectedValue, valueOfAttrs, weakestSlot } from "./value";

const idOrder = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** The roles a class is short of and long on, and how far above or below the league it is. */
export interface DraftClassShape {
	strength: number;
	scarce: IntendedRole;
	glut: IntendedRole;
}

const SHAPED_ROLES: readonly IntendedRole[] = ["W", "P", "S", "A", "R"];

/**
 * The shape of a class, drawn once on the class's own fork so a club minted
 * later cannot move it. `scarce` and `glut` are always distinct.
 */
export const draftClassShape = (rng: Rng): DraftClassShape => {
	const strength = rng.gaussClamped(0, DRAFT_CLASS_STRENGTH_SD, -DRAFT_CLASS_STRENGTH_CLAMP, DRAFT_CLASS_STRENGTH_CLAMP);
	const scarce = SHAPED_ROLES[Math.min(SHAPED_ROLES.length - 1, Math.floor(rng.next() * SHAPED_ROLES.length))]!;
	const others = SHAPED_ROLES.filter((r) => r !== scarce);
	const glut = others[Math.min(others.length - 1, Math.floor(rng.next() * others.length))]!;
	return { strength, scarce, glut };
};

/** Draw a prospect's talent tier, then his quality inside it. */
export const drawQuality = (rng: Rng, strength: number): number => {
	const roll = rng.next();
	let acc = 0;
	for (const tier of DRAFT_TIERS) {
		acc += tier.share;
		if (roll < acc || tier === DRAFT_TIERS[DRAFT_TIERS.length - 1]) {
			return rng.gaussTruncated(tier.center + strength, tier.sd, DRAFT_QUALITY_RANGE[0], DRAFT_QUALITY_RANGE[1]);
		}
	}
	return 1;
};

/** The mold mix for a class: the scarce role rarer, the glut role commoner. */
export const drawMold = (rng: Rng, shape: DraftClassShape): ArchetypeId =>
	rng.weightedPick(
		MOLDS,
		MOLDS.map((m) => m.weight * (m.role === shape.scarce ? DRAFT_ROLE_SCARCE_MULT : m.role === shape.glut ? DRAFT_ROLE_GLUT_MULT : 1)),
	).id;

/** Mint `size` prospects for `draftSeason`; returns their ids. */
export const mintDraftClass = (state: LeagueState, draftSeason: number, size: number): string[] => {
	const root = seasonRng(state);
	const shape = draftClassShape(root.fork(labels.draftClass(draftSeason)));
	const ids: string[] = [];
	for (let i = 0; i < size; i++) {
		const seq = state.nextProspectSeq++;
		const id = `d${draftSeason}-${String(seq).padStart(4, "0")}`;
		const quality = drawQuality(root.fork(labels.draftQuality(id)), shape.strength);
		const archetype = drawMold(root.fork(labels.draftMold(id)), shape);
		const player = generatePlayer(root.fork(labels.genPlayer(id)), { id, quality, archetype, ageRange: [DRAFT_AGE_RANGE[0], DRAFT_AGE_RANGE[1]] });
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

/**
 * A club's lottery weight by its place in the non-playoff order, worst first.
 *
 * The worst few share the top weight so there is no prize for finishing last
 * rather than third-last, then the odds decay geometrically to a floor. This
 * is generated rather than listed, so a league of any size has real odds all
 * the way down instead of a tail of clubs that all weigh 1.
 */
export const lotteryWeight = (index: number): number =>
	index < LOTTERY_FLAT_TOP ? LOTTERY_TOP_WEIGHT : Math.max(LOTTERY_MIN_WEIGHT, Math.round(LOTTERY_TOP_WEIGHT * LOTTERY_DECAY ** (index - LOTTERY_FLAT_TOP + 1) * 10) / 10);

/** Picks drawn by lottery, as a share of the entrants; three at the usual eight. */
export const lotteryPicks = (entrants: number): number =>
	Math.max(1, Math.min(LOTTERY_PICKS_MAX, Math.min(entrants, Math.round(entrants * LOTTERY_PICKS_SHARE))));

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
	const entrants = nonPlayoff.map((teamId, i) => ({ teamId, weight: lotteryWeight(i) }));
	const winners = runLottery(seasonRng(state).fork(labels.lottery(draftSeason)), entrants, lotteryPicks(entrants.length));
	const lottery: LotteryResult = { season: draftSeason, entrants, winners };
	const roundOne = [...winners, ...nonPlayoff.filter((t) => !winners.includes(t)), ...playoffOrder];
	const laterRounds = [...nonPlayoff, ...playoffOrder];
	return { lottery, roundOne, laterRounds };
};

export const pickKey = (season: number, round: number, original: string): string => `${season}:${round}:${original}`;

/** Who holds a pick: the original club unless it has been traded. */
export const pickOwner = (state: LeagueState, season: number, round: number, original: string): string =>
	state.pickOwnership?.[pickKey(season, round, original)] ?? original;

export const buildDraftSlots = (order: DraftOrder, rounds: number, ownerOf: (round: number, original: string) => string = (_r, t) => t): DraftSlot[] => {
	const slots: DraftSlot[] = [];
	let overall = 1;
	for (let round = 1; round <= rounds; round++) {
		const clubs = round === 1 ? order.roundOne : order.laterRounds;
		clubs.forEach((original, i) => {
			const teamId = ownerOf(round, original);
			slots.push(teamId === original ? { round, pick: i + 1, overall: overall++, teamId } : { round, pick: i + 1, overall: overall++, teamId, original });
		});
	}
	return slots;
};

/**
 * A CPU pick: value at the club's horizon (a rebuilder sees four seasons of
 * growth, a contender two), youth by the club's taste, need at the weakest
 * role, scarcity of that role in what is left of the class, and the club's own
 * read of the man. The neutral front office reproduces the old
 * value-plus-youth pick.
 *
 * `rng` is the club's BOARD for this draft, not the slot's stream. The
 * scouting error on a prospect used to be drawn from the pick's own stream in
 * list order, so as prospects came off the board the error on everyone left
 * was re-rolled and a club's opinion of a player changed with every pick made
 * anywhere in the room -- there was no such thing as a reach, and no such
 * thing as a bust, only a fresh coin flip per selection. Forking per prospect
 * off a per-(club, draft) root fixes the club's read once: a club that
 * over-rates a man over-rates him when his turn comes, and two clubs disagree
 * about him consistently.
 */
export const cpuPick = (rng: Rng, state: LeagueState, teamId: string, prospects: readonly string[]): string => {
	const team = state.teams[teamId]!.roster.length >= 7 ? teamOf(state, teamId) : undefined;
	const need = team ? weakestSlot(team.depthChart.starters.slots, team.attrs) : undefined;
	const fo = state.teams[teamId]?.frontOffice;
	const horizon = fo ? Math.max(DRAFT_HORIZON_MIN, horizonOf(fo)) : 0;
	const ids = [...prospects].sort(idOrder);
	const attrsOf = new Map(ids.map((id) => [id, attrsOfPlayer(state.players[id]!)] as const));
	// Scarcity: how many prospects left would start at the need role.
	const atNeed = need ? ids.filter((id) => roleFit(attrsOf.get(id)!, need.role) > need.fit).length : 0;
	const scarcity = need && atNeed > 0 ? Math.max(0, 1 - atNeed / DRAFT_SCARCITY_POOL) : 0;
	let best: { id: string; score: number } | undefined;
	for (const id of ids) {
		const p = state.players[id]!;
		const attrs: GyreAttributes = attrsOf.get(id)!;
		const growth = fo ? growthRead(state.careers[id]?.growth ?? 0, fo.scouting) : 0;
		const value = horizon > 0 ? (1 - horizon / (horizon + 2)) * valueOfAttrs(attrs) + (horizon / (horizon + 2)) * projectedValue(p, growth, horizon) : valueOfAttrs(attrs);
		const youth = TRADE_YOUTH_PREMIUM * (fo ? 0.5 + fo.youth : 1) * Math.max(0, TRADE_YOUTH_AGE - p.age);
		const noise = rng.fork(labels.prospect(id)).gauss(0, DRAFT_BOARD_NOISE_SD * (fo ? 1.2 - fo.scouting : 1));
		let score = value + youth + noise;
		if (need) {
			const gain = Math.max(0, roleFit(attrs, need.role) - need.fit);
			score += (0.15 + DRAFT_SCARCITY_GAIN * scarcity) * gain;
		}
		if (!best || score > best.score) best = { id, score };
	}
	if (!best) throw new Error(`cpuPick: no prospects left for ${teamId}`);
	return best.id;
};
