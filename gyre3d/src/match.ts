/** The browser previously had no bounded entry point to the headless simulator. */
import { generateTeam } from "../../src/team/generate";
import { buildRequest } from "../../src/demo/request";
import { Rng } from "../../src/rng/Rng";
import { createLiveMatch } from "../../src/engine/engine";
import type { MatchRequest, MatchResult } from "../../src/engine/types";
import type { MatchSnapshot } from "../../src/engine/live";
import type { MatchEvent } from "../../src/engine/events";

export type { MatchSnapshot, MatchEvent, MatchResult, MatchRequest };
export interface MatchSpec { seed: string; matchSeed: string; request: MatchRequest }
export const makeMatch = (seed: string, turnSeconds: number): MatchSpec => {
	if (!seed.trim() || seed.length > 100) throw new Error("Enter a match seed of 1–100 characters.");
	if (!Number.isFinite(turnSeconds) || turnSeconds <= 0 || turnSeconds > 900) throw new Error("Turn length must be between 1 and 900 seconds.");
	const rng = new Rng(seed);
	const home = generateTeam(rng.fork("gyre3d:home"), { id: "harbour", name: "Harbour Gyre", abbrev: "HAR" });
	const away = generateTeam(rng.fork("gyre3d:away"), { id: "northgate", name: "Northgate Keep", abbrev: "NOR" });
	const request = buildRequest(`gyre3d:${seed}`, home, away, { ruleset: { turnSeconds } });
	request.venue = { name: "The Foundry" };
	for (const team of [request.home, request.away]) team.roster.forEach((p, i) => { p.number = i + 1; });
	return { seed, matchSeed: `${seed}:match`, request };
};
export const openMatch = (spec: MatchSpec) => createLiveMatch(spec.request, new Rng(spec.matchSeed));

export type WorkerCommand = { kind: "start"; seed: string; turnSeconds: number } | { kind: "advance"; until: number };
export type WorkerReply =
	| { kind: "ready"; spec: MatchSpec }
	| { kind: "frames"; frames: MatchSnapshot[]; events: MatchEvent[]; result: MatchResult | null }
	| { kind: "error"; message: string };
