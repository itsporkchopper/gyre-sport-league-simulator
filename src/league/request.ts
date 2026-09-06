/**
 * A fixture as a `MatchRequest`.
 *
 * `src/demo/request.ts` builds a request from a whole generated `Team`; a
 * league fixture needs the matchday squad instead (availability, the human
 * lineup, knocks as composite modifiers), the club's tactics override, and
 * the events flag set only where a play-by-play will ever be read. This is
 * the one place league state becomes engine input.
 */

import { resolveComposites } from "../attributes/composites";
import type { MatchRequest, PlayerInput, TeamInput } from "../engine/types";
import { matchdaySquad, type MatchdaySquad } from "./availability";
import { isHuman } from "./roster";
import type { Fixture } from "./schedule";
import type { LeagueState, MatchStage, PreparedMatch } from "./types";

const sideInput = (state: LeagueState, teamId: string, squad: MatchdaySquad): TeamInput => {
	const team = state.teams[teamId]!;
	const roster: PlayerInput[] = squad.players.map((p) => ({
		playerId: p.id,
		name: p.name,
		composites: resolveComposites(p.raw, p.anthro, squad.modifiers[p.id]),
	}));
	return {
		teamId,
		name: team.name,
		abbrev: team.abbrev,
		roster,
		lineup: { slots: { ...squad.lineup.slots }, bench: [...squad.lineup.bench] },
		...(team.tactics ? { tactics: team.tactics } : {}),
	};
};

export const keepsEvents = (state: LeagueState, fixture: Fixture): boolean =>
	state.config.eventWindow > 0 && (isHuman(state, fixture.home) || isHuman(state, fixture.away));

/** Everything but the stream: `matchday.ts` attaches the fork state. */
export const prepareFixture = (state: LeagueState, fixture: Fixture, stage: MatchStage): Omit<PreparedMatch, "rngState"> => {
	const home = matchdaySquad(state, fixture.home);
	const away = matchdaySquad(state, fixture.away);
	const request: MatchRequest = {
		matchId: fixture.id,
		home: sideInput(state, fixture.home, home),
		away: sideInput(state, fixture.away, away),
		...(keepsEvents(state, fixture) ? {} : { options: { events: false } }),
	};
	return { fixtureId: fixture.id, stage, matchday: fixture.matchday, request, lineups: { home: home.lineup, away: away.lineup } };
};
