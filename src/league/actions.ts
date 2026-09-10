/**
 * What a club's manager may do.
 *
 * Every mutation here is a value-returning function that validates first
 * and never advances time; a bad request comes back as `{ ok: false }` with
 * a code and a sentence, never a throw, because the caller is usually an
 * agent that has to read the answer. When a human club is configured, only
 * that club may act; a league with no human club lets tests act as anyone.
 * `autoResolvePending` is the CPU policy applied to the human's own
 * decision, so an autopiloted off-season matches an all-CPU one.
 */

import type { LineupInput } from "../engine/types";
import type { TacticsOverride } from "../tactics/types";
import { SLOT_IDS } from "../team/types";
import { labels } from "../rng/labels";
import { BENCH_MAX, CONTRACT_YEARS_MAX, FA_ROUNDS, SPOUT_SPEED_MAX } from "./constants";
import { ROTATION_RPM_MAX, ROTATION_RPM_MIN } from "../geometry/constants";
import { canSign, contractSeasonOf, makeContract, signContract } from "./contracts";
import { cpuPick } from "./draft";
import { makeDraftPick, remainingProspects, stepDraft } from "./effects/draft";
import { setFaPending } from "./effects/freeAgency";
import { refreshRosterLimitGate } from "./effects/preseason";
import { cpuResignVerdict, keepPlayer, nextResignPending, releasePlayer } from "./effects/resign";
import { hireCoach as hireCoachRecord } from "./coaches";
import { runCpuFreeAgency, runFaRound, type FaRoundResult, type HumanOffer } from "./freeAgency";
import { can, type LeagueAction } from "./guards";
import { addToRoster, isHuman, waiveFromRoster } from "./roster";
import { playerName, pushNews, pushTransaction, seasonRng, teamAbbrev } from "./support";
import { evaluateTrade, executeTrade, type TradeEvaluation, type TradeProposal } from "./trades";
import { fail, succeed, type ActionResult, type Contract, type DraftPickRecord, type LeagueState, type TradeOffer } from "./types";
import { askYears, contractAsk, playerValue, tradeValue } from "./value";

const idOrder = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

const authorize = (state: LeagueState, teamId: string, action: LeagueAction): ActionResult => {
	if (!state.teams[teamId]) return fail("unknownTeam", `Unknown club ${teamId}; ids are ${state.teamIds.join(", ")}.`);
	const human = state.config.humanTeamId;
	if (human !== undefined && teamId !== human) return fail("notHumanTeam", `You manage ${human} (${teamAbbrev(state, human)}); ${teamId} is not your club.`);
	if (!can(state, action)) {
		if (action === "trade" && state.phase.phase === "regularSeason") return fail("tradeDeadline", `The trade deadline (matchday ${state.config.tradeDeadlineMatchday}) has passed.`);
		return fail("wrongPhase", `"${action}" is not allowed during ${state.phase.phase}.`);
	}
	return succeed(undefined);
};

const requireRostered = (state: LeagueState, teamId: string, playerId: string): ActionResult => {
	if (!state.players[playerId]) return fail("unknownPlayer", `Unknown player ${playerId}.`);
	if (!state.teams[teamId]!.roster.includes(playerId)) return fail("notOnRoster", `${playerName(state, playerId)} (${playerId}) is not on ${teamId}.`);
	return succeed(undefined);
};

export const setHumanTeam = (state: LeagueState, teamId: string | null): ActionResult => {
	if (teamId !== null && !state.teams[teamId]) return fail("unknownTeam", `Unknown club ${teamId}; ids are ${state.teamIds.join(", ")}.`);
	if (state.pending && teamId !== state.config.humanTeamId) return fail("notPending", "Resolve your current club decision before changing control. You can enable automatic decisions to let the club handle it.");
	if (teamId === null) {
		delete state.config.humanTeamId;
		delete state.autoMode;
	} else state.config.humanTeamId = teamId;
	if (state.pending?.kind === "rosterLimit") delete state.pending;
	refreshRosterLimitGate(state);
	return succeed(undefined);
};

export const setAutoMode = (state: LeagueState, on: boolean): ActionResult => {
	if (on) state.autoMode = true;
	else delete state.autoMode;
	return succeed(undefined);
};

