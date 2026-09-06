/**
 * Trades.
 *
 * Both sides are valued with the same club-relative `valueTo`, so a proposal
 * has one answer regardless of who asks, and a CPU club accepts only when
 * its own delta clears a margin (the no-fleecing rule). What changed with
 * the front office: value now looks down each club's HORIZON, so a
 * rebuilder and a contender can both gain from a veteran-for-youth swap;
 * draft picks are assets with an owner; the CPU round has POSTURES (buyers
 * consolidate at need, sellers move veterans for youth and picks) instead
 * of one shopping loop; and CPU clubs make offers to the human club that
 * sit in an inbox until answered or expired. Every evaluation returns the
 * rationale each side would give. Draws stay on the matchday's fork; the
 * human club's roster is never touched without its answer.
 */

import type { Rng } from "../rng/Rng";
import { attrsOfPlayer } from "../team/generate";
import { roleFit, roleFits } from "../team/roles";
import { SLOT_IDS, SLOT_ROLE, type Role } from "../team/types";
import {
	CONTEND_AGE_DISCOUNT,
	CONTEND_AGE_DISCOUNT_START,
	CPU_TRADES_PER_ROUND_MAX,
	HARD_PAYROLL_MAX,
	RETOOL_CHASE_SHARE,
	RETOOL_MIN_MATCHES,
	PICK_TRADE_SEASONS,
	REBUILD_VETERAN_AGE,
	TRADE_ACCEPT_MARGIN,
	TRADE_AGE_DISCOUNT,
	TRADE_AGE_START,
	TRADE_MAX_INJURED_MATCHES,
	TRADE_NEED_GAIN,
	TRADE_OFFER_TTL,
	TRADE_SALARY_MATCH,
	TRADE_SALARY_SLACK,
	TRADE_SURPLUS_DISCOUNT,
	TRADE_SURPLUS_FIT_MIN,
	TRADE_SURPLUS_WEIGHT,
	TRADE_YOUTH_AGE,
	TRADE_YOUTH_PREMIUM,
} from "./constants";
import { payroll } from "./contracts";
import { pickKey, pickOwner } from "./draft";
import { frontOfficeOf, horizonOf, strengthShares } from "./frontOffice";
import { addToRoster, isHuman, teamOf } from "./roster";
import { standingsTable } from "./standings";
import { playerName, pushNews, pushTransaction, teamAbbrev } from "./support";
import type { DraftPick, LeagueState, TradeOffer } from "./types";
import { contractAsk, horizonValue, pickValue, playerValue, tradeValue, weakestSlot, yearsLeft } from "./value";

export interface TradeProposal {
	from: string;
	to: string;
	/** Players leaving `from`. */
	give: string[];
	/** Players leaving `to`. */
	receive: string[];
	givePicks?: DraftPick[];
	receivePicks?: DraftPick[];
}

export interface TradeEvaluation {
	legal: boolean;
	reasons: string[];
	fromDelta: number;
	toDelta: number;
	/** Every CPU side clears the acceptance margin. */
	acceptable: boolean;
	/** What each front office says about the deal. */
	rationale: { from: string[]; to: string[] };
}

const idOrder = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const round1 = (x: number): number => Math.round(x * 10) / 10;

const salaryOf = (state: LeagueState, ids: readonly string[]): number => ids.reduce((s, id) => s + (state.careers[id]?.contract?.amount ?? 0), 0);

export const pickLabel = (state: LeagueState, pick: DraftPick): string => `${teamAbbrev(state, pick.original)} ${pick.season} R${pick.round}`;

/**
 * A player's market value as one club sees him: talent at the club's horizon,
 * youth and age against its window, and contract surplus. The neutral front
 * office (horizon zero) reproduces `tradeValue`.
 */
export const clubTradeValue = (state: LeagueState, teamId: string, playerId: string): number => {
	const p = state.players[playerId]!;
	const contract = state.careers[playerId]?.contract;
	const fo = state.teams[teamId]?.frontOffice;
	if (!fo) return tradeValue(p, contract, state.season);
	const value = horizonValue(state, teamId, playerId);
	let v = value;
	if (p.age < TRADE_YOUTH_AGE) v += TRADE_YOUTH_PREMIUM * (0.5 + fo.youth) * (TRADE_YOUTH_AGE - p.age);
	if (p.age > TRADE_AGE_START) v -= TRADE_AGE_DISCOUNT * (p.age - TRADE_AGE_START);
	if (fo.window === "contend" && p.age > CONTEND_AGE_DISCOUNT_START) v -= CONTEND_AGE_DISCOUNT * (p.age - CONTEND_AGE_DISCOUNT_START) * 0.5;
	if (contract) v += (contractAsk(playerValue(p)) - contract.amount) * yearsLeft(contract, state.season) * TRADE_SURPLUS_WEIGHT;
	return round1(v);
};

