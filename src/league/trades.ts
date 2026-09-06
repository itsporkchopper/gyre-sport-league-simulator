/**
 * Trades.
 *
 * Both sides are valued with the same `tradeValue`, so a proposal has one
 * answer regardless of who asks. A CPU club accepts only when its own delta
 * clears a margin (the no-fleecing rule), refuses to send a badly injured
 * player, must stay inside the roster band, and, when over the cap, must
 * match salary. The CPU round shops each club's surplus at the role where
 * it is deepest for the role where it is weakest, in id order, on a fork
 * keyed by the matchday; the human club is never touched by it.
 */

import type { Rng } from "../rng/Rng";
import { roleFit } from "../team/roles";
import { SLOT_IDS, SLOT_ROLE, type Role } from "../team/types";
import { CPU_TRADES_PER_ROUND_MAX, TRADE_ACCEPT_MARGIN, TRADE_MAX_INJURED_MATCHES, TRADE_NEED_GAIN, TRADE_SALARY_MATCH, TRADE_SALARY_SLACK, TRADE_SURPLUS_DISCOUNT } from "./constants";
import { attrsOfPlayer } from "../team/generate";
import { roleFits } from "../team/roles";
import { payroll } from "./contracts";
import { addToRoster, isHuman, teamOf } from "./roster";
import { playerName, pushNews, pushTransaction, teamAbbrev } from "./support";
import type { LeagueState } from "./types";
import { tradeValue, weakestSlot } from "./value";

export interface TradeProposal {
	from: string;
	to: string;
	/** Players leaving `from`. */
	give: string[];
	/** Players leaving `to`. */
	receive: string[];
}

export interface TradeEvaluation {
	legal: boolean;
	reasons: string[];
	fromDelta: number;
	toDelta: number;
	/** Every CPU side clears the acceptance margin. */
	acceptable: boolean;
}

const idOrder = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const round1 = (x: number): number => Math.round(x * 10) / 10;

const salaryOf = (state: LeagueState, ids: readonly string[]): number => ids.reduce((s, id) => s + (state.careers[id]?.contract?.amount ?? 0), 0);

/**
 * What `teamId` thinks a player is worth. Incoming players are worth more when they
 * improve the club's weakest starting role; outgoing players are worth less when the
 * club is already three deep at their best role. This is what lets both sides of a
 * trade gain: the same player is a surplus to one club and a need to another.
 */
export const valueTo = (state: LeagueState, teamId: string, playerId: string, direction: "in" | "out"): number => {
	const p = state.players[playerId]!;
	const base = tradeValue(p, state.careers[playerId]?.contract, state.season);
	const team = teamOf(state, teamId);
	if (team.players.length < 7) return base;
	const attrs = attrsOfPlayer(p);
	if (direction === "in") {
		const need = weakestSlot(team.depthChart.starters.slots, team.attrs);
		return round1(base + TRADE_NEED_GAIN * Math.max(0, roleFit(attrs, need.role) - need.fit));
	}
	const fits = roleFits(attrs);
	const best = (Object.keys(fits) as Role[]).sort((a, b) => fits[b] - fits[a] || idOrder(a, b))[0]!;
	const depth = team.depthChart.byRole[best].indexOf(playerId);
	return round1(depth >= 2 ? base * TRADE_SURPLUS_DISCOUNT : base);
};

const valueOf = (state: LeagueState, teamId: string, ids: readonly string[], direction: "in" | "out"): number =>
	ids.reduce((s, id) => s + valueTo(state, teamId, id, direction), 0);

export const evaluateTrade = (state: LeagueState, p: TradeProposal): TradeEvaluation => {
	const reasons: string[] = [];
	const from = state.teams[p.from];
	const to = state.teams[p.to];
	if (!from) reasons.push(`Unknown team ${p.from}.`);
	if (!to) reasons.push(`Unknown team ${p.to}.`);
	if (p.from === p.to) reasons.push("A club cannot trade with itself.");
	if (p.give.length === 0 && p.receive.length === 0) reasons.push("Nothing is being exchanged.");
	if (from && to) {
		for (const id of p.give) if (!from.roster.includes(id)) reasons.push(`${id} is not on ${p.from}.`);
		for (const id of p.receive) if (!to.roster.includes(id)) reasons.push(`${id} is not on ${p.to}.`);
		if (new Set([...p.give, ...p.receive]).size !== p.give.length + p.receive.length) reasons.push("A player is listed twice.");
	}
	if (reasons.length > 0) return { legal: false, reasons, fromDelta: 0, toDelta: 0, acceptable: false };

	const fromDelta = round1(valueOf(state, p.from, p.receive, "in") - valueOf(state, p.from, p.give, "out"));
	const toDelta = round1(valueOf(state, p.to, p.give, "in") - valueOf(state, p.to, p.receive, "out"));

	for (const [teamId, out, inn] of [
		[p.from, p.give, p.receive],
		[p.to, p.receive, p.give],
	] as const) {
		const size = state.teams[teamId]!.roster.length - out.length + inn.length;
		if (!isHuman(state, teamId) && (size < state.config.rosterMin || size > state.config.rosterMax)) {
			reasons.push(`${teamId} would have ${size} players; the band is ${state.config.rosterMin}..${state.config.rosterMax}.`);
		}
		const after = payroll(state, teamId) - salaryOf(state, out) + salaryOf(state, inn);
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
		reasons.push(`${side} would decline: their value gain ${delta} is below the acceptance bar of +${TRADE_ACCEPT_MARGIN}.`);
	}
	return { legal, reasons, fromDelta, toDelta, acceptable };
};

