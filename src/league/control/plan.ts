/**
 * The plan the human reads before a fixture.
 *
 * The engine builds the coach's game plan at the Spin from a noisy read
 * drawn on its own fork; nothing outside the match could see it. This
 * builds the same plan from the noiseless read and the club's tape, so
 * the bench can be read and pinned before the match. RNG-free; a club with
 * no fixture ahead or no seven fit men has no plan to show.
 */

import { truthScout } from "../../tactics/adjust";
import { imprintCoach } from "../../tactics/coach";
import { applyTacticsOverride, buildCoachProfile } from "../../tactics/coachProfile";
import { applyPlanOverride, buildGamePlan } from "../../tactics/gamePlan";
import type { SlotId } from "../../team/types";
import { matchdaySquad } from "../availability";
import { coachOf } from "../coaches";
import { familiarity } from "../learning";
import { upcomingFor } from "../queries";
import { scoutMatchesFor, scoutingReportOf } from "../scouting";
import type { LeagueState } from "../types";
import type { ObsPlan } from "./types";

export const previewGamePlan = (state: LeagueState, teamId: string): ObsPlan | null => {
	const fixture = upcomingFor(state, teamId, 1)[0];
	if (!fixture) return null;
	const team = state.teams[teamId];
	const opponentId = fixture.home === teamId ? fixture.away : fixture.home;
	const opponent = state.teams[opponentId];
	if (!team || !opponent || team.roster.length < 7 || opponent.roster.length < 7) return null;
	const own = matchdaySquad(state, teamId);
	const opp = matchdaySquad(state, opponentId);
	const bench = own.lineup.bench.filter((id) => !Object.values(own.lineup.slots).includes(id));
	let profile = buildCoachProfile({ slots: own.lineup.slots, bench, attrs: own.attrs });
	const coach = coachOf(state, teamId);
	if (coach) {
		const { teamId: _t, hired: _h, record: _r, ...identity } = coach;
		profile = imprintCoach(profile, { ...identity, imprint: identity.imprint * familiarity(state.season - coach.hired) });
	}
	if (team.tactics) profile = applyTacticsOverride(profile, team.tactics);
	const scout = { ...truthScout(opp.lineup.slots as Record<SlotId, string>, opp.attrs), confidence: 1 };
	const report = scoutingReportOf(state, opponentId, scoutMatchesFor(coach?.scouting ?? 0.4));
	let plan = buildGamePlan({
		profile,
		scout,
		own: { slots: own.lineup.slots as Record<SlotId, string>, attrs: own.attrs },
		opp: { slots: opp.lineup.slots as Record<SlotId, string>, attrs: opp.attrs },
		...(report ? { report } : {}),
	});
	if (team.tactics?.plan) plan = applyPlanOverride(plan, team.tactics.plan);
	return { fixtureId: fixture.id, opponent: opponentId, ...plan };
};