/**
 * What `teamId` thinks a player is worth coming in or going out. Incoming players
 * are worth more when they improve the club's weakest starting role and less when
 * they sit outside the club's window; outgoing players are worth less when the club
 * is three deep at their role or is selling its veterans, and more when they are a
 * contender's starters. This asymmetry is what lets both sides of a trade gain.
 */
export interface ValueToOptions {
	/**
	 * Book the "he would start at our weakest slot" bonus. A package fills that
	 * slot ONCE, so `sideValue` awards it to the best-fitting incoming player and
	 * turns it off for the rest; a single-player caller keeps the default.
	 */
	needBonus?: boolean;
}

/** How much `teamId` gains at its weakest starting slot by adding `playerId`. */
export const needGainFor = (state: LeagueState, teamId: string, playerId: string): number => {
	const team = state.teams[teamId];
	const p = state.players[playerId];
	if (!team || !p || team.roster.length < 7) return 0;
	const t = teamOf(state, teamId);
	const need = weakestSlot(t.depthChart.starters.slots, t.attrs);
	return Math.max(0, roleFit(attrsOfPlayer(p), need.role) - need.fit);
};

export const valueToDetailed = (state: LeagueState, teamId: string, playerId: string, direction: "in" | "out", opts: ValueToOptions = {}): { value: number; why?: string } => {
	const p = state.players[playerId]!;
	const base = clubTradeValue(state, teamId, playerId);
	const team = state.teams[teamId]!;
	if (team.roster.length < 7) return { value: base };
	const t = teamOf(state, teamId);
	const attrs = attrsOfPlayer(p);
	const fo = team.frontOffice;
	const name = playerName(state, playerId);
	if (direction === "in") {
		const need = weakestSlot(t.depthChart.starters.slots, t.attrs);
		const gain = opts.needBonus === false ? 0 : Math.max(0, roleFit(attrs, need.role) - need.fit);
		let v = base + TRADE_NEED_GAIN * gain;
		let why: string | undefined = gain > 2 ? `${name} would start at ${need.role} for us` : undefined;
		if (fo?.window === "rebuild" && p.age >= REBUILD_VETERAN_AGE) {
			v *= 0.8;
			why = `${name} is ${p.age}; we are building for later`;
		}
		return { value: round1(v), ...(why ? { why } : {}) };
	}
	const fits = roleFits(attrs);
	const best = (Object.keys(fits) as Role[]).sort((a, b) => fits[b] - fits[a] || idOrder(a, b))[0]!;
	const depth = t.depthChart.byRole[best].indexOf(playerId);
	const starter = SLOT_IDS.some((s) => t.depthChart.starters.slots[s] === playerId);
	if (depth >= 2 && !starter) return { value: round1(base * TRADE_SURPLUS_DISCOUNT), why: `${name} is third deep at ${best} here` };
	if (fo?.window === "rebuild" && p.age >= REBUILD_VETERAN_AGE - 1) return { value: round1(base * 0.9), why: `${name} is ${p.age}; we would sell for youth` };
	if (fo?.window === "contend" && starter) return { value: round1(base * 1.15), why: `${name} starts for a contender` };
	return { value: base };
};

export const valueTo = (state: LeagueState, teamId: string, playerId: string, direction: "in" | "out", opts: ValueToOptions = {}): number =>
	valueToDetailed(state, teamId, playerId, direction, opts).value;

/** A pick as one club values it: worth more to a club looking further ahead. */
export const pickValueTo = (state: LeagueState, teamId: string, pick: DraftPick, shares: Map<string, number>): number => {
	const h = horizonOf(state.teams[teamId]?.frontOffice);
	return round1(pickValue(state, pick, shares.get(pick.original) ?? 0.5) * (0.8 + 0.1 * h));
};

/**
 * One side of a proposal, valued by `teamId`.
 *
 * The need bonus is a property of the SLOT, not of each body: three incoming
 * players who would all start at our weakest role still fill it once. The
 * first draft booked it per player, so a three-man package cleared the
 * acceptance margin on the same phantom need three times over. Here the best
 * fit takes the bonus and the others are valued without it.
 */
