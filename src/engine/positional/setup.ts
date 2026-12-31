/**
 * Build the live state from a MatchRequest.
 *
 * Attributes are derived from the composites in the request and frozen;
 * coaching profiles are built from personnel and then overridden; the
 * presence-gated layers (intel, night form) are attached only when the
 * request asks for them, drawing on their own forks.
 */

import { deriveAttributes, type GyreAttributes } from "../../attributes/derive";
import type { Rng } from "../../rng/Rng";
import { labels } from "../../rng/labels";
import { imprintCoach } from "../../tactics/coach";
import { applyTacticsOverride, buildCoachProfile } from "../../tactics/coachProfile";
import { formMatchPlan } from "../../tactics/adjust";
import { applyGamePlan, applyPlanOverride, buildGamePlan, type GamePlan } from "../../tactics/gamePlan";
import { createMatchIntel } from "../../tactics/intel";
import { rollNightForm } from "../../tactics/nightForm";
import { buildPlayCall } from "../../tactics/playbook";
import { SLOT_IDS, type SlotId } from "../../team/types";
import type { Side } from "../events";
import type { ResolvedRuleset } from "../ruleset";
import type { MatchRequest, TeamInput } from "../types";
import { emptyTurnLine, type MatchState, type PlayerLive, type TeamLive } from "./state";
import { toVec } from "../../geometry/angles";
import { refreshMarks } from "./marks";

const buildTeam = (state: Pick<MatchState, "players">, input: TeamInput, side: Side, rng: Rng): TeamLive => {
	const attrs: Record<string, GyreAttributes> = {};
	for (const p of input.roster) {
		const a = deriveAttributes(p.composites);
		attrs[p.playerId] = a;
		const live: PlayerLive = {
			id: p.playerId,
			name: p.name,
			side,
			slot: null,
			onPitch: false,
			pos: { x: 0, y: 17 },
			vel: { x: 0, y: 0 },
			target: null,
			mode: "off",
			// The optional keys are present from birth and cleared by assignment, never
			// deleted: a delete drops the object into V8's dictionary mode and every
			// property read on that athlete for the rest of the match pays for it.
			transition: undefined,
			air: undefined,
			rootedUntilT: undefined,
			attrs: a,
			fatigue: 0,
			orbitLoadRevs: 0,
			orbitLoadTotalRevs: 0,
			isWarden: false,
			excludedUntilT: null,
			foulsMinor: 0,
			foulsMajor: 0,
			dissent: 0,
			dismissed: false,
			line: emptyTurnLine(),
			reactUntilT: 0,
			lastHeading: 0,
			lastBearing: 0,
			secsPlayedMatch: 0,
			reacquireUntilT: 0,
			cut: null,
			duty: null,
			stripT: -Infinity,
		};
		state.players.set(p.playerId, live);
	}
	const slots = {} as Record<SlotId, string | null>;
	for (const s of SLOT_IDS) {
		const id = input.lineup.slots[s];
		if (!state.players.has(id)) throw new Error(`lineup slot ${s} names unknown player ${id}`);
		slots[s] = id;
		const p = state.players.get(id)!;
		p.slot = s;
		p.onPitch = true;
		p.mode = "formation";
		if (s === "W") p.isWarden = true;
	}
	const onPitch = SLOT_IDS.map((s) => slots[s]!);
	for (const p of input.roster) {
		const live = state.players.get(p.playerId)!;
		if (!live.onPitch) live.pos = toVec({ r: 19, bearing: side === "home" ? 0 : 180 });
	}
	if (new Set(onPitch).size !== 7) throw new Error("lineup must name seven distinct starters");
	const bench = input.lineup.bench.filter((id) => !onPitch.includes(id));
	for (const id of bench) if (!state.players.has(id)) throw new Error(`bench names unknown player ${id}`);
	let profile = buildCoachProfile({ slots: input.lineup.slots, bench, attrs });
	// The coach imprints on the personnel first; the human override then wins.
	if (input.coach) profile = imprintCoach(profile, input.coach.identity);
	if (input.tactics) profile = applyTacticsOverride(profile, input.tactics);
	const stillShotOrder =
		profile.stillShotOrder ??
		[...input.roster]
			.sort((a, b) => attrs[b.playerId]!.stillShot - attrs[a.playerId]!.stillShot || (a.playerId < b.playerId ? -1 : 1))
			.slice(0, 3)
			.map((p) => p.playerId);
	const roster = input.roster.map((p) => p.playerId);
	const team: TeamLive = {
		side,
		teamId: input.teamId,
		name: input.name,
		profile,
		roster,
		onPitch,
		bench,
		slots,
		bandHolder: slots.W,
		attackCall: buildPlayCall("meet", profile, 7),
		defenceCall: buildPlayCall("axisDefence", profile, 7),
		rushing: false,
		holdHeading: 0,
		possessionIndex: 0,
		defenceCallIndex: 0,
		currentPlay: "meet",
		pointsThisPossession: 0,
		sub: null,
		band: null,
		nextSubCheckT: 30,
		subsMade: 0,
		bandsMade: 0,
		occupancySuspendedUntilT: 0,
		freePassPending: false,
		gateBearing: side === "home" ? 0 : 180,
		stillShotOrder,
		closingSeven: profile.closingSeven ?? null,
		closingLeading: profile.closingLeading ?? null,
		closingTrailing: profile.closingTrailing ?? null,
		unansweredAgainst: 0,
		sharpenedUntilPossession: 0,
		lastEntryT: {},
		lastBandT: -1e9,
		marks: {},
		helpSinceT: -1,
		runs: [],
		runNextT: 0,
		closerId: null,
		exploitSlot: null,
		phase: "setup",
		planMarks: {},
		reorganisingUntilPossession: 0,
		turnPossessions: 0,
		turnPossessionSec: 0,
		attrs,
	};
	if (input.tacticsConfig?.intel) team.intel = createMatchIntel(input.coach?.memory);
	if (input.tacticsConfig?.nightForm) {
		const total = 45 * 60;
		team.nightForm = rollNightForm(
			rng.fork(labels.form("m", input.teamId)),
			roster.map((id) => ({ id, attrs: attrs[id]!, minutesTarget: onPitch.includes(id) ? total * 0.7 : total * 0.2 })),
		);
	}
	return team;
};

