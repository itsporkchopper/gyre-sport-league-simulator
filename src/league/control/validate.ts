/**
 * Shape-checking an action from the wire.
 *
 * Actions arrive as parsed JSON from a process boundary, so the controller
 * cannot trust the type. This narrows once, with a sentence per defect that
 * names the missing or malformed field, so `act` never has to throw on a
 * typo and the agent learns the shape from the error.
 */

import { SLOT_IDS, type SlotId } from "../../team/types";
import { HINTS } from "./hints";
import type { DraftPick } from "../types";
import { ROTATION_RPM_MAX, ROTATION_RPM_MIN } from "../../geometry/constants";
import { SPOUT_SPEED_MAX } from "../constants";
import type { GameAction, GameActionType, TradeInput } from "./types";

export type Validation = { ok: true; action: GameAction } | { ok: false; error: string };

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const isId = (x: unknown): x is string => typeof x === "string" && x.length > 0;
const isIdList = (x: unknown): x is string[] => Array.isArray(x) && x.every(isId);
const finite = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);

const shapeError = (type: GameActionType, detail: string): Validation => ({ ok: false, error: `${type}: ${detail}. ${HINTS[type].hint}. Example: ${JSON.stringify(HINTS[type].example)}` });

const isPick = (x: unknown): x is DraftPick => isRecord(x) && Number.isInteger(x.season) && Number.isInteger(x.round) && isId(x.original);
const isPickList = (x: unknown): x is DraftPick[] => Array.isArray(x) && x.every(isPick);

const tradeInput = (type: "evalTrade" | "executeTrade", x: unknown): Validation | TradeInput => {
	if (!isRecord(x)) return shapeError(type, "trade must be an object");
	if (!isId(x.partnerTeamId)) return shapeError(type, "trade.partnerTeamId must be a club id");
	if (!isIdList(x.send)) return shapeError(type, "trade.send must be a list of player ids (may be empty)");
	if (!isIdList(x.receive)) return shapeError(type, "trade.receive must be a list of player ids (may be empty)");
	if (x.sendPicks !== undefined && !isPickList(x.sendPicks)) return shapeError(type, "trade.sendPicks must be a list of { season, round, original }");
	if (x.receivePicks !== undefined && !isPickList(x.receivePicks)) return shapeError(type, "trade.receivePicks must be a list of { season, round, original }");
	const out: TradeInput = { partnerTeamId: x.partnerTeamId, send: x.send, receive: x.receive };
	if (x.sendPicks) out.sendPicks = x.sendPicks.map((p) => ({ season: p.season, round: p.round, original: p.original }));
	if (x.receivePicks) out.receivePicks = x.receivePicks.map((p) => ({ season: p.season, round: p.round, original: p.original }));
	return out;
};