const sideValue = (state: LeagueState, teamId: string, ids: readonly string[], picks: readonly DraftPick[], direction: "in" | "out", shares: Map<string, number>, why: string[]): number => {
	let needTaker: string | undefined;
	if (direction === "in" && ids.length > 1) {
		let bestGain = 0;
		for (const id of ids) {
			const gain = needGainFor(state, teamId, id);
			if (gain > bestGain || (gain === bestGain && needTaker !== undefined && idOrder(id, needTaker) < 0)) {
				bestGain = gain;
				needTaker = id;
			}
		}
	}
	let v = 0;
	for (const id of ids) {
		const opts: ValueToOptions = direction === "in" && ids.length > 1 && id !== needTaker ? { needBonus: false } : {};
		const d = valueToDetailed(state, teamId, id, direction, opts);
		v += d.value;
		if (d.why) why.push(d.why);
	}
	for (const pick of picks) v += pickValueTo(state, teamId, pick, shares);
	return v;
};

export const tradeSeasonsOpen = (state: LeagueState): [number, number] => [state.season + 1, state.season + PICK_TRADE_SEASONS];

export const evaluateTrade = (state: LeagueState, p: TradeProposal): TradeEvaluation => {
	const reasons: string[] = [];
	const from = state.teams[p.from];
	const to = state.teams[p.to];
	const givePicks = p.givePicks ?? [];
	const receivePicks = p.receivePicks ?? [];
	if (!from) reasons.push(`Unknown team ${p.from}.`);
	if (!to) reasons.push(`Unknown team ${p.to}.`);
	if (p.from === p.to) reasons.push("A club cannot trade with itself.");
	if (p.give.length + p.receive.length + givePicks.length + receivePicks.length === 0) reasons.push("Nothing is being exchanged.");
	if (from && to) {
		for (const id of p.give) if (!from.roster.includes(id)) reasons.push(`${id} is not on ${p.from}.`);
		for (const id of p.receive) if (!to.roster.includes(id)) reasons.push(`${id} is not on ${p.to}.`);
		if (new Set([...p.give, ...p.receive]).size !== p.give.length + p.receive.length) reasons.push("A player is listed twice.");
		const [lo, hi] = tradeSeasonsOpen(state);
		for (const [owner, picks] of [
			[p.from, givePicks],
			[p.to, receivePicks],
		] as const) {
			for (const pick of picks) {
				if (!state.teams[pick.original]) reasons.push(`Unknown club ${pick.original} on a pick.`);
				else if (pick.season < lo || pick.season > hi) reasons.push(`Picks may be traded for seasons ${lo}..${hi}, not ${pick.season}.`);
				else if (pick.round < 1 || pick.round > state.config.draftRounds) reasons.push(`Round ${pick.round} does not exist.`);
				else if (pickOwner(state, pick.season, pick.round, pick.original) !== owner) reasons.push(`${owner} does not own the ${pickLabel(state, pick)} pick.`);
			}
		}
		const keys = [...givePicks, ...receivePicks].map((x) => pickKey(x.season, x.round, x.original));
		if (new Set(keys).size !== keys.length) reasons.push("A pick is listed twice.");
	}
	if (reasons.length > 0) return { legal: false, reasons, fromDelta: 0, toDelta: 0, acceptable: false, rationale: { from: [], to: [] } };

	const shares = strengthShares(state);
	const whyFrom: string[] = [];
	const whyTo: string[] = [];
	const fromDelta = round1(sideValue(state, p.from, p.receive, receivePicks, "in", shares, whyFrom) - sideValue(state, p.from, p.give, givePicks, "out", shares, whyFrom));
	const toDelta = round1(sideValue(state, p.to, p.give, givePicks, "in", shares, whyTo) - sideValue(state, p.to, p.receive, receivePicks, "out", shares, whyTo));

	for (const [teamId, out, inn] of [
		[p.from, p.give, p.receive],
		[p.to, p.receive, p.give],
	] as const) {
		const size = state.teams[teamId]!.roster.length - out.length + inn.length;
		if (!isHuman(state, teamId) && (size < state.config.rosterMin || size > state.config.rosterMax)) {
			reasons.push(`${teamId} would have ${size} players; the band is ${state.config.rosterMin}..${state.config.rosterMax}.`);
		}
		const after = payroll(state, teamId) - salaryOf(state, out) + salaryOf(state, inn);
		// The hard ceiling is the one payroll rule no mechanism may break: `canSign`
		// enforces it for signings, and no trade path calls `canSign`, so without
		// this a club at 128 could take back 25 for 20 and sit above it for good.
		if (after > HARD_PAYROLL_MAX + 1e-9) {
			reasons.push(`${teamId} would have a payroll of ${after.toFixed(1)}, above the hard ceiling of ${HARD_PAYROLL_MAX}.`);
		}
		if (after > state.config.salaryCap && salaryOf(state, inn) > salaryOf(state, out) * TRADE_SALARY_MATCH + TRADE_SALARY_SLACK) {
			reasons.push(`${teamId} would be over the cap taking back ${salaryOf(state, inn)} for ${salaryOf(state, out)} (limit ${TRADE_SALARY_MATCH}x plus ${TRADE_SALARY_SLACK}).`);
		}
		if (!isHuman(state, teamId)) {
			for (const id of out) {
				const inj = state.careers[id]?.injury;
				if (inj && inj.matchesOut > TRADE_MAX_INJURED_MATCHES) reasons.push(`${teamId} will not move ${id} while he is out ${inj.matchesOut}.`);
			}
		}
	}
	const legal = reasons.length === 0;
	const acceptable = legal && (isHuman(state, p.from) || fromDelta >= TRADE_ACCEPT_MARGIN) && (isHuman(state, p.to) || toDelta >= TRADE_ACCEPT_MARGIN);
	if (legal && !acceptable) {
		const side = !isHuman(state, p.to) && toDelta < TRADE_ACCEPT_MARGIN ? p.to : p.from;
		const delta = side === p.to ? toDelta : fromDelta;
		const fo = frontOfficeOf(state, side);
		reasons.push(`${side} would decline: their value gain ${delta} is below the acceptance bar of +${TRADE_ACCEPT_MARGIN}${fo.window === "rebuild" ? " (they are rebuilding and want youth or picks)" : fo.window === "contend" ? " (they are contending and want help now)" : ""}.`);
	}
	return { legal, reasons, fromDelta, toDelta, acceptable, rationale: { from: whyFrom, to: whyTo } };
};