/** Assumes `evaluateTrade` passed. Mutates rosters, careers, ledgers. */
export const executeTrade = (state: LeagueState, p: TradeProposal, matchday: number): void => {
	for (const id of p.give) addToRoster(state, p.to, id);
	for (const id of p.receive) addToRoster(state, p.from, id);
	pushTransaction(state, { kind: "trade", season: state.season, matchday, from: p.from, to: p.to, give: [...p.give], receive: [...p.receive] });
	pushNews(state, {
		importance: "high",
		category: "transaction",
		text: `${teamAbbrev(state, p.from)} send ${p.give.map((id) => playerName(state, id)).join(", ") || "nothing"} to ${teamAbbrev(state, p.to)} for ${p.receive.map((id) => playerName(state, id)).join(", ") || "nothing"}.`,
		teamIds: [p.from, p.to],
		playerIds: [...p.give, ...p.receive],
		matchday,
	});
};

/** Players beyond the second-best at a role where the club is deep. */
const surplusOf = (state: LeagueState, teamId: string): string[] => {
	const team = teamOf(state, teamId);
	if (team.players.length < 8) return [];
	const starters = new Set(SLOT_IDS.map((s) => team.depthChart.starters.slots[s]));
	const out: string[] = [];
	for (const role of ["W", "P", "S", "A", "R"] as Role[]) {
		const ranked = team.depthChart.byRole[role];
		for (const id of ranked.slice(2)) if (!starters.has(id) && roleFit(team.attrs[id]!, role) > 55 && !out.includes(id)) out.push(id);
	}
	return out.sort(idOrder);
};

/** One CPU trade round. Returns the proposals executed. */
export const runCpuTradeRound = (rng: Rng, state: LeagueState, matchday: number): TradeProposal[] => {
	const executed: TradeProposal[] = [];
	const cpu = state.teamIds.filter((t) => !isHuman(state, t));
	for (const teamId of cpu) {
		if (executed.length >= CPU_TRADES_PER_ROUND_MAX) break;
		if (executed.some((e) => e.from === teamId || e.to === teamId)) continue;
		const surplus = surplusOf(state, teamId);
		if (surplus.length === 0) continue;
		const me = teamOf(state, teamId);
		const need = weakestSlot(me.depthChart.starters.slots, me.attrs);
		// Probe partners in a seeded order so the market does not always favour low ids.
		const partners = rng.shuffle(cpu.filter((t) => t !== teamId && !executed.some((e) => e.from === t || e.to === t)));
		let done = false;
		for (const partner of partners) {
			const them = teamOf(state, partner);
			// Their players who would improve my weakest slot, best first.
			const targets = them.players
				.filter((p) => roleFit(them.attrs[p.id]!, need.role) > need.fit + 2)
				.sort((a, b) => roleFit(them.attrs[b.id]!, need.role) - roleFit(them.attrs[a.id]!, need.role) || idOrder(a.id, b.id))
				.map((p) => p.id);
			for (const target of targets) {
				const shapes: string[][] = [];
				for (const s of surplus) shapes.push([s]);
				for (let i = 0; i < surplus.length; i++) for (let j = i + 1; j < surplus.length; j++) shapes.push([surplus[i]!, surplus[j]!]);
				for (const give of shapes) {
					const proposal: TradeProposal = { from: teamId, to: partner, give, receive: [target] };
					const ev = evaluateTrade(state, proposal);
					if (ev.acceptable) {
						executeTrade(state, proposal, matchday);
						executed.push(proposal);
						done = true;
						break;
					}
				}
				if (done) break;
			}
			if (done) break;
		}
	}
	return executed;
};

export const roleOfSlotId = (slot: (typeof SLOT_IDS)[number]): Role => SLOT_ROLE[slot];
