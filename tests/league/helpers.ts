import { quickEngine } from "../../src/engine/quick";
import { createLeague, type CreateLeagueOptions } from "../../src/league/engine";
import type { LeagueState } from "../../src/league/types";

export const engine = quickEngine;

export const smallLeague = (seed: string, extra: Partial<CreateLeagueOptions["config"]> = {}): LeagueState =>
	createLeague({ seed, config: { teams: 8, playoffTeams: 4, ...extra } });