const movePick = (state: LeagueState, pick: DraftPick, owner: string): void => {
	const key = pickKey(pick.season, pick.round, pick.original);
	state.pickOwnership ??= {};
	if (owner === pick.original) delete state.pickOwnership[key];
	else state.pickOwnership[key] = owner;
	if (Object.keys(state.pickOwnership).length === 0) delete state.pickOwnership;
};

/** Assumes `evaluateTrade` passed. Mutates rosters, careers, pick ownership, ledgers. */
export const executeTrade = (state: LeagueState, p: TradeProposal, matchday: number): void => {
	for (const id of p.give) addToRoster(state, p.to, id);
	for (const id of p.receive) addToRoster(state, p.from, id);
	const givePicks = p.givePicks ?? [];
	const receivePicks = p.receivePicks ?? [];
	for (const pick of givePicks) movePick(state, pick, p.to);
	for (const pick of receivePicks) movePick(state, pick, p.from);
	pushTransaction(state, {
		kind: "trade",
		season: state.season,
		matchday,
		from: p.from,
		to: p.to,
		give: [...p.give],
		receive: [...p.receive],
		...(givePicks.length > 0 ? { givePicks: givePicks.map((x) => ({ ...x })) } : {}),
		...(receivePicks.length > 0 ? { receivePicks: receivePicks.map((x) => ({ ...x })) } : {}),
	});
	const describe = (ids: string[], picks: DraftPick[]): string => [...ids.map((id) => playerName(state, id)), ...picks.map((x) => `the ${pickLabel(state, x)} pick`)].join(", ") || "nothing";
	pushNews(state, {
		importance: "high",
		category: "transaction",
		text: `${teamAbbrev(state, p.from)} send ${describe(p.give, givePicks)} to ${teamAbbrev(state, p.to)} for ${describe(p.receive, receivePicks)}.`,
		teamIds: [p.from, p.to],
		playerIds: [...p.give, ...p.receive],
		matchday,
	});
	// A traded-away player's offer to the human club is void.
	if (state.tradeOffers) {
		const moved = new Set([...p.give, ...p.receive]);
		state.tradeOffers = state.tradeOffers.filter((o) => ![...o.give, ...o.receive].some((id) => moved.has(id)));
		if (state.tradeOffers.length === 0) delete state.tradeOffers;
	}
};

