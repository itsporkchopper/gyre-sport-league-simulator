/**
 * Draft night.
 *
 * CPU clubs pick on their own fork as soon as they are on the clock; the
 * board stops at a human slot with a pending decision and resumes when the
 * pick is made. Every drafted player signs the rookie scale for his slot.
 */

import { labels } from "../../rng/labels";
import { rookieContract } from "../contracts";
import type { PhaseDefinition } from "../definitions";
import { cpuPick } from "../draft";
import { structuralInvariants } from "../invariants";
import { addToRoster, isHuman } from "../roster";
import { playerName, pushNews, pushTransaction, seasonRng, teamAbbrev } from "../support";
import type { DraftPickRecord, LeagueState } from "../types";

export const remainingProspects = (state: LeagueState): string[] => {
	const d = state.pendingDraft;
	const p = state.draftProgress;
	if (!d || !p) return [];
	const taken = new Set(p.taken);
	return d.prospects.filter((id) => !taken.has(id));
};

/** Record the pick at the cursor for `playerId`. Caller has validated. */
export const makeDraftPick = (state: LeagueState, playerId: string): DraftPickRecord => {
	const d = state.pendingDraft!;
	const p = state.draftProgress!;
	const slot = d.order[p.cursor]!;
	const contract = rookieContract(slot.round, slot.pick, d.season, state.config.salaryCap);
	addToRoster(state, slot.teamId, playerId);
	const career = state.careers[playerId]!;
	career.contract = contract;
	career.draft = { season: d.season, round: slot.round, pick: slot.pick, overall: slot.overall, teamId: slot.teamId };
	const record: DraftPickRecord = { ...slot, playerId };
	p.picks.push(record);
	p.taken.push(playerId);
	p.cursor += 1;
	pushTransaction(state, { kind: "draft", season: d.season, teamId: slot.teamId, playerId, round: slot.round, pick: slot.pick, overall: slot.overall, contract });
	if (slot.round === 1) {
		pushNews(state, { importance: slot.overall <= 3 ? "high" : "low", category: "transaction", text: `Pick ${slot.overall}: ${teamAbbrev(state, slot.teamId)} select ${playerName(state, playerId)}.`, teamIds: [slot.teamId], playerIds: [playerId] });
	}
	return record;
};

const finishDraft = (state: LeagueState): void => {
	const d = state.pendingDraft!;
	const p = state.draftProgress!;
	state.history.drafts.push({ season: d.season, lottery: d.lottery, picks: [...p.picks] });
	if (state.pickOwnership) {
		for (const key of Object.keys(state.pickOwnership)) if (key.startsWith(`${d.season}:`)) delete state.pickOwnership[key];
		if (Object.keys(state.pickOwnership).length === 0) delete state.pickOwnership;
	}
	delete state.draftProgress;
	delete state.pendingDraft;
	if (state.pending?.kind === "draftPick") delete state.pending;
};

/** Run CPU picks until a human slot or the end of the board. */
export const stepDraft = (state: LeagueState): void => {
	const d = state.pendingDraft;
	const p = state.draftProgress;
	if (!d || !p) return;
	const root = seasonRng(state);
	while (p.cursor < d.order.length) {
		const slot = d.order[p.cursor]!;
		const left = remainingProspects(state);
		if (left.length === 0) {
			p.cursor = d.order.length;
			break;
		}
		if (isHuman(state, slot.teamId) && !state.autoMode) {
			state.pending = { kind: "draftPick", teamId: slot.teamId, season: d.season, round: slot.round, pick: slot.pick, overall: slot.overall };
			return;
		}
		const pick = cpuPick(root.fork(labels.draftBoard(d.season, slot.teamId)), state, slot.teamId, left);
		makeDraftPick(state, pick);
	}
	finishDraft(state);
};

export const draftPhase: PhaseDefinition = {
	phase: "draft",
	enter({ state }) {
		const d = state.pendingDraft;
		if (!d) throw new Error("draft: no pending draft");
		state.draftProgress = { season: d.season, cursor: 0, taken: [], picks: [] };
		stepDraft(state);
	},
	isComplete({ state }) {
		return state.draftProgress === undefined;
	},
	invariants({ state }) {
		const out = structuralInvariants(state, { checkBand: false });
		const rec = state.history.drafts.at(-1);
		if (!rec || rec.season !== state.season + 1) out.push("draft not recorded");
		else if (new Set(rec.picks.map((p) => p.playerId)).size !== rec.picks.length) out.push("a prospect was drafted twice");
		return out;
	},
};
