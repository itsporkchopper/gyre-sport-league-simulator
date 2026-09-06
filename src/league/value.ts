/**
 * What a player is worth.
 *
 * Contracts, trades, the draft and free agency all need one answer to "how
 * good is this player" that does not depend on which club is asking. Value
 * is the best role fit blended with the mean of the top two fits (a player
 * who can fill two roles is worth more to a twelve-man squad), computed from
 * the same derived attributes the depth chart uses, with no RNG anywhere.
 */

import { resolveComposites } from "../attributes/composites";
import { deriveAttributes, type GyreAttributes } from "../attributes/derive";
import { ATTRIBUTE_KEYS, softCapRating, type RawRatings } from "../attributes/keys";
import type { Player } from "../player/types";
import { attrsOfPlayer } from "../team/generate";
import { expectedDelta, growthFor } from "./development";
import { frontOfficeOf, horizonOf } from "./frontOffice";
import { roleFit, roleFits } from "../team/roles";
import { ROLES, SLOT_IDS, SLOT_ROLE, type Role, type SlotId } from "../team/types";
import {
	ASK_CURVE_EXPONENT,
	ASK_VALUE_HI,
	ASK_VALUE_LO,
	CONTRACT_MAX,
	CONTRACT_MIN,
	CONTRACT_YEARS_MAX,
	GROWTH_READ_BASE,
	GROWTH_READ_GAIN,
	PICK_FUTURE_DISCOUNT,
	PICK_VALUE_R1_SWING,
	PICK_VALUE_R1_TOP,
	PICK_VALUE_R2,
	RATING_CEIL,
	RATING_FLOOR,
	TRADE_AGE_DISCOUNT,
	TRADE_AGE_START,
	TRADE_SURPLUS_WEIGHT,
	TRADE_YOUTH_AGE,
	TRADE_YOUTH_PREMIUM,
} from "./constants";
import type { Contract, DraftPick, LeagueState } from "./types";

export const valueOfAttrs = (a: GyreAttributes): number => {
	const fits = Object.values(roleFits(a)).sort((x, y) => y - x);
	const top = fits[0]!;
	const second = fits[1] ?? top;
	return 0.7 * top + 0.3 * ((top + second) / 2);
};

export const playerValue = (p: Player): number => valueOfAttrs(attrsOfPlayer(p));

/**
 * `developPlayer` walked `seasons` ahead with the noise term set to zero.
 *
 * It has to be exactly that and not an approximation of it: this is what every
 * club's forecast is built on, so any term development applies and the
 * projection does not is a systematic error in valuation, in the same direction
 * for every club, compounding with the horizon. It applies the per-class growth
 * split and the soft ceiling for that reason. RNG-free.
 */
export const projectedRaw = (p: Player, growth: number, seasons: number): RawRatings => {
	const raw: RawRatings = { ...p.raw };
	for (let i = 0; i < seasons; i++) {
		const age = p.age + i;
		for (const key of ATTRIBUTE_KEYS) {
			const next = raw[key] + expectedDelta(key, age) + growthFor(key, growth, age);
			raw[key] = Math.max(RATING_FLOOR, Math.min(RATING_CEIL, softCapRating(next)));
		}
	}
	return raw;
};

export const projectedValue = (p: Player, growth: number, seasons: number): number =>
	seasons <= 0 ? playerValue(p) : valueOfAttrs(deriveAttributes(resolveComposites(projectedRaw(p, growth, seasons), p.anthro)));

/** How much of a player's hidden growth a club's scouts can see; the neutral staff reads all of it. */
export const growthRead = (growth: number, scouting: number): number => growth * Math.min(1, GROWTH_READ_BASE + GROWTH_READ_GAIN * scouting);

/**
 * What a player is worth to a club looking `horizon` seasons ahead: today's
 * value blended with the projection at the club's horizon, weighted toward
 * the projection as the horizon lengthens. Horizon zero is today's value.
 */
export const horizonValue = (state: LeagueState, teamId: string, playerId: string): number => {
	const p = state.players[playerId]!;
	const fo = state.teams[teamId]?.frontOffice;
	const h = horizonOf(fo);
	if (h <= 0) return playerValue(p);
	const growth = growthRead(state.careers[playerId]?.growth ?? 0, frontOfficeOf(state, teamId).scouting);
	const w = h / (h + 2);
	return (1 - w) * playerValue(p) + w * projectedValue(p, growth, h);
};

/** A draft pick's trade value from the original club's strength share (1 strongest) and the round. */
export const pickValue = (state: LeagueState, pick: DraftPick, strengthShare: number): number => {
	const base = pick.round === 1 ? PICK_VALUE_R1_TOP - PICK_VALUE_R1_SWING * strengthShare : PICK_VALUE_R2 - 0.4 * PICK_VALUE_R1_SWING * strengthShare;
	const distance = Math.max(0, pick.season - (state.season + 1));
	return round1(base * PICK_FUTURE_DISCOUNT ** distance);
};

export const bestRole = (a: GyreAttributes): Role => {
	let best: Role = "W";
	let bestFit = -Infinity;
	for (const r of ROLES) {
		const f = roleFit(a, r);
		if (f > bestFit + 1e-9) {
			best = r;
			bestFit = f;
		}
	}
	return best;
};

const round1 = (x: number): number => Math.round(x * 10) / 10;

/** Convex from the low anchor at the minimum to the high anchor at the maximum, in half units. */
export const contractAsk = (value: number, min = CONTRACT_MIN, max = CONTRACT_MAX): number => {
	const t = Math.max(0, Math.min(1, (value - ASK_VALUE_LO) / (ASK_VALUE_HI - ASK_VALUE_LO)));
	const raw = min + t ** ASK_CURVE_EXPONENT * (max - min);
	return Math.max(min, Math.min(max, Math.round(raw * 2) / 2));
};

export const askYears = (age: number): number => {
	if (age <= 25) return Math.min(4, CONTRACT_YEARS_MAX);
	if (age <= 29) return Math.min(3, CONTRACT_YEARS_MAX);
	if (age <= 32) return Math.min(2, CONTRACT_YEARS_MAX);
	return 1;
};

export const yearsLeft = (c: Contract, season: number): number => Math.max(0, c.endSeason - season + 1);

/** Value on the trade market: talent plus age plus contract surplus. */
export const tradeValue = (p: Player, contract: Contract | undefined, season: number): number => {
	const value = playerValue(p);
	let v = value;
	if (p.age < TRADE_YOUTH_AGE) v += TRADE_YOUTH_PREMIUM * (TRADE_YOUTH_AGE - p.age);
	if (p.age > TRADE_AGE_START) v -= TRADE_AGE_DISCOUNT * (p.age - TRADE_AGE_START);
	if (contract) v += (contractAsk(value) - contract.amount) * yearsLeft(contract, season) * TRADE_SURPLUS_WEIGHT;
	return round1(v);
};

/** The starting slot whose occupant fits worst: where a club is weakest. */
export const weakestSlot = (slots: Record<SlotId, string>, attrs: Record<string, GyreAttributes>): { slot: SlotId; role: Role; fit: number } => {
	let worst: { slot: SlotId; role: Role; fit: number } | undefined;
	for (const s of SLOT_IDS) {
		const a = attrs[slots[s]];
		if (!a) continue;
		const fit = roleFit(a, SLOT_ROLE[s]);
		if (!worst || fit < worst.fit) worst = { slot: s, role: SLOT_ROLE[s], fit };
	}
	return worst ?? { slot: "R", role: "R", fit: 0 };
};