/** Players beyond the second-best at a role where the club is deep. */
export const surplusOf = (state: LeagueState, teamId: string): string[] => {
	if (state.teams[teamId]!.roster.length < 8) return [];
	const team = teamOf(state, teamId);
	const starters = new Set(SLOT_IDS.map((s) => team.depthChart.starters.slots[s]));
	const out: string[] = [];
	for (const role of ["W", "P", "S", "A", "R"] as Role[]) {
		const ranked = team.depthChart.byRole[role];
		for (const id of ranked.slice(2)) if (!starters.has(id) && roleFit(team.attrs[id]!, role) > TRADE_SURPLUS_FIT_MIN && !out.includes(id)) out.push(id);
	}
	return out.sort(idOrder);
};

export type TradePosture = "buyer" | "seller" | "neutral";

/**
 * What a club is in the market for, from its window and the table.
 *
 * A rebuilder always sells and a contender always buys; only the retooler has
 * to decide, and "in the race" is a fact about RESULTS. The first draft reached
 * for the standings, threw them away (`void table`) and ranked on
 * `strengthShares` instead -- roster strength -- so a retooler at 4-18 with
 * good paper talent bought at the deadline and one at 16-6 with a thin roster
 * sold. Here it is the real table: inside the playoff cut is a buyer, a gap
 * bigger than the matchdays left can close is a seller, and an early season is
 * too small a sample to act on.
 */
export const postureOf = (state: LeagueState, teamId: string): TradePosture => {
	const fo = state.teams[teamId]?.frontOffice;
	if (!fo) return "neutral";
	if (fo.window === "rebuild") return "seller";
	if (fo.window === "contend") return "buyer";
	const active = state.active;
	if (!active) return "neutral";
	const table = standingsTable(state.teamIds, active.results);
	const rank = table.findIndex((r) => r.teamId === teamId);
	const row = table[rank];
	if (!row || row.played < RETOOL_MIN_MATCHES) return "neutral";
	if (rank < state.config.playoffTeams) return "buyer";
	const cutRow = table[Math.min(state.config.playoffTeams, table.length) - 1];
	const behind = (cutRow?.wins ?? row.wins) - row.wins;
	const left = Math.max(0, active.regularMatchdays - row.played);
	return behind <= left * RETOOL_CHASE_SHARE ? "buyer" : "seller";
};

/** Veterans a seller would move: 29 and older, not on a minimum deal, healthy enough to trade. */
export const veteransOf = (state: LeagueState, teamId: string): string[] =>
	[...state.teams[teamId]!.roster]
		.filter((id) => {
			const p = state.players[id]!;
			const inj = state.careers[id]?.injury;
			return p.age >= REBUILD_VETERAN_AGE - 1 && playerValue(p) > 48 && !(inj && inj.matchesOut > TRADE_MAX_INJURED_MATCHES);
		})
		.sort((a, b) => playerValue(state.players[b]!) - playerValue(state.players[a]!) || idOrder(a, b));

/** Young players a buyer would part with: under 25 and not starting. */
export const youthOf = (state: LeagueState, teamId: string): string[] => {
	const team = teamOf(state, teamId);
	const starters = new Set(SLOT_IDS.map((s) => team.depthChart.starters.slots[s]));
	return [...state.teams[teamId]!.roster].filter((id) => state.players[id]!.age <= 24 && !starters.has(id)).sort(idOrder);
};

const ownPicks = (state: LeagueState, teamId: string): DraftPick[] => {
	const [lo, hi] = tradeSeasonsOpen(state);
	const out: DraftPick[] = [];
	for (let season = lo; season <= hi; season++) {
		for (let round = 1; round <= state.config.draftRounds; round++) {
			if (pickOwner(state, season, round, teamId) === teamId) out.push({ season, round, original: teamId });
		}
	}
	// Cheapest first: a buyer parts with its later, farther picks before its next first.
	return out.sort((a, b) => b.round - a.round || b.season - a.season);
};

const pairs = <T>(xs: readonly T[]): T[][] => {
	const out: T[][] = [];
	for (let i = 0; i < xs.length; i++) for (let j = i + 1; j < xs.length; j++) out.push([xs[i]!, xs[j]!]);
	return out;
};

