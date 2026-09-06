/**
 * Build a MatchRequest from generated teams. Shared by the demo, the
 * calibration harness and the test fixtures so every consumer feeds the
 * engine the same shape.
 */

import { resolveComposites } from "../attributes/composites";
import type { CoachInput, MatchRequest, TeamInput } from "../engine/types";
import type { GyreRuleset } from "../engine/ruleset";
import type { TacticsConfig, TacticsOverride } from "../tactics/types";
import type { Team } from "../team/types";

export interface TeamInputOptions {
	tactics?: TacticsOverride;
	tacticsConfig?: TacticsConfig;
	coach?: CoachInput;
}

export const teamInput = (team: Team, opts: TeamInputOptions = {}): TeamInput => ({
	teamId: team.id,
	name: team.name,
	abbrev: team.abbrev,
	roster: team.players.map((p) => ({ playerId: p.id, name: p.name, composites: resolveComposites(p.raw, p.anthro) })),
	lineup: { slots: { ...team.depthChart.starters.slots }, bench: [...team.depthChart.bench] },
	...(opts.tactics ? { tactics: opts.tactics } : {}),
	...(opts.tacticsConfig ? { tacticsConfig: opts.tacticsConfig } : {}),
	...(opts.coach ? { coach: opts.coach } : {}),
});

export const buildRequest = (
	matchId: string,
	home: Team,
	away: Team,
	opts: { ruleset?: GyreRuleset; home?: TeamInputOptions; away?: TeamInputOptions; events?: boolean } = {},
): MatchRequest => ({
	matchId,
	home: teamInput(home, opts.home ?? {}),
	away: teamInput(away, opts.away ?? {}),
	...(opts.ruleset ? { ruleset: opts.ruleset } : {}),
	...(opts.events === false ? { options: { events: false } } : {}),
});
