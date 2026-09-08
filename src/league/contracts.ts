/**
 * Payroll and the soft cap.
 *
 * A contract is an amount and a span of seasons, and payroll is always asked
 * about ONE season: a deal that has not started yet does not sit on this
 * season's books and an expired one does not either. (The first draft tested
 * only `endSeason >= season`, so an off-season signing for next year showed up
 * on top of this year's expiring deals and the human's cap space read lower
 * than the number `canSign` was actually enforcing.) The cap is soft: any club
 * may re-sign its own players or sign minimum deals over it, nobody may pass
 * the hard ceiling, and only clubs under the cap may sign free agents above
 * the minimum.
 *
 * Waiving used to charge half of ONE season whatever was left on the deal, so
 * cutting a four-year contract cost exactly what cutting a one-year contract
 * cost and a bad long signing was free to walk away from. A contract now
 * carries the last season whose money is owed regardless of the roster, and
 * waiving books that share against every one of those seasons -- dead money
 * that follows the club forward. A contract with no `guaranteedThrough`, which
 * is every contract restored from an older save, owes the current season only
 * and charges exactly what it always did.
 *
 * Nothing here draws RNG or advances time.
 */

import {
	GUARANTEE_FULL_SHARE,
	HARD_PAYROLL_MAX,
	ROOKIE_SCALE_DECAY,
	ROOKIE_SCALE_FLOOR_SHARE,
	ROOKIE_SCALE_TOP_SHARE,
	ROOKIE_SECOND_ROUND_SHARE,
	ROOKIE_YEARS_R1,
	ROOKIE_YEARS_R2,
	WAIVE_CHARGE_SHARE,
} from "./constants";
import { fail, succeed, type ActionResult, type CapCharge, type Contract, type LeagueState } from "./types";

export const isActiveContract = (c: Contract, season: number): boolean => c.startSeason <= season && c.endSeason >= season;

export const payroll = (state: LeagueState, teamId: string, season = state.season): number => {
	const team = state.teams[teamId];
	if (!team) return 0;
	let total = 0;
	for (const pid of team.roster) {
		const c = state.careers[pid]?.contract;
		if (c && isActiveContract(c, season)) total += c.amount;
	}
	for (const charge of team.capCharges) if (charge.season === season) total += charge.amount;
	return Math.round(total * 100) / 100;
};

export const capSpace = (state: LeagueState, teamId: string, season = state.season): number => state.config.salaryCap - payroll(state, teamId, season);

export interface SignCheckOptions {
	/** Re-signing an own player: may exceed the soft cap but not the hard ceiling. */
	resign?: boolean;
	season?: number;
}

/** Whether `teamId` may add `amount` of salary. */
export const canSign = (state: LeagueState, teamId: string, amount: number, opts: SignCheckOptions = {}): ActionResult => {
	const season = opts.season ?? state.season;
	const current = payroll(state, teamId, season);
	const after = current + amount;
	if (after > HARD_PAYROLL_MAX + 1e-9) {
		return fail("capExceeded", `${teamId} payroll would be ${after.toFixed(1)}, above the hard ceiling of ${HARD_PAYROLL_MAX}.`);
	}
	const minimum = amount <= state.config.contractMin + 1e-9;
	if (!opts.resign && !minimum && after > state.config.salaryCap + 1e-9) {
		return fail(
			"capExceeded",
			`${teamId} has ${Math.max(0, state.config.salaryCap - current).toFixed(1)} of cap space; a ${amount} deal needs ${amount}. Minimum deals (${state.config.contractMin}) are always allowed.`,
		);
	}
	return succeed(undefined);
};

/**
 * The rookie scale, read against the cap the league is actually playing
 * under. A first-rounder's deal is fully guaranteed: a club that drafts a man
 * and cuts him a year later pays for the mistake.
 */
export const rookieContract = (round: number, pick: number, season: number, salaryCap: number): Contract => {
	if (round === 1) {
		const amount = Math.max(ROOKIE_SCALE_FLOOR_SHARE * salaryCap, ROOKIE_SCALE_TOP_SHARE * salaryCap * ROOKIE_SCALE_DECAY ** (pick - 1));
		const endSeason = season + ROOKIE_YEARS_R1 - 1;
		return { amount: Math.round(amount * 2) / 2, startSeason: season, endSeason, guaranteedThrough: endSeason, rookie: true };
	}
	return { amount: ROOKIE_SECOND_ROUND_SHARE * salaryCap, startSeason: season, endSeason: season + ROOKIE_YEARS_R2 - 1, rookie: true };
};

/** The last season a contract's money is owed whatever happens: the season being played unless more was guaranteed. */
export const guaranteedThrough = (c: Contract, season: number): number => Math.min(c.endSeason, Math.max(season, c.guaranteedThrough ?? season));

/**
 * What waiving costs, season by season.
 *
 * The season being played and every guaranteed season after it are each
 * charged `WAIVE_CHARGE_SHARE` of the salary. A deal with nothing guaranteed
 * beyond today charges one season, which is what every waiver cost before
 * guarantees existed.
 */
export const waiveCharges = (c: Contract, playerId: string, season: number): CapCharge[] => {
	if (c.endSeason < season) return [];
	const out: CapCharge[] = [];
	for (let y = season; y <= guaranteedThrough(c, season); y++) {
		out.push({ season: y, amount: Math.round(c.amount * WAIVE_CHARGE_SHARE * 100) / 100, playerId });
	}
	return out;
};

/** The whole bill for waiving, across every season it lands on. */
export const waiveCharge = (c: Contract, season = c.startSeason): number =>
	Math.round(waiveCharges(c, "", season).reduce((a, x) => a + x.amount, 0) * 100) / 100;

/**
 * How many seasons of a deal are guaranteed.
 *
 * A minimum deal guarantees its first season only; a deal worth
 * `GUARANTEE_FULL_SHARE` of the cap or more is guaranteed to the end, and
 * everything between is linear in the money. That is the leverage a player
 * has: the bigger the number the club agreed to, the more of it it is stuck
 * with.
 */
export const guaranteedYears = (amount: number, years: number, salaryCap: number, contractMin: number): number => {
	const full = GUARANTEE_FULL_SHARE * salaryCap;
	if (amount >= full) return years;
	const t = Math.max(0, Math.min(1, (amount - contractMin) / Math.max(1e-9, full - contractMin)));
	return Math.max(1, Math.min(years, Math.round(1 + t * (years - 1))));
};

export const makeContract = (amount: number, years: number, season: number, guaranteed?: number): Contract => {
	const span = Math.max(1, Math.round(years));
	const c: Contract = { amount, startSeason: season, endSeason: season + span - 1 };
	if (guaranteed !== undefined && guaranteed >= 1) c.guaranteedThrough = season + Math.min(span, Math.round(guaranteed)) - 1;
	return c;
};

/** `makeContract` with the guarantee the money implies under this league's cap. */
export const signContract = (state: LeagueState, amount: number, years: number, season: number): Contract =>
	makeContract(amount, years, season, guaranteedYears(amount, Math.max(1, Math.round(years)), state.config.salaryCap, state.config.contractMin));

/** The season a contract signed now starts: this one until the season closes, the next from the draft onward. */
export const contractSeasonOf = (state: LeagueState): number => {
	switch (state.phase.phase) {
		case "preseason":
		case "regularSeason":
		case "playoffs":
		case "awards":
			return state.season;
		default:
			return state.season + 1;
	}
};
