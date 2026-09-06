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
 * the minimum. Waiving charges half the current season's amount to the cap
 * once. Nothing here draws RNG or advances time.
 */

import {
	HARD_PAYROLL_MAX,
	ROOKIE_SCALE_DECAY,
	ROOKIE_SCALE_FLOOR,
	ROOKIE_SCALE_TOP,
	ROOKIE_SECOND_ROUND,
	ROOKIE_YEARS_R1,
	ROOKIE_YEARS_R2,
	WAIVE_CHARGE_SHARE,
} from "./constants";
import { fail, succeed, type ActionResult, type Contract, type LeagueState } from "./types";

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

export const rookieContract = (round: number, pick: number, season: number): Contract => {
	if (round === 1) {
		const amount = Math.max(ROOKIE_SCALE_FLOOR, ROOKIE_SCALE_TOP * ROOKIE_SCALE_DECAY ** (pick - 1));
		return { amount: Math.round(amount * 2) / 2, startSeason: season, endSeason: season + ROOKIE_YEARS_R1 - 1, rookie: true };
	}
	return { amount: ROOKIE_SECOND_ROUND, startSeason: season, endSeason: season + ROOKIE_YEARS_R2 - 1, rookie: true };
};

export const waiveCharge = (c: Contract): number => Math.round(c.amount * WAIVE_CHARGE_SHARE * 100) / 100;

export const makeContract = (amount: number, years: number, season: number): Contract => ({
	amount,
	startSeason: season,
	endSeason: season + Math.max(1, Math.round(years)) - 1,
});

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