/**
 * Change the physics every future fixture is played under.
 *
 * Results already in the book stay as they were played -- this is not a rewrite
 * of the season, it is a change to the sport from the next match on. Absent keys
 * are left alone and `null` clears one back to the specified sport, so clearing
 * gravity does not have to restate the Spout. Both are validated here as well as
 * at the engine seam, because this is the one that a person is looking at.
 */
export const setMatchPhysics = (state: LeagueState, patch: { gravityMps2?: number | null; spoutElevationDeg?: number | null; spoutSpeedMps?: number | null; rotationRpm?: number | null }): ActionResult => {
	if (patch.gravityMps2 !== undefined && patch.gravityMps2 !== null && (!Number.isFinite(patch.gravityMps2) || patch.gravityMps2 <= 0)) {
		return fail("physicsInvalid", `Gravity must be a number above zero, got ${patch.gravityMps2}.`);
	}
	if (patch.spoutElevationDeg !== undefined && patch.spoutElevationDeg !== null && (!Number.isFinite(patch.spoutElevationDeg) || patch.spoutElevationDeg < 0 || patch.spoutElevationDeg >= 90)) {
		return fail("physicsInvalid", `Spout elevation must be at least 0 and below 90 degrees, got ${patch.spoutElevationDeg}.`);
	}
	if (patch.spoutSpeedMps !== undefined && patch.spoutSpeedMps !== null && (!Number.isFinite(patch.spoutSpeedMps) || patch.spoutSpeedMps <= 0 || patch.spoutSpeedMps > SPOUT_SPEED_MAX)) {
		return fail("physicsInvalid", `Spout speed must be above zero and at most ${SPOUT_SPEED_MAX} m/s, got ${patch.spoutSpeedMps}.`);
	}
	if (patch.rotationRpm !== undefined && patch.rotationRpm !== null && (!Number.isFinite(patch.rotationRpm) || patch.rotationRpm < ROTATION_RPM_MIN || patch.rotationRpm > ROTATION_RPM_MAX)) {
		return fail("physicsInvalid", `Keep rotation must be between ${ROTATION_RPM_MIN} and ${ROTATION_RPM_MAX} rev/min, got ${patch.rotationRpm}.`);
	}
	if (patch.gravityMps2 !== undefined) {
		if (patch.gravityMps2 === null) delete state.config.gravityMps2;
		else state.config.gravityMps2 = patch.gravityMps2;
	}
	if (patch.spoutElevationDeg !== undefined) {
		if (patch.spoutElevationDeg === null) delete state.config.spoutElevationDeg;
		else state.config.spoutElevationDeg = patch.spoutElevationDeg;
	}
	if (patch.spoutSpeedMps !== undefined) {
		if (patch.spoutSpeedMps === null) delete state.config.spoutSpeedMps;
		else state.config.spoutSpeedMps = patch.spoutSpeedMps;
	}
	if (patch.rotationRpm !== undefined) {
		if (patch.rotationRpm === null) delete state.config.rotationRpm;
		else state.config.rotationRpm = patch.rotationRpm;
	}
	return succeed(undefined);
};

export const setLineup = (state: LeagueState, teamId: string, lineup: LineupInput): ActionResult => {
	const auth = authorize(state, teamId, "lineup");
	if (!auth.ok) return auth;
	const roster = state.teams[teamId]!.roster;
	const slotIds = SLOT_IDS.map((s) => lineup.slots?.[s]);
	const missing = SLOT_IDS.filter((s) => typeof lineup.slots?.[s] !== "string");
	if (missing.length > 0) return fail("lineupInvalid", `Lineup is missing slots ${missing.join(", ")}. Required: ${SLOT_IDS.join(", ")}.`);
	const all = [...slotIds, ...(lineup.bench ?? [])] as string[];
	if (new Set(all).size !== all.length) return fail("lineupInvalid", "A player appears twice in the lineup.");
	for (const id of all) if (!roster.includes(id)) return fail("notOnRoster", `${id} is not on ${teamId}.`);
	if ((lineup.bench ?? []).length > BENCH_MAX) return fail("lineupInvalid", `At most ${BENCH_MAX} on the bench (section 6).`);
	state.teams[teamId]!.lineup = { slots: { ...lineup.slots }, bench: [...(lineup.bench ?? [])] };
	return succeed(undefined);
};