export const createMatchState = (request: MatchRequest, rs: ResolvedRuleset, rng: Rng): MatchState => {
	const players = new Map<string, PlayerLive>();
	const holder = { players };
	const home = buildTeam(holder, request.home, "home", rng.fork(`setup:${request.matchId}:home`));
	const away = buildTeam(holder, request.away, "away", rng.fork(`setup:${request.matchId}:away`));
	// Adaptive coaching (presence-gated): a noisy pre-match read of the opponent on its own fork, then the game plan.
	for (const [team, input, opp] of [
		[home, request.home, away],
		[away, request.away, home],
	] as const) {
		const override = team.profile.planOverride;
		let game: GamePlan | null = null;
		if (input.tacticsConfig?.adaptive) {
			const { plan, profile } = formMatchPlan(team.profile, opp.slots as Record<SlotId, string>, opp.attrs, rng.fork(labels.plan(team.teamId)), input.coach?.scouting);
			team.plan = plan;
			team.profile = profile;
			game = buildGamePlan({
				profile,
				scout: plan.scout,
				own: { slots: team.slots as Record<SlotId, string>, attrs: team.attrs },
				opp: { slots: opp.slots as Record<SlotId, string>, attrs: opp.attrs },
				...(input.coach?.scouting ? { report: input.coach.scouting } : {}),
			});
		} else if (override) {
			// No adaptive coach: the human's pins ride a bare plan that mirrors the profile, so an empty override is inert.
			const p = team.profile;
			game = { formation: p.formation, pace: p.tempo, shotMix: p.twoPointBias, exploit: null, protect: null, marks: {}, press: "situational", contingencies: [], notes: [] };
		}
		if (!game) continue;
		if (override) game = applyPlanOverride(game, override);
		team.profile = applyGamePlan(team.profile, game);
		if (team.plan) team.plan.game = game;
		team.exploitSlot = game.exploit?.slot ?? null;
		team.planMarks = { ...game.marks };
		team.attackCall = buildPlayCall("meet", team.profile, 7);
		team.defenceCall = buildPlayCall("axisDefence", team.profile, 7);
	}
	const state: MatchState = {
		rs,
		t: 0,
		elapsedSec: 0,
		phase: "play",
		turn: 1,
		clock: rs.turnSeconds,
		turnLength: rs.turnSeconds,
		turnStartT: 0,
		dir: 1,
		heading: 0,
		omega: rs.rotationDegPerSec,
		keepStopped: false,
		ball: { kind: "dead", reason: "apparatus" },
		players,
		teams: { home, away },
		possession: { side: null, startT: 0, startHeading: 0, index: 0, shots: 0, passes: 0, openSec: 0, windowsSeen: 0 },
		stoppage: null,
		advantage: null,
		score: [0, 0],
		ticksThisTurn: 0,
		ticks: 0,
		stoppedSec: 0,
		lastPasser: null,
		sudden: false,
		matchSeconds: 0,
	};
	refreshMarks(state, "home");
	refreshMarks(state, "away");
	return state;
};
