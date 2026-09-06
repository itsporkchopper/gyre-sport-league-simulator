/**
 * Read-side views of a league.
 *
 * The driver's observation and the tests both need the same answers: the
 * table, a club's roster with availability and value, the market, payroll,
 * a box score, leaders, the bracket, the draft board. Everything here is a
 * pure read; nothing draws or mutates.
 */

import type { GyreAttributes } from "../attributes/derive";
import { attrsOfPlayer } from "../team/generate";
import { roleFits } from "../team/roles";
import type { Role, SlotId } from "../team/types";
import { SLOT_IDS } from "../team/types";
import { isAvailable, unavailableReason } from "./availability";
import { capSpace, payroll } from "./contracts";
import { legalActions } from "./guards";
import { freeAgentIds, teamOf } from "./roster";
import { fixturesOn, type Fixture } from "./schedule";
import { standingsTable, type StandingRow } from "./standings";
import type { LeagueState, MatchBox, PlayerCareer, PlayerTotals } from "./types";
import { bestRole, contractAsk, playerValue, yearsLeft } from "./value";

export { legalActions, teamOf };

export const standings = (state: LeagueState): StandingRow[] => standingsTable(state.teamIds, state.active?.results ?? []);

export const fixturesFor = (state: LeagueState, teamId: string): Fixture[] =>
	[...(state.active?.fixtures ?? []), ...(state.active?.playoffFixtures ?? [])].filter((f) => f.home === teamId || f.away === teamId);

export const playedIds = (state: LeagueState): Set<string> => new Set(Object.keys(state.active?.boxScores ?? {}));

export const upcomingFor = (state: LeagueState, teamId: string, n: number): Fixture[] => {
	const played = playedIds(state);
	return fixturesFor(state, teamId)
		.filter((f) => !played.has(f.id))
		.sort((a, b) => a.matchday - b.matchday || (a.id < b.id ? -1 : 1))
		.slice(0, n);
};

export const recentFor = (state: LeagueState, teamId: string, n: number): MatchBox[] =>
	Object.values(state.active?.boxScores ?? {})
		.filter((b) => b.home === teamId || b.away === teamId)
		.sort((a, b) => b.matchday - a.matchday || (a.fixtureId < b.fixtureId ? 1 : -1))
		.slice(0, n);

export const nextMatchdayFixtures = (state: LeagueState): Fixture[] => (state.active ? fixturesOn(state.active.fixtures, state.active.matchday) : []);

export interface RosterMemberView {
	playerId: string;
	name: string;
	age: number;
	role: Role;
	slot: SlotId | "bench" | "reserve";
	value: number;
	fits: Record<Role, number>;
	contract?: { amount: number; endSeason: number; yearsLeft: number };
	available: boolean;
	reason?: string;
	attrs: GyreAttributes;
	career: PlayerCareer;
}

export const rosterView = (state: LeagueState, teamId: string): RosterMemberView[] => {
	const team = state.teams[teamId];
	if (!team) return [];
	const t = team.roster.length >= 7 ? teamOf(state, teamId) : null;
	const slotOf = new Map<string, SlotId>();
	const lineup = team.lineup ?? (t ? { slots: t.depthChart.starters.slots, bench: t.depthChart.bench.slice(0, 5) } : null);
	if (lineup) for (const s of SLOT_IDS) slotOf.set(lineup.slots[s], s);
	const benchIds = new Set(lineup?.bench ?? []);
	return team.roster.map((pid) => {
		const p = state.players[pid]!;
		const career = state.careers[pid]!;
		const attrs = t?.attrs[pid] ?? attrsOfPlayer(p);
		const fits = roleFits(attrs);
		const rounded = {} as Record<Role, number>;
		for (const [k, v] of Object.entries(fits)) rounded[k as Role] = Math.round(v);
		const view: RosterMemberView = {
			playerId: pid,
			name: p.name,
			age: p.age,
			role: bestRole(attrs),
			slot: slotOf.get(pid) ?? (benchIds.has(pid) ? "bench" : "reserve"),
			value: Math.round(playerValue(p) * 10) / 10,
			fits: rounded,
			available: isAvailable(career),
			attrs,
			career,
		};
		if (career.contract) view.contract = { amount: career.contract.amount, endSeason: career.contract.endSeason, yearsLeft: yearsLeft(career.contract, state.season) };
		const reason = unavailableReason(career);
		if (reason) view.reason = reason;
		return view;
	});
};

export interface FreeAgentView {
	playerId: string;
	name: string;
	age: number;
	role: Role;
	value: number;
	ask: number;
}

export const freeAgentPool = (state: LeagueState, n = Infinity): FreeAgentView[] =>
	freeAgentIds(state)
		.map((pid) => {
			const p = state.players[pid]!;
			const attrs = attrsOfPlayer(p);
			const value = playerValue(p);
			return { playerId: pid, name: p.name, age: p.age, role: bestRole(attrs), value: Math.round(value * 10) / 10, ask: state.faProgress?.asks[pid] ?? contractAsk(value, state.config.contractMin, state.config.contractMax) };
		})
		.sort((a, b) => b.value - a.value || (a.playerId < b.playerId ? -1 : 1))
		.slice(0, n);

export const payrollView = (state: LeagueState, teamId: string, season?: number): { payroll: number; cap: number; space: number; floor: number } => ({
	payroll: payroll(state, teamId, season),
	cap: state.config.salaryCap,
	space: Math.round(capSpace(state, teamId, season) * 100) / 100,
	floor: state.config.capFloor,
});

export const boxScore = (state: LeagueState, fixtureId: string): MatchBox | undefined => state.active?.boxScores[fixtureId] ?? state.history.boxScores[fixtureId];

export const seasonTotals = (state: LeagueState, playerId: string): PlayerTotals | undefined => state.active?.playerTotals[playerId];

export interface DraftBoardEntry {
	playerId: string;
	name: string;
	age: number;
	role: Role;
	value: number;
	archetype: string;
}

export const draftBoard = (state: LeagueState): DraftBoardEntry[] => {
	const d = state.pendingDraft;
	if (!d) return [];
	const taken = new Set(state.draftProgress?.taken ?? []);
	return d.prospects
		.filter((id) => !taken.has(id))
		.map((id) => {
			const p = state.players[id]!;
			const attrs = attrsOfPlayer(p);
			return { playerId: id, name: p.name, age: p.age, role: bestRole(attrs), value: Math.round(playerValue(p) * 10) / 10, archetype: p.archetype };
		})
		.sort((a, b) => b.value - a.value || (a.playerId < b.playerId ? -1 : 1));
};

export const transactionsFor = (state: LeagueState, teamId: string, season?: number) =>
	state.transactions.filter((t) => {
		if (season !== undefined && t.season !== season) return false;
		if (t.kind === "trade") return t.from === teamId || t.to === teamId;
		return "teamId" in t && t.teamId === teamId;
	});