export const clearLineup = (state: LeagueState, teamId: string): ActionResult => {
	const auth = authorize(state, teamId, "lineup");
	if (!auth.ok) return auth;
	delete state.teams[teamId]!.lineup;
	return succeed(undefined);
};

const TACTICS_VOCAB: Record<string, readonly string[]> = {
	tempo: ["slow", "balanced", "fast"],
	shots: ["ones", "balanced", "twos"],
	formation: ["sweep", "doubleShelf", "highPivot", "wideSweep"],
	defence: ["axis", "shadeLead", "press"],
	spoutPress: ["never", "situational", "always"],
	bandSwitch: ["never", "loadOnly", "eager"],
	subs: ["tight", "balanced", "deep"],
	sixDrop: ["S2", "R"],
};

const PRESS_POLICIES: readonly string[] = ["never", "situational", "always", "counter"];
const MARKING_SLOTS: readonly string[] = ["S1", "S2", "P2"];

/** The plan override's shape: slots must be slots, marks must be marking slots, dials in [0, 1]. Returns a message or null. */
const validatePlanOverride = (v: unknown): string | null => {
	if (typeof v !== "object" || v === null || Array.isArray(v)) return "plan must be an object.";
	const slots: readonly string[] = SLOT_IDS;
	for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
		if (x === undefined) continue;
		switch (k) {
			case "exploit":
			case "protect":
				if (x !== null && (typeof x !== "string" || !slots.includes(x))) return `plan.${k} must be a slot (${slots.join(", ")}) or null.`;
				break;
			case "marks":
				if (typeof x !== "object" || x === null) return "plan.marks must map S1, S2 or P2 to an opponent slot.";
				for (const [own, opp] of Object.entries(x as Record<string, unknown>)) {
					if (!MARKING_SLOTS.includes(own) || typeof opp !== "string" || !slots.includes(opp)) return "plan.marks must map S1, S2 or P2 to an opponent slot.";
				}
				break;
			case "press":
				if (typeof x !== "string" || !PRESS_POLICIES.includes(x)) return `plan.press must be one of ${PRESS_POLICIES.join(", ")}.`;
				break;
			case "pace":
			case "shotMix":
				if (typeof x !== "number" || !Number.isFinite(x) || x < 0 || x > 1) return `plan.${k} must be a number in [0, 1].`;
				break;
			default:
				return `Unknown plan key "${k}". Keys: exploit, protect, marks, press, pace, shotMix.`;
		}
	}
	return null;
};

export const setTactics = (state: LeagueState, teamId: string, tactics: TacticsOverride | undefined): ActionResult => {
	const auth = authorize(state, teamId, "tactics");
	if (!auth.ok) return auth;
	if (tactics === undefined || Object.keys(tactics).length === 0) {
		delete state.teams[teamId]!.tactics;
		return succeed(undefined);
	}
	const roster = state.teams[teamId]!.roster;
	for (const [k, v] of Object.entries(tactics)) {
		if (v === undefined) continue;
		const vocab = TACTICS_VOCAB[k];
		if (vocab) {
			if (typeof v !== "string" || !vocab.includes(v)) return fail("tacticsInvalid", `${k} must be one of ${vocab.join(", ")}.`);
		} else if (k === "plan") {
			const bad = validatePlanOverride(v);
			if (bad) return fail("tacticsInvalid", bad);
		} else if (k === "closingSeven" || k === "stillShotOrder") {
			if (!Array.isArray(v) || v.some((id) => typeof id !== "string" || !roster.includes(id))) return fail("tacticsInvalid", `${k} must list players on ${teamId}.`);
			if (k === "closingSeven" && v.length !== 7) return fail("tacticsInvalid", "closingSeven must name exactly seven players.");
			if (k === "stillShotOrder" && v.length !== 3) return fail("tacticsInvalid", "stillShotOrder must name exactly three players.");
		} else {
			return fail("tacticsInvalid", `Unknown tactics key "${k}". Keys: ${[...Object.keys(TACTICS_VOCAB), "closingSeven", "stillShotOrder", "plan"].join(", ")}.`);
		}
	}
	state.teams[teamId]!.tactics = { ...tactics };
	return succeed(undefined);
};

