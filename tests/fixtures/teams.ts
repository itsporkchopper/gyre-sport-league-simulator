import { buildRequest, type TeamInputOptions } from "../../src/demo/request";
import type { GyreRuleset } from "../../src/engine/ruleset";
import type { MatchRequest } from "../../src/engine/types";
import { Rng } from "../../src/rng/Rng";
import { generateLeague, generateTeam } from "../../src/team/generate";
import type { Team } from "../../src/team/types";

export const fixtureHome = (): Team => generateTeam(new Rng("fixture:home"), { id: "home", name: "Home Club", abbrev: "HOM" });
export const fixtureAway = (): Team => generateTeam(new Rng("fixture:away"), { id: "away", name: "Away Club", abbrev: "AWY" });

export const fixtureRequest = (
	matchId = "fixture",
	opts: { ruleset?: GyreRuleset; home?: TeamInputOptions; away?: TeamInputOptions; events?: boolean } = {},
): MatchRequest => buildRequest(matchId, fixtureHome(), fixtureAway(), opts);

export const fixtureLeague = (seed = "fixture:league", teams = 8): Team[] => generateLeague(new Rng(seed), { teams, spreadSd: 0.1 });

/** Twelve fixed pairings from the fixture league at a fixed seed: the golden set. */
export const goldenRequests = (): MatchRequest[] => {
	const league = fixtureLeague("gyre-golden", 8);
	const out: MatchRequest[] = [];
	for (let i = 0; i < 12; i++) out.push(buildRequest(`golden:${i}`, league[i % 8]!, league[(i * 3 + 1) % 8]!));
	return out;
};