/** Proposals a buyer would make to `partner` for `target`, cheapest package first. */
const buyerPackages = (state: LeagueState, teamId: string, partner: string, target: string): TradeProposal[] => {
	const surplus = surplusOf(state, teamId);
	const youth = youthOf(state, teamId).filter((id) => !surplus.includes(id));
	const fo = frontOfficeOf(state, teamId);
	const picks = ownPicks(state, teamId);
	const out: TradeProposal[] = [];
	const base = (give: string[], givePicks: DraftPick[] = []): TradeProposal => ({ from: teamId, to: partner, give, receive: [target], ...(givePicks.length > 0 ? { givePicks } : {}) });
	for (const s of surplus) out.push(base([s]));
	for (const y of youth) out.push(base([y]));
	for (const g of pairs(surplus)) out.push(base(g));
	// Consolidation: two for one, surplus plus youth.
	for (const s of surplus) for (const y of youth) out.push(base([s, y]));
	// A gambler throws in a pick; a careful club only its second-rounder.
	const spend = picks.filter((p) => p.round > 1 || fo.risk >= 0.5).slice(0, 2);
	for (const pick of spend) {
		for (const s of surplus) out.push(base([s], [pick]));
		out.push(base([], [pick]));
	}
	return out;
};

/** Proposals a seller would make to `partner`: a veteran for their youth, or for a pick. */
const sellerPackages = (state: LeagueState, teamId: string, partner: string, veteran: string): TradeProposal[] => {
	const theirYouth = youthOf(state, partner);
	const theirPicks = ownPicks(state, partner);
	const out: TradeProposal[] = [];
	for (const y of theirYouth) out.push({ from: teamId, to: partner, give: [veteran], receive: [y] });
	for (const pick of theirPicks.slice(0, 2)) out.push({ from: teamId, to: partner, give: [veteran], receive: [], receivePicks: [pick] });
	for (const y of theirYouth) for (const pick of theirPicks.slice(0, 1)) out.push({ from: teamId, to: partner, give: [veteran], receive: [y], receivePicks: [pick] });
	return out;
};

const firstAcceptable = (state: LeagueState, proposals: readonly TradeProposal[]): { proposal: TradeProposal; ev: TradeEvaluation } | undefined => {
	for (const proposal of proposals) {
		const ev = evaluateTrade(state, proposal);
		if (ev.acceptable) return { proposal, ev };
	}
	return undefined;
};

const rationaleFor = (state: LeagueState, teamId: string, ev: TradeEvaluation, side: "from" | "to"): string => {
	const fo = frontOfficeOf(state, teamId);
	const why = ev.rationale[side];
	const window = fo.window === "contend" ? "We are contending" : fo.window === "rebuild" ? "We are rebuilding" : "We are retooling";
	return `${window}${why.length > 0 ? `: ${why.join("; ")}` : ""}.`;
};

/** One CPU trade round among CPU clubs, then at most one offer to the human club. Returns the proposals executed. */
export const runCpuTradeRound = (rng: Rng, state: LeagueState, matchday: number): TradeProposal[] => {
	const executed: TradeProposal[] = [];
	const cpu = state.teamIds.filter((t) => !isHuman(state, t) && state.teams[t]!.roster.length >= 7);
	const busy = (t: string): boolean => executed.some((e) => e.from === t || e.to === t);
	for (const teamId of cpu) {
		if (executed.length >= CPU_TRADES_PER_ROUND_MAX) break;
		if (busy(teamId)) continue;
		const posture = postureOf(state, teamId);
		const me = teamOf(state, teamId);
		const partners = rng.shuffle(cpu.filter((t) => t !== teamId && !busy(t)));
		let done: { proposal: TradeProposal; ev: TradeEvaluation } | undefined;
		if (posture === "seller") {
			const vets = veteransOf(state, teamId).slice(0, 2);
			for (const partner of partners) {
				if (postureOf(state, partner) === "seller") continue;
				for (const vet of vets) {
					done = firstAcceptable(state, sellerPackages(state, teamId, partner, vet));
					if (done) break;
				}
				if (done) break;
			}
		} else {
			const need = weakestSlot(me.depthChart.starters.slots, me.attrs);
			for (const partner of partners) {
				const them = teamOf(state, partner);
				const targets = them.players
					.filter((p) => roleFit(them.attrs[p.id]!, need.role) > need.fit + 2)
					.sort((a, b) => roleFit(them.attrs[b.id]!, need.role) - roleFit(them.attrs[a.id]!, need.role) || idOrder(a.id, b.id))
					.map((p) => p.id);
				for (const target of targets) {
					done = firstAcceptable(state, posture === "buyer" ? buyerPackages(state, teamId, partner, target) : buyerPackages(state, teamId, partner, target).filter((p) => !p.givePicks));
					if (done) break;
				}
				if (done) break;
			}
		}
		if (done) {
			executeTrade(state, done.proposal, matchday);
			executed.push(done.proposal);
		}
	}
	offerToHuman(rng, state, matchday, cpu.filter((t) => !busy(t)));
	return executed;
};