export const signFreeAgent = (state: LeagueState, teamId: string, playerId: string, years?: number): ActionResult<Contract> => {
	const auth = authorize(state, teamId, "sign");
	if (!auth.ok) return auth as ActionResult<Contract>;
	const player = state.players[playerId];
	const career = state.careers[playerId];
	if (!player || !career) return fail("unknownPlayer", `Unknown player ${playerId}.`);
	if (career.status !== "active" || career.teamId) return fail("notFreeAgent", `${player.name} is not a free agent${career.teamId ? ` (on ${career.teamId})` : ""}.`);
	if (state.teams[teamId]!.roster.length >= state.config.rosterMax) return fail("rosterBand", `Roster is at the maximum of ${state.config.rosterMax}; waive someone first.`);
	const season = contractSeasonOf(state);
	const amount = contractAsk(playerValue(player), state.config.contractMin, state.config.contractMax);
	const yrs = years ?? askYears(player.age);
	if (!(yrs >= 1 && yrs <= CONTRACT_YEARS_MAX)) return fail("contractInvalid", `Years must be 1..${CONTRACT_YEARS_MAX}.`);
	const check = canSign(state, teamId, amount, { season });
	if (!check.ok) return check as ActionResult<Contract>;
	const contract = signContract(state, amount, yrs, season);
	addToRoster(state, teamId, playerId);
	career.contract = contract;
	pushTransaction(state, { kind: "sign", season, teamId, playerId, contract, mechanism: isHuman(state, teamId) ? "human" : "market" });
	pushNews(state, { importance: amount >= 10 ? "high" : "low", category: "transaction", text: `${teamAbbrev(state, teamId)} sign ${player.name} for ${amount} over ${yrs}.`, teamIds: [teamId], playerIds: [playerId] });
	refreshRosterLimitGate(state);
	return succeed(contract);
};

export const waivePlayer = (state: LeagueState, teamId: string, playerId: string): ActionResult<{ charge: number }> => {
	const auth = authorize(state, teamId, "waive");
	if (!auth.ok) return auth as ActionResult<{ charge: number }>;
	const r = requireRostered(state, teamId, playerId);
	if (!r.ok) return r as ActionResult<{ charge: number }>;
	const charge = waiveFromRoster(state, teamId, playerId, contractSeasonOf(state));
	if (state.resignProgress) nextResignPending(state);
	refreshRosterLimitGate(state);
	return succeed({ charge });
};

export const proposeTrade = (state: LeagueState, proposal: TradeProposal): TradeEvaluation => evaluateTrade(state, proposal);

/** Answer a CPU club's offer: accept executes it as the club proposed it, if it is still legal; decline drops it. */
export const respondTradeOffer = (state: LeagueState, teamId: string, offerId: string, accept: boolean): ActionResult<{ offer: TradeOffer; evaluation?: TradeEvaluation }> => {
	const auth = authorize(state, teamId, "trade");
	if (!auth.ok) return auth as ActionResult<{ offer: TradeOffer; evaluation?: TradeEvaluation }>;
	const offer = (state.tradeOffers ?? []).find((o) => o.id === offerId);
	if (!offer) return fail("tradeIllegal", `No open offer ${offerId}; open offers are in observe({ sections: ["offers"] }).`);
	const drop = (): void => {
		state.tradeOffers = (state.tradeOffers ?? []).filter((o) => o.id !== offerId);
		if (state.tradeOffers.length === 0) delete state.tradeOffers;
	};
	if (!accept) {
		drop();
		return succeed({ offer });
	}
	const proposal: TradeProposal = { from: offer.from, to: teamId, give: [...offer.give], receive: [...offer.receive], ...(offer.givePicks.length > 0 ? { givePicks: [...offer.givePicks] } : {}), ...(offer.receivePicks.length > 0 ? { receivePicks: [...offer.receivePicks] } : {}) };
	const evaluation = evaluateTrade(state, proposal);
	if (!evaluation.legal) {
		drop();
		return fail("tradeIllegal", `The offer is no longer possible: ${evaluation.reasons.join(" ")}`);
	}
	executeTrade(state, proposal, state.active?.matchday ?? 0);
	drop();
	return succeed({ offer, evaluation });
};

