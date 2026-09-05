/**
 * Team and league generation.
 *
 * A roster of twelve follows an archetype quota so every emergent role has a
 * starter and a backup; `quality` sets the talent mean and `generateLeague`
 * spreads it across teams so the calibration harness sees realistic gaps.
 */

import { resolveComposites } from "../attributes/composites";
import { deriveAttributes, type GyreAttributes } from "../attributes/derive";
import { generatePlayer } from "../player/generate";
import type { ArchetypeId } from "../player/archetypes";
import type { Player } from "../player/types";
import type { Rng } from "../rng/Rng";
import { labels } from "../rng/labels";
import { buildDepthChart } from "./roles";
import type { Team } from "./types";

export interface TeamOptions {
	id: string;
	name?: string;
	abbrev?: string;
	quality?: number;
	size?: number;
}

const QUOTA: readonly (ArchetypeId | "pivotAny")[] = [
	"orbiter",
	"orbiter",
	"jabber",
	"stopper",
	"pivotAny",
	"sniper",
	"sniper",
	"clock",
	"tower",
	"tower",
	"blur",
	"blur",
];

export const attrsOfPlayer = (p: Player): GyreAttributes => deriveAttributes(resolveComposites(p.raw, p.anthro));

export const buildTeam = (id: string, name: string, abbrev: string, players: Player[], quality: number): Team => {
	const attrs: Record<string, GyreAttributes> = {};
	for (const p of players) attrs[p.id] = attrsOfPlayer(p);
	const depthChart = buildDepthChart(players.map((p) => ({ id: p.id, attrs: attrs[p.id]! })));
	return { id, name, abbrev, players, attrs, depthChart, quality };
};

export const generateTeam = (rng: Rng, opts: TeamOptions): Team => {
	const size = opts.size ?? 12;
	const quality = opts.quality ?? 1;
	const players: Player[] = [];
	for (let i = 0; i < size; i++) {
		const q = QUOTA[i % QUOTA.length]!;
		const pid = `${opts.id}-${String(i + 1).padStart(2, "0")}`;
		const prng = rng.fork(labels.genPlayer(pid));
		const archetype: ArchetypeId | undefined =
			q === "pivotAny" ? (prng.fork("pivot").chance(0.5) ? "jabber" : "stopper") : i < QUOTA.length ? q : undefined;
		players.push(generatePlayer(prng, { id: pid, quality, ...(archetype ? { archetype } : {}) }));
	}
	return buildTeam(opts.id, opts.name ?? `Team ${opts.id}`, opts.abbrev ?? opts.id.slice(0, 3).toUpperCase(), players, quality);
};

export interface LeagueOptions {
	teams: number;
	spreadSd?: number;
	prefix?: string;
}

export const generateLeague = (rng: Rng, opts: LeagueOptions): Team[] => {
	const out: Team[] = [];
	const spread = opts.spreadSd ?? 0.08;
	for (let i = 0; i < opts.teams; i++) {
		const id = `${opts.prefix ?? "t"}${String(i + 1).padStart(2, "0")}`;
		const trng = rng.fork(labels.genTeam(id));
		const quality = trng.fork("quality").gaussTruncated(1, spread, 0.75, 1.25);
		out.push(generateTeam(trng, { id, quality }));
	}
	return out;
};
