/**
 * Retirements, the new class, and the lottery.
 *
 * Careers end before the class is minted so the pool reflects who is
 * leaving; the class is minted on ids, the lottery drawn on the draft
 * season's fork, and the full order staged for the draft phase.
 */

import { labels } from "../../rng/labels";
import type { PhaseDefinition } from "../definitions";
import { retirementHazard } from "../development";
import { buildDraftSlots, draftOrderOf, mintDraftClass, pickOwner } from "../draft";
import { structuralInvariants } from "../invariants";
import { removeFromRoster } from "../roster";
import { playerName, pushNews, pushTransaction, seasonRng, teamAbbrev } from "../support";
import type { LeagueState } from "../types";
import { playerValue } from "../value";

export const runRetirements = (state: LeagueState): string[] => {
	const root = seasonRng(state);
	const retired: string[] = [];
	for (const pid of Object.keys(state.careers).sort()) {
		const career = state.careers[pid]!;
		const player = state.players[pid];
		if (!player || career.status !== "active") continue;
		// Prospects never drafted retire quietly after two unsigned seasons; everyone else by the hazard.
		const unsigned = !career.teamId;
		const hazard = retirementHazard(player.age, playerValue(player), unsigned);
		if (hazard <= 0) continue;
		if (!root.fork(labels.retire(state.season, pid)).chance(hazard)) continue;
		const teamId = career.teamId;
		if (teamId) removeFromRoster(state, teamId, pid);
		career.status = "retired";
		career.retiredSeason = state.season;
		delete career.contract;
		delete career.injury;
		delete career.suspension;
		retired.push(pid);
		pushTransaction(state, teamId ? { kind: "retire", season: state.season, teamId, playerId: pid, age: player.age } : { kind: "retire", season: state.season, playerId: pid, age: player.age });
		pushNews(state, {
			importance: career.awards.some((a) => a.award === "mvp") ? "headline" : teamId ? "medium" : "low",
			category: "milestone",
			text: `${playerName(state, pid)}${teamId ? ` (${teamAbbrev(state, teamId)})` : ""} retires at ${player.age}.`,
			teamIds: teamId ? [teamId] : [],
			playerIds: [pid],
		});
	}
	return retired;
};

export const draftLotteryPhase: PhaseDefinition = {
	phase: "draftLottery",
	enter({ state }) {
		const outcome = state.pendingOutcome;
		if (!outcome) throw new Error("draftLottery: no season outcome");
		runRetirements(state);
		const draftSeason = state.season + 1;
		const prospects = mintDraftClass(state, draftSeason, state.config.draftClassSize);
		const order = draftOrderOf(state, outcome, draftSeason);
		state.pendingDraft = { season: draftSeason, lottery: order.lottery, order: buildDraftSlots(order, state.config.draftRounds, (round, original) => pickOwner(state, draftSeason, round, original)), prospects };
		pushNews(state, {
			importance: "high",
			category: "season",
			text: `Draft lottery: ${order.lottery.winners.map((t, i) => `${teamAbbrev(state, t)} pick ${i + 1}`).join(", ")}. ${prospects.length} prospects declared.`,
			teamIds: order.lottery.winners,
			playerIds: [],
		});
	},
	isComplete() {
		return true;
	},
	invariants({ state }) {
		const out = structuralInvariants(state, { checkBand: false });
		const d = state.pendingDraft;
		if (!d) out.push("no pending draft");
		else {
			if (d.order.length !== state.config.draftRounds * state.teamIds.length) out.push(`draft order has ${d.order.length} slots`);
			for (const pid of d.prospects) if (state.careers[pid]?.teamId) out.push(`prospect ${pid} already rostered`);
		}
		return out;
	},
};