/** Hire a coach from the offseason pool. Never forced: a club keeps its coach until it chooses otherwise. */
export const hireCoach = (state: LeagueState, teamId: string, coachId: string): ActionResult<{ coachId: string; name: string }> => {
	const auth = authorize(state, teamId, "hire");
	if (!auth.ok) return auth as ActionResult<{ coachId: string; name: string }>;
	const coach = state.coaches?.[coachId];
	if (!coach || coach.teamId || !(state.coachPool ?? []).includes(coachId)) return fail("unknownPlayer", `No coach ${coachId} in the pool; candidates are in observe({ sections: ["coaches"] }).`);
	if (state.teams[teamId]!.coachId === coachId) return fail("unknownPlayer", `${coach.name} already coaches your club.`);
	const season = state.phase.phase === "offseason" ? state.season + 1 : state.season;
	hireCoachRecord(state, teamId, coachId, season);
	return succeed({ coachId, name: coach.name });
};

export const executeHumanTrade = (state: LeagueState, proposal: TradeProposal): ActionResult<TradeEvaluation> => {
	const auth = authorize(state, proposal.from, "trade");
	if (!auth.ok) return auth as ActionResult<TradeEvaluation>;
	if (!state.teams[proposal.to]) return fail("unknownTeam", `Unknown club ${proposal.to}.`);
	const ev = evaluateTrade(state, proposal);
	if (!ev.legal) return fail("tradeIllegal", ev.reasons.join(" "));
	if (!ev.acceptable) return fail("tradeRejected", ev.reasons.join(" "));
	executeTrade(state, proposal, state.active?.matchday ?? 0);
	refreshRosterLimitGate(state);
	return succeed(ev);
};

export const draftPick = (state: LeagueState, teamId: string, playerId: string): ActionResult<DraftPickRecord> => {
	const auth = authorize(state, teamId, "draftPick");
	if (!auth.ok) return auth as ActionResult<DraftPickRecord>;
	const pending = state.pending;
	if (!pending || pending.kind !== "draftPick") return fail("notPending", "No draft pick is waiting on you.");
	if (pending.teamId !== teamId) return fail("notOnTheClock", `${pending.teamId} is on the clock, not ${teamId}.`);
	if (!state.players[playerId]) return fail("unknownPlayer", `Unknown prospect ${playerId}.`);
	const left = remainingProspects(state);
	if (!left.includes(playerId)) {
		return fail(state.draftProgress?.taken.includes(playerId) ? "alreadyTaken" : "unknownPlayer", `${playerName(state, playerId)} is not available; ${left.length} prospects remain.`);
	}
	delete state.pending;
	const record = makeDraftPick(state, playerId);
	stepDraft(state);
	return succeed(record);
};

export const resignDecision = (state: LeagueState, teamId: string, playerId: string, keep: boolean, deal?: Contract): ActionResult<Contract | undefined> => {
	const auth = authorize(state, teamId, "resign");
	if (!auth.ok) return auth as ActionResult<Contract | undefined>;
	const pending = state.pending;
	if (!pending || pending.kind !== "resign") return fail("notPending", "No re-signing decision is waiting on you.");
	if (pending.playerId !== playerId) return fail("notPending", `The decision waiting is on ${playerName(state, pending.playerId)} (${pending.playerId}), not ${playerId}.`);
	let contract: Contract | undefined;
	if (keep) {
		const check = canSign(state, teamId, pending.ask.amount, { resign: true, season: pending.season });
		if (!check.ok) return check as ActionResult<Contract | undefined>;
		// A CPU verdict may shape the years; the amount is always the ask.
		const signed = deal && deal.amount === pending.ask.amount ? deal : pending.ask;
		keepPlayer(state, teamId, playerId, signed);
		contract = signed;
	} else {
		releasePlayer(state, teamId, playerId);
	}
	if (state.resignProgress) state.resignProgress.remaining = state.resignProgress.remaining.filter((id) => id !== playerId);
	delete state.pending;
	nextResignPending(state);
	return succeed(contract);
};

