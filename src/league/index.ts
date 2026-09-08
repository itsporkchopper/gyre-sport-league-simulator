/**
 * The league layer: everything above a single match.
 *
 * Nothing in here names a concrete engine; the conductor is handed a
 * `MatchEngine` and every consumer of this barrel gets a plain-JSON state.
 */

export * from "./types";
export * from "./config";
export * from "./constants";
export * from "./phases";
export * from "./guards";
export * from "./schedule";
export * from "./standings";
export * from "./playoffs";
export * from "./names";
export { canonicalJson, serializeLeague, deserializeLeague, LeagueSaveError, LEAGUE_SAVE_VERSION, type LeagueSave } from "./serialize";
export { structuralInvariants } from "./invariants";
export { seasonRng } from "./support";
export { emptyPlayerTotals, emptyTeamTotals, addPlayerLine, addTeamLine, asPlayerLine, asTeamLine, derivedOfTotals, perGame } from "./stats";
export { playerValue, valueOfAttrs, bestRole, contractAsk, askYears, yearsLeft, tradeValue, weakestSlot } from "./value";
export { payroll, capSpace, canSign, rookieContract, waiveCharge, makeContract, contractSeasonOf, isActiveContract } from "./contracts";
export { teamOf, rosterPlayers, rosterBandBreach, freeAgentIds, isHuman, humanTeamId, addToRoster, removeFromRoster, waiveFromRoster, normalizeRoster } from "./roster";
export { isAvailable, unavailableReason, availablePlayers, matchdaySquad, matchModifiersOf, type MatchdaySquad } from "./availability";
export { prepareFixture, keepsEvents } from "./request";
export { prepareMatchday, ingestMatchday, simulateMatchday, simulatePrepared } from "./matchday";
export { ingestResult, LeagueIngestError } from "./ingest";
export { rollInjuries, injuryProbability, applyInjury, tickAbsence, recoverKnocks, offseasonRecovery } from "./injuries";
export { disciplineFor } from "./discipline";
export { computeAwards, finalsMvpOf, mvpScore, wardenScore } from "./awards";
export { developPlayer, expectedDelta, growthBoost, retirementHazard } from "./development";
export { mintDraftClass, runLottery, draftOrderOf, buildDraftSlots, cpuPick } from "./draft";
export { openMarket, runFaRound, finalizeMarket, runCpuFreeAgency, type HumanOffer, type FaOfferOutcome, type FaRoundResult } from "./freeAgency";
export { evaluateTrade, executeTrade, runCpuTradeRound, type TradeProposal, type TradeEvaluation } from "./trades";
export { emptyRecordBook, updateSingleMatchRecords, updateSeasonRecords } from "./records";
export type { PhaseContext, PhaseDefinition, MatchdayAdvance, MatchdayBegin, BegunMatchday, MatchdayPhase } from "./definitions";
export { refreshRosterLimitGate } from "./effects/preseason";
export { regularSeasonComplete } from "./effects/regularSeason";
export { remainingProspects, stepDraft, makeDraftPick } from "./effects/draft";
export { expiringPlayers, resignAsk } from "./effects/resign";
export { runRetirements } from "./effects/draftLottery";
export {
	createLeague,
	advanceMatchday,
	beginMatchday,
	finishMatchday,
	advancePhase,
	advanceToPhase,
	advanceSeason,
	advanceSeasons,
	pendingOf,
	LeagueError,
	PHASE_DEFINITIONS,
	type CreateLeagueOptions,
	type PhaseAdvance,
	type SeasonAdvance,
} from "./engine";
export * from "./actions";
export * from "./queries";
export { splits, careerTotals, versus, MATCHDAYS_PER_MONTH, type Split, type SplitBy } from "./splits";
