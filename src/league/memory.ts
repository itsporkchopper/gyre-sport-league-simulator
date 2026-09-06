/**
 * Head-to-head tactical memory: what a club learned against each opponent
 * this season.
 *
 * Before this module every match started with an empty bandit: the coach
 * who found the Spout press ruinous against a club in March had forgotten
 * it by April. The memory folds each box score's plays called, points by
 * play, sets called and points conceded by set into a per-opponent ledger,
 * reset each season, and hands the engine a prior shrunk to a few
 * pseudo-possessions scaled by the coach's adaptability. RNG-free; absent
 * memory is the empty intel the engine always had.
 */

import type { IntelPrior, Tally } from "../tactics/intel";
import { ATTACK_PLAYS, DEFENCE_PLAYS, type AttackPlayId, type DefencePlayId } from "../tactics/playbook";
import type { LeagueState, MatchBox } from "./types";

export interface TacticalMemory {
	season: number;
	ppr: Partial<Record<AttackPlayId, Tally>>;
	conceded: Partial<Record<DefencePlayId, Tally>>;
}

/** Pseudo-possessions a full-adaptability coach carries in from memory. */
export const MEMORY_PSEUDO_POSS = 4;

const add = <K extends string>(into: Partial<Record<K, Tally>>, id: K, pts: number, poss: number): void => {
	if (poss <= 0) return;
	const t = into[id] ?? { pts: 0, poss: 0 };
	t.pts += pts;
	t.poss += poss;
	into[id] = t;
};

const fold = (state: LeagueState, teamId: string, oppId: string, line: MatchBox["homeLine"]): void => {
	state.tacticalMemory ??= {};
	const mine = (state.tacticalMemory[teamId] ??= {});
	let m = mine[oppId];
	if (!m || m.season !== state.season) m = mine[oppId] = { season: state.season, ppr: {}, conceded: {} };
	for (const play of ATTACK_PLAYS) add(m.ppr, play, line.pointsByPlay[play], line.playsCalled[play]);
	for (const set of DEFENCE_PLAYS) add(m.conceded, set, line.pointsConcededBySet[set], line.setsCalled[set]);
};

/** Fold one box into both clubs' memory of each other. */
export const recordTacticalMemory = (state: LeagueState, box: MatchBox): void => {
	fold(state, box.home, box.away, box.homeLine);
	fold(state, box.away, box.home, box.awayLine);
};

/** What `teamId` remembers of `oppId` this season, or nothing. */
export const tacticalMemoryOf = (state: LeagueState, teamId: string, oppId: string): TacticalMemory | undefined => {
	const m = state.tacticalMemory?.[teamId]?.[oppId];
	return m && m.season === state.season ? m : undefined;
};

/** The engine's prior: the memory shrunk to pseudo-possessions by how much the coach trusts his reading. */
export const intelPriorOf = (memory: TacticalMemory | undefined, adaptability: number): IntelPrior | undefined => {
	if (!memory) return undefined;
	const weight = Math.round(MEMORY_PSEUDO_POSS * Math.max(0, Math.min(1, adaptability / 100)) * 100) / 100;
	if (weight <= 0) return undefined;
	return { ppr: structuredClone(memory.ppr), conceded: structuredClone(memory.conceded), weight };
};