/** One CPU club a round tries the human club: a deal it would accept and the human would not laugh at. */
export const offerToHuman = (rng: Rng, state: LeagueState, matchday: number, cpu: readonly string[]): TradeOffer | undefined => {
	const human = state.config.humanTeamId;
	if (!human || state.teams[human]!.roster.length < 7) return undefined;
	if ((state.tradeOffers ?? []).length >= 3) return undefined;
	const order = rng.shuffle([...cpu]);
	const mine = teamOf(state, human);
	for (const teamId of order) {
		const posture = postureOf(state, teamId);
		if (posture === "neutral") continue;
		let candidates: TradeProposal[] = [];
		if (posture === "seller") {
			for (const vet of veteransOf(state, teamId).slice(0, 2)) candidates.push(...sellerPackages(state, teamId, human, vet));
		} else {
			const me = teamOf(state, teamId);
			const need = weakestSlot(me.depthChart.starters.slots, me.attrs);
			const targets = mine.players
				.filter((p) => roleFit(mine.attrs[p.id]!, need.role) > need.fit + 2)
				.sort((a, b) => roleFit(mine.attrs[b.id]!, need.role) - roleFit(mine.attrs[a.id]!, need.role) || idOrder(a.id, b.id))
				.slice(0, 2);
			for (const t of targets) candidates.push(...buyerPackages(state, teamId, human, t.id));
		}
		candidates = candidates.filter((p) => !(state.tradeOffers ?? []).some((o) => o.from === p.from && o.give.join() === p.give.join() && o.receive.join() === p.receive.join()));
		for (const proposal of candidates) {
			const ev = evaluateTrade(state, proposal);
			// The CPU side must clear its bar; the human side is judged as a neutral club would, and must not be robbed.
			if (!ev.legal || ev.fromDelta < TRADE_ACCEPT_MARGIN || ev.toDelta < -TRADE_ACCEPT_MARGIN) continue;
			const seq = state.nextOfferSeq ?? 1;
			state.nextOfferSeq = seq + 1;
			const offer: TradeOffer = {
				id: `o${state.season}-${String(seq).padStart(3, "0")}`,
				season: state.season,
				matchday,
				from: teamId,
				give: [...proposal.give],
				givePicks: [...(proposal.givePicks ?? [])],
				receive: [...proposal.receive],
				receivePicks: [...(proposal.receivePicks ?? [])],
				expiresMatchday: matchday + TRADE_OFFER_TTL,
				rationale: rationaleFor(state, teamId, ev, "from"),
			};
			state.tradeOffers = [...(state.tradeOffers ?? []), offer];
			const describe = (ids: string[], picks: DraftPick[]): string => [...ids.map((id) => playerName(state, id)), ...picks.map((x) => `the ${pickLabel(state, x)} pick`)].join(", ") || "nothing";
			pushNews(state, {
				importance: "medium",
				category: "transaction",
				text: `${teamAbbrev(state, teamId)} offer ${describe(offer.give, offer.givePicks)} for ${describe(offer.receive, offer.receivePicks)}.`,
				teamIds: [teamId, human],
				playerIds: [...offer.give, ...offer.receive],
				matchday,
			});
			return offer;
		}
	}
	return undefined;
};

/** Drop offers past their expiry; called as each matchday begins. RNG-free. */
export const expireOffers = (state: LeagueState, matchday: number): void => {
	if (!state.tradeOffers) return;
	state.tradeOffers = state.tradeOffers.filter((o) => o.season === state.season && o.expiresMatchday >= matchday);
	if (state.tradeOffers.length === 0) delete state.tradeOffers;
};

export const roleOfSlotId = (slot: (typeof SLOT_IDS)[number]): Role => SLOT_ROLE[slot];