export const submitFaOffers = (state: LeagueState, teamId: string, offers: readonly HumanOffer[]): ActionResult<FaRoundResult> => {
	const auth = authorize(state, teamId, "faOffers");
	if (!auth.ok) return auth as ActionResult<FaRoundResult>;
	const progress = state.faProgress;
	if (!progress || state.pending?.kind !== "freeAgency") return fail("notPending", "The market is not open.");
	for (const o of offers) {
		if (typeof o.playerId !== "string" || typeof o.amount !== "number" || typeof o.years !== "number") return fail("contractInvalid", "Each offer needs playerId, amount and years.");
	}
	delete state.pending;
	const result = runFaRound(state, progress, offers);
	setFaPending(state);
	// The preseason gate enforces the roster floor once direct signings are
	// legal. A gate here would trap an unfinished rebuild in a closed market.
	return succeed(result);
};

export const skipFreeAgency = (state: LeagueState, teamId: string): ActionResult<FaRoundResult[]> => {
	const auth = authorize(state, teamId, "faOffers");
	if (!auth.ok) return auth as ActionResult<FaRoundResult[]>;
	const progress = state.faProgress;
	if (!progress || state.pending?.kind !== "freeAgency") return fail("notPending", "The market is not open.");
	delete state.pending;
	const rounds: FaRoundResult[] = [];
	while (progress.round <= FA_ROUNDS) rounds.push(runFaRound(state, progress));
	setFaPending(state);
	return succeed(rounds);
};

/** CPU policy for the human's own pending decision. */
export const autoResolvePending = (state: LeagueState): void => {
	const pending = state.pending;
	const human = state.config.humanTeamId;
	if (!pending || !human) return;
	switch (pending.kind) {
		case "draftPick": {
			const left = remainingProspects(state);
			if (left.length === 0) return;
			const slot = state.pendingDraft?.order.find((o) => o.overall === pending.overall) ?? { round: pending.round, teamId: human };
			const pick = cpuPick(seasonRng(state).fork(labels.draftBoard(pending.season, human)), state, human, left);
			delete state.pending;
			makeDraftPick(state, pick);
			stepDraft(state);
			return;
		}
		case "resign": {
			// The same policy every CPU club runs.
			const verdict = cpuResignVerdict(state, human, pending.playerId);
			resignDecision(state, human, pending.playerId, verdict.keep, verdict.contract);
			return;
		}
		case "freeAgency": {
			const progress = state.faProgress;
			if (!progress) return;
			delete state.pending;
			// `runCpuFreeAgency` ends in `finalizeMarket`. Handing the spent progress
			// back to `setFaPending` ran it a SECOND time, and with `cpuHuman: false`
			// -- so the human club was settled under a different policy than the pass
			// that had just run. Settle once here and clear the market ourselves.
			runCpuFreeAgency(state, progress, true);
			delete state.faProgress;
			return;
		}
		case "rosterLimit": {
			const team = state.teams[human]!;
			const season = contractSeasonOf(state);
			let guard = 0;
			while (refreshRosterLimitGate(state) && guard++ < 32) {
				const breach = state.pending?.kind === "rosterLimit" ? state.pending.breach : 0;
				if (breach > 0) {
					const worst = [...team.roster].sort((a, b) => tradeValue(state.players[a]!, state.careers[a]?.contract, season) - tradeValue(state.players[b]!, state.careers[b]?.contract, season) || idOrder(a, b))[0]!;
					waiveFromRoster(state, human, worst, season);
				} else if (breach < 0) {
					const pool = Object.values(state.careers)
						.filter((c) => c.status === "active" && !c.teamId)
						.map((c) => c.playerId)
						.sort((a, b) => playerValue(state.players[b]!) - playerValue(state.players[a]!) || idOrder(a, b));
					const pid = pool.find(() => canSign(state, human, state.config.contractMin, { season }).ok);
					if (!pid) return;
					const contract = signContract(state, state.config.contractMin, askYears(state.players[pid]!.age), season);
					addToRoster(state, human, pid);
					state.careers[pid]!.contract = contract;
					pushTransaction(state, { kind: "sign", season, teamId: human, playerId: pid, contract, mechanism: "backfill" });
				} else {
					return;
				}
			}
			refreshRosterLimitGate(state);
			return;
		}
	}
};
