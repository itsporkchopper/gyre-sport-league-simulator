/**
 * What a player is worth.
 *
 * Contracts, trades, the draft and free agency all need one answer to "how
 * good is this player" that does not depend on which club is asking. Value
 * is the best role fit blended with the mean of the top two fits (a player
 * who can fill two roles is worth more to a twelve-man squad), computed from
 * the same derived attributes the depth chart uses, with no RNG anywhere.
 */

import type { GyreAttributes } from "../attributes/derive";
import type { Player } from "../player/types";
import { attrsOfPlayer } from "../team/generate";
import { roleFit, roleFits } from "../team/roles";
import { ROLES, SLOT_IDS, SLOT_ROLE, type Role, type SlotId } from "../team/types";
import {
	ASK_CURVE_EXPONENT,
	ASK_VALUE_HI,
	ASK_VALUE_LO,
	CONTRACT_MAX,
	CONTRACT_MIN,
	CONTRACT_YEARS_MAX,
	TRADE_AGE_DISCOUNT,
	TRADE_AGE_START,
	TRADE_SURPLUS_WEIGHT,
	TRADE_YOUTH_AGE,
	TRADE_YOUTH_PREMIUM,
} from "./constants";
import type { Contract } from "./types";

export const valueOfAttrs = (a: GyreAttributes): number => {
	const fits = Object.values(roleFits(a)).sort((x, y) => y - x);
	const top = fits[0]!;
	const second = fits[1] ?? top;
	return 0.7 * top + 0.3 * ((top + second) / 2);
};

export const playerValue = (p: Player): number => valueOfAttrs(attrsOfPlayer(p));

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
