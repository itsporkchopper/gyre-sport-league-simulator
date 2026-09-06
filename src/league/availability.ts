/**
 * Who travels, who starts, and who plays hurt.
 *
 * The seam takes any 7..12 roster and the depth chart benches everybody who
 * does not start, so nothing decided which twelve of a fourteen-man squad
 * played, nor what happened when a club had six fit players. Availability is
 * a pure read of the career ledger (injury, suspension); the squad is the
 * depth chart over available players cut to the matchday size, honouring a
 * human lineup when every named player is fit; and carry-over state reaches
 * the engine only through `MatchModifiers` on the composites, which is the
 * one channel the frozen seam offers. A healthy player's modifiers are
 * `undefined`, so his composites are byte-identical to the plain resolve.
 */

import type { GyreAttributes } from "../attributes/derive";
import type { MatchModifiers } from "../attributes/composites";
import type { LineupInput } from "../engine/types";
import type { Player } from "../player/types";
import { attrsOfPlayer } from "../team/generate";
import { buildDepthChart, roleFits } from "../team/roles";
import { SLOT_IDS, type SlotId } from "../team/types";
import { BENCH_MAX, EMERGENCY_PLAY_HURT_KNOCK, KNOCK_KEYS, MATCHDAY_SQUAD, ON_PITCH } from "./constants";
import { rosterPlayers } from "./roster";
import type { LeagueState, PlayerCareer } from "./types";

export const isAvailable = (career: PlayerCareer | undefined): boolean => {
	if (!career || career.status !== "active") return false;
	if (career.suspension) return false;
	if (career.injury && career.injury.matchesOut > 0) return false;
	return true;
};

export const unavailableReason = (career: PlayerCareer | undefined): string | undefined => {
	if (!career) return "unknown";
	if (career.status === "retired") return "retired";
	if (career.suspension) return `suspended (${career.suspension.matchesOut} to serve)`;
	if (career.injury && career.injury.matchesOut > 0) return `injured (${career.injury.kind}, ${career.injury.matchesOut} out)`;
	return undefined;
};

export const availablePlayers = (state: LeagueState, teamId: string): Player[] => rosterPlayers(state, teamId).filter((p) => isAvailable(state.careers[p.id]));

export const matchModifiersOf = (career: PlayerCareer | undefined, emergency = false): MatchModifiers | undefined => {
	const knocks: Partial<Record<string, number>> = {};
	let any = false;
	if (career?.injury?.knocks) {
		for (const [k, v] of Object.entries(career.injury.knocks)) {
			if (v !== undefined && v < 1) {
				knocks[k] = v;
				any = true;
			}
		}
	}
	if (emergency) {
		for (const k of KNOCK_KEYS) {
			knocks[k] = (knocks[k] ?? 1) * EMERGENCY_PLAY_HURT_KNOCK;
			any = true;
		}
	}
	return any ? { knocks: knocks as MatchModifiers["knocks"] } : undefined;
};

export interface MatchdaySquad {
	players: Player[];
	lineup: LineupInput;
	modifiers: Record<string, MatchModifiers | undefined>;
	/** Injured players fielded because fewer than seven were fit. */
	emergency: string[];
	attrs: Record<string, GyreAttributes>;
}

const byBestFit = (attrs: Record<string, GyreAttributes>) => (a: Player, b: Player): number => {
	const fa = Math.max(...Object.values(roleFits(attrs[a.id]!)));
	const fb = Math.max(...Object.values(roleFits(attrs[b.id]!)));
	return fb - fa || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
};

/** Squad of at most twelve: seven starters and up to five on the bench. */
export const matchdaySquad = (state: LeagueState, teamId: string): MatchdaySquad => {
	const team = state.teams[teamId];
	if (!team) throw new Error(`matchdaySquad: unknown team ${teamId}`);
	const roster = rosterPlayers(state, teamId);
	const fit = roster.filter((p) => isAvailable(state.careers[p.id]));
	const emergency: string[] = [];
	if (fit.length < ON_PITCH) {
		// A knock is a reason not to pick a man; a ban is a reason he may not play.
		// Sorting the suspended last was not enough -- a club under seven fielded
		// them anyway, and because they then had seconds played, ingest routed them
		// to `recoverKnocks` and never ticked the ban, so they served nothing.
		const hurt = roster
			.filter((p) => !fit.includes(p) && state.careers[p.id]?.status === "active" && !state.careers[p.id]?.suspension)
			.sort((a, b) => {
				const ao = state.careers[a.id]?.injury?.matchesOut ?? 0;
				const bo = state.careers[b.id]?.injury?.matchesOut ?? 0;
				return ao - bo || (a.id < b.id ? -1 : 1);
			});
		for (const p of hurt) {
			if (fit.length >= ON_PITCH) break;
			fit.push(p);
			emergency.push(p.id);
		}
	}
	if (fit.length < ON_PITCH) throw new Error(`matchdaySquad: ${teamId} cannot field seven players (${fit.length} available of ${roster.length}; suspended players may not be fielded)`);
	const attrs: Record<string, GyreAttributes> = {};
	for (const p of fit) attrs[p.id] = attrsOfPlayer(p);
	const fitIds = new Set(fit.map((p) => p.id));

	let slots: Record<SlotId, string>;
	const pinned = team.lineup;
	if (pinned && SLOT_IDS.every((s) => fitIds.has(pinned.slots[s]))) {
		slots = { ...pinned.slots };
	} else {
		slots = buildDepthChart(fit.map((p) => ({ id: p.id, attrs: attrs[p.id]! }))).starters.slots;
	}
	const starterIds = new Set(SLOT_IDS.map((s) => slots[s]));
	const bench: string[] = [];
	if (pinned) for (const id of pinned.bench) if (fitIds.has(id) && !starterIds.has(id) && bench.length < BENCH_MAX) bench.push(id);
	const rest = fit.filter((p) => !starterIds.has(p.id) && !bench.includes(p.id)).sort(byBestFit(attrs));
	for (const p of rest) {
		if (bench.length >= BENCH_MAX) break;
		bench.push(p.id);
	}
	const chosen = new Set([...starterIds, ...bench]);
	const players = fit.filter((p) => chosen.has(p.id)).slice(0, MATCHDAY_SQUAD);
	const modifiers: Record<string, MatchModifiers | undefined> = {};
	for (const p of players) modifiers[p.id] = matchModifiersOf(state.careers[p.id], emergency.includes(p.id));
	return { players, lineup: { slots, bench }, modifiers, emergency, attrs };
};
