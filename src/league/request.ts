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
import type { GyreRuleset } from "../engine/ruleset";
import type { CoachInput, MatchRequest, PlayerInput, TeamInput } from "../engine/types";
import { buildDepthChart, lineupIds } from "../team/roles";
import type { TacticsOverride } from "../tactics/types";
import { matchdaySquad, type MatchdaySquad } from "./availability";
import { coachOf } from "./coaches";
import { familiarity } from "./learning";
import { intelPriorOf, tacticalMemoryOf } from "./memory";
import { isHuman } from "./roster";
import { scoutMatchesFor, scoutingReportOf } from "./scouting";
import type { Fixture } from "./schedule";
import type { LeagueState, MatchStage, PreparedMatch } from "./types";

/** The club's override plus the depth chart's clutch lineups when the human has not pinned a closing seven. */
const tacticsFor = (team: LeagueState["teams"][string], squad: MatchdaySquad): TacticsOverride | undefined => {
	const base = team.tactics ?? {};
	if (base.closingSeven || base.closingLeading || base.closingTrailing) return team.tactics;
	const ids = new Set([...Object.values(squad.lineup.slots), ...squad.lineup.bench]);
	const chart = buildDepthChart(squad.players.filter((p) => ids.has(p.id)).map((p) => ({ id: p.id, attrs: squad.attrs[p.id]! })));
	return { ...base, closingLeading: lineupIds(chart.closingSeven.leading), closingTrailing: lineupIds(chart.closingSeven.trailing) };
};

const sideInput = (state: LeagueState, teamId: string, opponentId: string, squad: MatchdaySquad): TeamInput => {
	const team = state.teams[teamId]!;
	const roster: PlayerInput[] = squad.players.map((p) => ({
		playerId: p.id,
		name: p.name,
		composites: resolveComposites(p.raw, p.anthro, squad.modifiers[p.id]),
	}));
	const coach = coachOf(state, teamId);
	let coachInput: CoachInput | undefined;
	if (coach) {
		const { teamId: _t, hired: _h, record: _r, ...identity } = coach;
		// A system takes seasons to install: the imprint grows with tenure.
		coachInput = { identity: { ...identity, imprint: identity.imprint * familiarity(state.season - coach.hired) } };
		// The staff's quality sets how many matches of tape they read.
		const scouting = scoutingReportOf(state, opponentId, scoutMatchesFor(coach.scouting));
		if (scouting) coachInput.scouting = scouting;
		const memory = intelPriorOf(tacticalMemoryOf(state, teamId, opponentId), coach.adaptability);
		if (memory) coachInput.memory = memory;
	}
	const tactics = tacticsFor(team, squad);
	return {
		teamId,
		name: team.name,
		abbrev: team.abbrev,
		roster,
		lineup: { slots: { ...squad.lineup.slots }, bench: [...squad.lineup.bench] },
		...(tactics ? { tactics } : {}),
		...(state.config.matchIntelligence ? { tacticsConfig: { intel: true, adaptive: true, nightForm: true } } : {}),
		...(coachInput ? { coach: coachInput } : {}),
	};
};

/**
 * The league's physics as a ruleset, or nothing at all.
 *
 * Nothing is the point: a league that sets neither knob sends no `ruleset` to the
 * engine, which is the same request it sent before either setting existed, which
 * is what keeps every save already on disk reproducing bit for bit.
 */
export const rulesetFor = (state: LeagueState): GyreRuleset | undefined => {
	const { gravityMps2, spoutElevationDeg, spoutSpeedMps, rotationRpm } = state.config;
	if (gravityMps2 === undefined && spoutElevationDeg === undefined && spoutSpeedMps === undefined && rotationRpm === undefined) return undefined;
	return {
		...(gravityMps2 === undefined ? {} : { gravityMps2 }),
		...(spoutElevationDeg === undefined ? {} : { spoutElevationDeg }),
		...(spoutSpeedMps === undefined ? {} : { spoutSpeedMps }),
		...(rotationRpm === undefined ? {} : { rotationRpm }),
	};
};

export const keepsEvents = (state: LeagueState, fixture: Fixture): boolean =>
	state.config.eventWindow > 0 && (isHuman(state, fixture.home) || isHuman(state, fixture.away));

/** Everything but the stream: `matchday.ts` attaches the fork state. */
export const prepareFixture = (state: LeagueState, fixture: Fixture, stage: MatchStage): Omit<PreparedMatch, "rngState"> => {
	const home = matchdaySquad(state, fixture.home);
	const away = matchdaySquad(state, fixture.away);
	const ruleset = rulesetFor(state);
	const request: MatchRequest = {
		matchId: fixture.id,
		home: sideInput(state, fixture.home, fixture.away, home),
		away: sideInput(state, fixture.away, fixture.home, away),
		...(ruleset ? { ruleset } : {}),
		...(keepsEvents(state, fixture) ? {} : { options: { events: false } }),
	};
	return { fixtureId: fixture.id, stage, matchday: fixture.matchday, request, lineups: { home: home.lineup, away: away.lineup } };
};