export const validateAction = (input: unknown): Validation => {
	if (!isRecord(input)) return { ok: false, error: `An action is a JSON object with a "type"; got ${input === null ? "null" : typeof input}. Types: ${Object.keys(HINTS).join(", ")}.` };
	const type = input.type;
	if (typeof type !== "string" || !(type in HINTS)) return { ok: false, error: `Unknown action type ${JSON.stringify(type)}. Types: ${Object.keys(HINTS).join(", ")}. Run help for shapes.` };
	const t = type as GameActionType;
	switch (t) {
		case "setHumanTeam":
			return input.teamId === null || isId(input.teamId) ? { ok: true, action: { type: t, teamId: input.teamId } } : shapeError(t, "teamId must be a club id or null for observer mode");
		case "clearLineup":
		case "skipFreeAgency":
			return { ok: true, action: { type: t } };
		case "setAutoMode":
			return typeof input.on === "boolean" ? { ok: true, action: { type: t, on: input.on } } : shapeError(t, "on must be true or false");
		case "setMatchPhysics": {
			// Absent leaves a knob alone and null clears it; anything else must be a number,
			// and the ranges are the seam's so a rejection here reads the same as one there.
			const action: Extract<GameAction, { type: "setMatchPhysics" }> = { type: t };
			if (input.gravityMps2 !== undefined) {
				const g = input.gravityMps2;
				if (g !== null && (typeof g !== "number" || !Number.isFinite(g) || g <= 0)) return shapeError(t, "gravityMps2 must be a number above zero, or null to play on Earth");
				action.gravityMps2 = g as number | null;
			}
			if (input.spoutElevationDeg !== undefined) {
				const e = input.spoutElevationDeg;
				if (e !== null && (typeof e !== "number" || !Number.isFinite(e) || e < 0 || e >= 90)) return shapeError(t, "spoutElevationDeg must be a number from 0 up to (not including) 90, or null to roll the ball out");
				action.spoutElevationDeg = e as number | null;
			}
			if (input.spoutSpeedMps !== undefined) {
				const v = input.spoutSpeedMps;
				if (v !== null && (typeof v !== "number" || !Number.isFinite(v) || v <= 0 || v > SPOUT_SPEED_MAX)) return shapeError(t, `spoutSpeedMps must be a number above zero and at most ${SPOUT_SPEED_MAX}, or null for the specified 1.5 m/s`);
				action.spoutSpeedMps = v as number | null;
			}
			if (input.rotationRpm !== undefined) {
				const r = input.rotationRpm;
				if (r !== null && (typeof r !== "number" || !Number.isFinite(r) || r < ROTATION_RPM_MIN || r > ROTATION_RPM_MAX)) return shapeError(t, `rotationRpm must be a number between ${ROTATION_RPM_MIN} and ${ROTATION_RPM_MAX}, or null for the specified 1 rev/min`);
				action.rotationRpm = r as number | null;
			}
			if (action.gravityMps2 === undefined && action.spoutElevationDeg === undefined && action.spoutSpeedMps === undefined && action.rotationRpm === undefined) return shapeError(t, "give gravityMps2, spoutElevationDeg, spoutSpeedMps, rotationRpm, or any combination");
			return { ok: true, action };
		}
		case "hireCoach":
			return isId(input.coachId) ? { ok: true, action: { type: t, coachId: input.coachId } } : shapeError(t, "coachId must be a coach id from observe({ sections: [\"coaches\"] })");
		case "respondTradeOffer":
			if (!isId(input.offerId)) return shapeError(t, "offerId must be an offer id from observe({ sections: [\"offers\"] })");
			if (typeof input.accept !== "boolean") return shapeError(t, "accept must be true or false");
			return { ok: true, action: { type: t, offerId: input.offerId, accept: input.accept } };
		case "waive":
		case "draftPick":
			return isId(input.playerId) ? { ok: true, action: { type: t, playerId: input.playerId } } : shapeError(t, "playerId must be a player id");
		case "signFreeAgent": {
			if (!isId(input.playerId)) return shapeError(t, "playerId must be a player id");
			if (input.years !== undefined && !finite(input.years)) return shapeError(t, "years must be a number");
			return { ok: true, action: input.years === undefined ? { type: t, playerId: input.playerId } : { type: t, playerId: input.playerId, years: input.years } };
		}
		case "resignDecision":
			if (!isId(input.playerId)) return shapeError(t, "playerId must be a player id");
			if (typeof input.keep !== "boolean") return shapeError(t, "keep must be true or false");
			return { ok: true, action: { type: t, playerId: input.playerId, keep: input.keep } };
		case "setLineup": {
			const given = input.slots;
			if (!isRecord(given)) return shapeError(t, "slots must be an object keyed W, P1, P2, S1, S2, A, R");
			const missing = SLOT_IDS.filter((s) => !isId(given[s]));
			if (missing.length > 0) return shapeError(t, `slots is missing ${missing.join(", ")} (required: ${SLOT_IDS.join(", ")}, player ids from observe().you.roster)`);
			if (input.bench !== undefined && !isIdList(input.bench)) return shapeError(t, "bench must be a list of player ids");
			const slots = {} as Record<SlotId, string>;
			for (const s of SLOT_IDS) slots[s] = given[s] as string;
			return { ok: true, action: input.bench === undefined ? { type: t, slots } : { type: t, slots, bench: input.bench } };
		}
		case "setTactics":
			return isRecord(input.tactics) ? { ok: true, action: { type: t, tactics: input.tactics } } : shapeError(t, "tactics must be an object ({} clears)");
		case "submitFaOffers": {
			if (!Array.isArray(input.offers)) return shapeError(t, "offers must be a list");
			for (const o of input.offers) {
				if (!isRecord(o) || !isId(o.playerId) || !finite(o.amount) || !finite(o.years)) return shapeError(t, "each offer needs playerId (string), amount (number) and years (number)");
			}
			return { ok: true, action: { type: t, offers: input.offers.map((o) => ({ playerId: (o as { playerId: string }).playerId, amount: (o as { amount: number }).amount, years: (o as { years: number }).years })) } };
		}
		case "evalTrade":
		case "executeTrade": {
			const trade = tradeInput(t, input.trade);
			if ("ok" in trade) return trade;
			return { ok: true, action: { type: t, trade } };
		}
	}
};
