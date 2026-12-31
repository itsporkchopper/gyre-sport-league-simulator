/**
 * The carrier's decision: softmax over subjective expected value.
 *
 * Every candidate action is priced with the same analytic models the
 * resolvers use (a shot at its true make probability, a pass at its
 * completion and interception odds) and against one value of keeping the
 * ball (`ballValue`), then perturbed by a noise that shrinks with the
 * carrier's window reading and sampled at a temperature that rises with
 * fatigue, a closing possession clock and a deficit. Until December 2026
 * keeping the ball was priced near three times what it returned and the
 * temperature was as wide as the whole scale, so a carrier took his own best
 * option 28% of the time and shot from a good look 9% of the time. The engine resolves with the true probabilities; only the CHOICE
 * is subjective, which is where a bad decision-maker keeps taking the shot
 * he believes in.
 */

import { centerOf } from "../../attributes/centers";
import { z50 } from "../../attributes/scale";
import { bearingFromOffset, offsetFromHeading, hypot } from "../../geometry/angles";
import { wallReflection } from "../../geometry/coping";
import { BALL_COR } from "../../geometry/constants";
import { timeUntilOpen } from "../../geometry/window";
import type { Rng } from "../../rng/Rng";
import { fatigueEffects } from "../../tactics/fatigue";
import type { ActionKind } from "../../tactics/playbook";
import { passProbabilities } from "./actions/pass";
import { clockPosture } from "./clock";
import { markerOf } from "./marks";
import { foresee } from "./movement";
import {
	CALLED_WALL_LEAN,
	CARRY_MPS,
	CLOCK_HOLD_EV,
	CLOCK_HURRY_EV,
	EXPLOIT_RECEIVER_BIAS,
	FOUL_BAIT_EV,
	FOUL_BAIT_RECEIVER,
	FORCED_RELEASE_SEC,
	HOLD_EV_PENALTY,
	FREEZE_P,
	HOLD_STEP,
	LOOK_KEEP,
	LOOK_STEP_SEC,
	KEEP_BASE,
	LEAN_SCALE,
	OPP_ANSWER_SEC,
	PASS_COST_FADE_SEC,
	PASS_LOOK_SPAN,
	KEEP_CEILING,
	PASS_EV_COST,
	RETURN_PASS_EV,
	PASS_MAX_M,
	PASS_SPEED,
	P_EST_NOISE,
	PPR_ANCHOR,
	RELEASE_KEEP_P,
	READ_EDGE_EV,
	RISK_UNIT,
	SHOT_CONE_MARGIN_DEG,
	SHOT_MIN_P,
	STEP_LENGTH,
	STRIP_RANGE,
	TARGET_TEMP,
	TEMP_BASE,
	TEMP_CLOCK,
	TEMP_COMPOSURE,
	TEMP_DEFICIT,
	TEMP_FATIGUE,
	TEMP_MAX,
	TEMP_MIN,
	TEMPO_EARLY_EV,
	TEMPO_HOLD_EV,
	VISION_EV,
	VISION_RISK,
	WALL_PASS_EV_PENALTY,
	WALL_TANGENT,
} from "./constants";
import { dist, onPitchPlayers, otherSide, polarOf, radiusOf, secondsLeftMatch, vecOf, type MatchState, type PlayerLive, type Vec2 } from "./state";
import { ballValue, laneClearsKeep, pScoreFrom, pointsAt, receiverValue, shotValue } from "./values";

export { laneClearsKeep };

export type Decision =
	| { kind: "shot"; action: ActionKind }
	| { kind: "pass"; to: PlayerLive; wall: { point: Vec2; bearing: number; legs: [number, number] } | null; action: ActionKind }
	| { kind: "carry"; target: Vec2; action: "carry" }
	| { kind: "hold"; untilT: number; action: "hold" }
	| { kind: "releaseRecover"; action: "releaseRecover" };

interface Candidate {
	decision: Decision;
	ev: number;
	risk: number;
}

const goalSide = (pos: Vec2, standoff: number): Vec2 => {
	const r = radiusOf(pos);
	if (r < 1e-6) return pos;
	const nr = Math.max(1.6, r - standoff);
	return { x: (pos.x / r) * nr, y: (pos.y / r) * nr };
};

/** The side's posture toward the Turn clock, from the carrier's point of view: negative burns, positive hurries. */
export const postureOf = (state: MatchState, c: PlayerLive): number => {
	const team = state.teams[c.side];
	const margin = c.side === "home" ? state.score[0] - state.score[1] : state.score[1] - state.score[0];
	const left = secondsLeftMatch(state);
	const shelf = team.attackCall.targets.S1;
	const shelfBearing = bearingFromOffset(team.rushing ? state.heading : team.holdHeading, state.dir, shelf.offsetDeg);
	return clockPosture({
		secondsLeftTurn: state.clock,
		secondsLeftMatch: left,
		margin,
		lastPossessionOfMatch: state.turn === state.rs.turns && left < OPP_ANSWER_SEC,
		timeUntilShelfOpen: timeUntilOpen(shelfBearing, state.heading, state.dir, state.rs.practicalHalfAngleDeg, state.rs.rotationDegPerSec),
		tempo: team.profile.tempo,
	});
};

export const decide = (state: MatchState, c: PlayerLive, rng: Rng): Decision => {
	const team = state.teams[c.side];
	const call = team.attackCall;
	const fx = fatigueEffects(c.fatigue);
	const heldSec = state.ball.kind === "held" ? state.t - state.ball.heldSinceT : 0;
	const stepsUsed = state.ball.kind === "held" ? state.ball.steps : 0;
	const secondsLeft = state.rs.possessionSeconds - heldSec;
	const stepsLeft = Math.max(0, state.rs.possessionSteps - stepsUsed);
	const releaseUsed = state.ball.kind === "held" ? state.ball.releaseUsed : true;
	const mustRelease = secondsLeft <= FORCED_RELEASE_SEC + HOLD_STEP;
	const cp = polarOf(c.pos);
	const offset = offsetFromHeading(cp.bearing, state.heading, state.dir);
	const opp = onPitchPlayers(state, otherSide(c.side));
	const mates = onPitchPlayers(state, c.side).filter((m) => m.id !== c.id);
	const nearestDef = opp.reduce<number>((best, d) => Math.min(best, dist(d.pos, c.pos)), Number.POSITIVE_INFINITY);
	const bias = (k: ActionKind): number => LEAN_SCALE * (call.evBias[k] ?? 0);
	// Tempo: a slow coach values the wait, a fast one the early release. Mean-zero at 0.5.
	const tempoLean = team.profile.tempo - 0.5;
	const oppSide = otherSide(c.side);
	// The coach's exploit target and a marker in foul trouble both make the man they mark a better receiver.
	const receiverBias = (m: PlayerLive): number => {
		let b = m.slot ? (call.receiverBias[m.slot] ?? 0) : 0;
		const marker = markerOf(state, oppSide, m.id);
		if (marker) {
			if (marker.foulsMajor >= 1) b += FOUL_BAIT_RECEIVER;
			if (team.exploitSlot !== null && marker.slot === team.exploitSlot) b += EXPLOIT_RECEIVER_BIAS;
		}
		return LEAN_SCALE * b;
	};
	// The coping is a poor bet on its own numbers; a called Wall and go (10.3) is the coach asking for it anyway.
	const wallLean = (m: PlayerLive): number =>
		call.playId === "wallAndGo" ? CALLED_WALL_LEAN * ((call.evBias.wallPass ?? 0) + (m.slot ? (call.receiverBias[m.slot] ?? 0) : 0)) : bias("wallPass") + receiverBias(m);
	const posture = postureOf(state, c);
	const burn = Math.max(0, -posture);
	const hurry = Math.max(0, posture);
	const cands: Candidate[] = [];
	// The chance he freezes with the four seconds gone (3.3). He knows it: waiting into the deadline is charged for it.
	const freezeP = Math.max(0, FREEZE_P * fx.mistakeGain * (1 - 1.5 * z50(c.attrs.decision, centerOf("decision")) - 0.5 * z50(c.attrs.composure, centerOf("composure"))));
	const deadlineCost = (spentSec: number): number => (secondsLeft - spentSec <= FORCED_RELEASE_SEC + HOLD_STEP ? Math.min(1, freezeP) * (KEEP_BASE + PPR_ANCHOR) : 0);
	const visionEv = LEAN_SCALE * VISION_EV * z50(c.attrs.vision, centerOf("vision"));
	const visionRisk = Math.max(0.3, 1 - VISION_RISK * z50(c.attrs.vision, centerOf("vision")));

	// Shot.
	if (!team.freePassPending && Math.abs(offset) <= state.rs.limitHalfAngleDeg - SHOT_CONE_MARGIN_DEG + (mustRelease ? 6 : 0)) {
		const p = pScoreFrom(state, c, c.pos);
		const pts = pointsAt(state, cp.r);
		const kind: ActionKind = offset < -10 ? "shotTrail" : pts > state.rs.insidePoints ? "shot2" : "shot1";
		const ev = shotValue(state, c.pos, p) + bias(kind) + (kind === "shotTrail" ? bias("shot2") * 0.5 : 0);
		// Readers shoot early into the cone; poor readers are as happy on the trailing edge (8.3).
		const readEv = LEAN_SCALE * READ_EDGE_EV * z50(c.attrs.windowTiming, centerOf("windowTiming")) * Math.max(-1, Math.min(1, offset / state.rs.practicalHalfAngleDeg));
		const earlyEv = tempoLean > 0 ? LEAN_SCALE * TEMPO_EARLY_EV * 2 * tempoLean : 0;
		const clockEv = LEAN_SCALE * (CLOCK_HURRY_EV * hurry - 0.5 * CLOCK_HOLD_EV * burn);
		if (p >= SHOT_MIN_P || mustRelease) cands.push({ decision: { kind: "shot", action: kind }, ev: ev + readEv + earlyEv + clockEv, risk: 0.2 });
	}

	// Passes.
	// A pass costs the seconds he had left to find something better, so it is dear on the catch and free at the deadline.
	const passCost = PASS_EV_COST * Math.max(0, Math.min(1, (secondsLeft - FORCED_RELEASE_SEC - HOLD_STEP) / PASS_COST_FADE_SEC));
	const beatCost = (value: number): number => passCost * (1 - Math.max(0, Math.min(1, (value - KEEP_CEILING) / PASS_LOOK_SPAN)));
	// Straight back to the man it came from is no progress unless he now has a look worth it.
	const cameFrom = state.lastPasser && state.lastPasser.id !== c.id ? state.lastPasser.id : null;
	for (const m of mates) {
		const flightGuess = dist(c.pos, m.pos) / 12;
		const to = foresee(state, m, flightGuess);
		if (dist(c.pos, to) > PASS_MAX_M || !laneClearsKeep(c.pos, to)) continue;
		const probs = passProbabilities(c, m, c.pos, to, opp, { wall: false, outputMult: fx.outputMult, mistakeGain: fx.mistakeGain, gravityMps2: state.rs.gravityMps2 });
		const pInt = 1 - probs.interceptors.reduce((acc, i) => acc * (1 - i.p), 1);
		const pC = probs.pComplete * (1 - pInt);
		const value = receiverValue(state, c, m, to);
		const kind: ActionKind = m.isWarden ? "dumpToWarden" : "pass";
		const risk = (pInt + 0.3 * (1 - probs.pComplete)) * visionRisk;
		// Burning the clock favours the safe pass; hurrying favours the man on the leading edge.
		const leading = offsetFromHeading(polarOf(to).bearing, state.heading, state.dir) > 0;
		const clockEv = LEAN_SCALE * ((risk < 0.2 ? CLOCK_HOLD_EV * burn : 0) + (leading ? CLOCK_HURRY_EV * hurry : 0));
		const ev = pC * value - pInt * PPR_ANCHOR - (1 - probs.pComplete) * 0.4 * PPR_ANCHOR + bias(kind) + receiverBias(m) - beatCost(value) - (m.id === cameFrom ? RETURN_PASS_EV : 0) + visionEv + clockEv;
		cands.push({ decision: { kind: "pass", to: m, wall: null, action: kind }, ev, risk });
		// Wall pass for a receiver on the move (10.3 Wall and go).
		const moving = hypot(m.vel.x, m.vel.y) > 2.0;
		if (moving && !team.freePassPending) {
			const refl = wallReflection(cp, polarOf(foresee(state, m, 1.2)), state.rs.pitchRadiusM, WALL_TANGENT / BALL_COR);
			if (refl && refl.leg1M + refl.leg2M <= 24 && laneClearsKeep(c.pos, vecOf(refl.point)) && laneClearsKeep(vecOf(refl.point), foresee(state, m, 1.2))) {
				const wto = foresee(state, m, refl.leg1M / 12 + refl.leg2M / 7);
				const wp = passProbabilities(c, m, c.pos, wto, opp, {
					wall: true,
					legs: [refl.leg1M, refl.leg2M],
					wallPoint: vecOf(refl.point),
					outputMult: fx.outputMult,
					mistakeGain: fx.mistakeGain,
					gravityMps2: state.rs.gravityMps2,
				});
				const wInt = 1 - wp.interceptors.reduce((acc, i) => acc * (1 - i.p), 1);
				const wC = wp.pComplete * (1 - wInt);
				const wallValue = receiverValue(state, c, m, wto);
				const wev =
					wC * wallValue -
					wInt * PPR_ANCHOR -
					(1 - wp.pComplete) * 0.4 * PPR_ANCHOR +
					wallLean(m) -
					beatCost(wallValue) -
					(call.playId === "wallAndGo" ? 0 : WALL_PASS_EV_PENALTY);
				cands.push({
					decision: { kind: "pass", to: m, wall: { point: vecOf(refl.point), bearing: refl.point.bearing, legs: [refl.leg1M, refl.leg2M] }, action: "wallPass" },
					ev: wev,
					risk: wInt + 0.4 * (1 - wp.pComplete),
				});
			}
		}
	}

	if (!mustRelease) {
		// Carries: meet the leading edge at the shelf, step out for two, drive in for one.
		const reach = Math.min(stepsLeft * STEP_LENGTH, 3.6);
		if (reach > 0.5) {
			const targets: Vec2[] = [];
			const shelfR = state.rs.cinderRadiusM + 1.5;
			targets.push(vecOf({ r: shelfR, bearing: bearingFromOffset(state.heading, state.dir, state.rs.practicalHalfAngleDeg * 0.5) }));
			const insideMates = mates.filter((m) => radiusOf(m.pos) <= state.rs.cinderRadiusM).length;
			const mayEnter = cp.r <= state.rs.cinderRadiusM || insideMates < state.rs.cinderOccupancy;
			if (cp.r <= state.rs.cinderRadiusM) targets.push(vecOf({ r: state.rs.cinderRadiusM + 0.4, bearing: cp.bearing }));
			else if (cp.r > state.rs.cinderRadiusM + 2) targets.push(vecOf({ r: mayEnter ? cp.r - 2 : Math.max(state.rs.cinderRadiusM + 0.3, cp.r - 2), bearing: cp.bearing }));
			targets.push(vecOf({ r: cp.r, bearing: bearingFromOffset(cp.bearing, state.dir, 12) }));
			// A defender on one major is a man to drive at (7.8: a second major is a dismissal).
			const troubled = opp.filter((d) => !d.isWarden && d.foulsMajor >= 1 && dist(d.pos, c.pos) <= 4);
			const baits = troubled.map((d) => goalSide(d.pos, 0.8));
			targets.push(...baits);
			for (const tgt of targets) {
				const d = dist(c.pos, tgt);
				const end = d <= reach ? tgt : { x: c.pos.x + ((tgt.x - c.pos.x) / d) * reach, y: c.pos.y + ((tgt.y - c.pos.y) / d) * reach };
				const stripRisk = nearestDef < STRIP_RANGE + 1 ? 0.15 * fx.mistakeGain : 0.05;
				const bait = baits.includes(tgt) ? LEAN_SCALE * FOUL_BAIT_EV : 0;
				// A look he has to walk to keeps less of itself, as one he waits for does, and he has to set himself again.
				const walk = dist(c.pos, end) / CARRY_MPS;
				const ev = ballValue(state, c, end, walk, Math.max(0, secondsLeft - FORCED_RELEASE_SEC - walk), LOOK_KEEP ** (1 + walk / LOOK_STEP_SEC)) * (1 - stripRisk) - deadlineCost(walk) - HOLD_EV_PENALTY * 0.5 + bias("carry") + bait;
				cands.push({ decision: { kind: "carry", target: end, action: "carry" }, ev, risk: stripRisk });
			}
		}
		// Hold: wait for the cone, or for a man on his way to a shot (runs.ts), whose throw is on when ball and man would meet.
		const wait = Math.min(HOLD_STEP, Math.max(0.1, secondsLeft - FORCED_RELEASE_SEC));
		const coming = { ev: 0, wait };
		for (const r of team.runs) {
			if (r.kind !== "break" || r.id === c.id) continue;
			const until = r.arriveT - state.t - dist(c.pos, r.at) / PASS_SPEED;
			if (until <= 0.1 || until > secondsLeft - FORCED_RELEASE_SEC - 0.1) continue;
			const ev = r.worth * LOOK_KEEP ** (until / LOOK_STEP_SEC);
			if (ev > coming.ev) Object.assign(coming, { ev, wait: until });
		}
		const own = ballValue(state, c, c.pos, wait, Math.max(0, secondsLeft - FORCED_RELEASE_SEC - wait), LOOK_KEEP);
		const holdEv = Math.max(own, coming.ev) - deadlineCost(wait) - HOLD_EV_PENALTY * (1 + heldSec) - (nearestDef < STRIP_RANGE ? LEAN_SCALE * 0.1 * fx.mistakeGain : 0) + bias("hold") - LEAN_SCALE * (TEMPO_HOLD_EV * 2 * tempoLean - CLOCK_HOLD_EV * burn);
		cands.push({ decision: { kind: "hold", untilT: state.t + (coming.ev > own ? Math.min(wait, coming.wait) : wait), action: "hold" }, ev: holdEv, risk: 0.05 });
	}
	// Release and recover: beat a shadowing defender (3.4). It loses the ball nearly half the time, so it is the way out
	// of a dying possession and not a way to pass the time: what it buys is another four seconds.
	if (!releaseUsed && nearestDef < 1.2) {
		const fresh = ballValue(state, c, c.pos, 1);
		cands.push({ decision: { kind: "releaseRecover", action: "releaseRecover" }, ev: RELEASE_KEEP_P * fresh - (1 - RELEASE_KEEP_P) * PPR_ANCHOR + bias("releaseRecover"), risk: 0.35 });
	}

	if (cands.length === 0) {
		// Nobody to pass to and no shot: hold out the clock.
		return { kind: "hold", untilT: state.t + Math.max(0.1, secondsLeft), action: "hold" };
	}
	// At the forced-release point a carrier can freeze and take the violation (3.3).
	if (mustRelease && rng.chance(freezeP)) {
		return { kind: "hold", untilT: state.t + Math.max(0.1, secondsLeft + 0.05), action: "hold" };
	}

	// Subjective perturbation and temperature.
	const noiseSd = P_EST_NOISE * (1 - c.attrs.windowTiming / 100);
	const riskPosture = call.riskPosture * (1 - 0.3 * z50(c.attrs.decision, centerOf("decision")));
	const margin = c.side === "home" ? state.score[0] - state.score[1] : state.score[1] - state.score[0];
	const left = secondsLeftMatch(state);
	const deficit = margin < 0 && left < 600 ? Math.min(1, -margin / 6) * (1 - left / 600) : 0;
	const temp = Math.max(
		TEMP_MIN,
		Math.min(
			TEMP_MAX,
			TEMP_BASE +
				TEMP_COMPOSURE * (1 - c.attrs.composure / 100) +
				TEMP_FATIGUE * c.fatigue * c.fatigue +
				TEMP_CLOCK * Math.max(0, 1.5 - secondsLeft) / 1.5 +
				TEMP_DEFICIT * deficit,
		),
	);
	const scored = cands.map((k) => ({
		...k,
		ev: k.ev - RISK_UNIT * k.risk * riskPosture,
	}));
	// Two picks: the best throw, the best carry; then between them, the shot and the hold. One pick over the flat list
	// let six teammates outvote one open Window by head count.
	const softmax = (list: readonly Candidate[], temperature: number): Candidate => {
		if (list.length === 1) return list[0]!;
		const top = Math.max(...list.map((k) => k.ev));
		return rng.weightedPick(list, list.map((k) => Math.exp((k.ev - top) / temperature)));
	};
	const byKind = new Map<Decision["kind"], Candidate[]>();
	for (const k of scored) byKind.set(k.decision.kind, [...(byKind.get(k.decision.kind) ?? []), k]);
	// The error is in reading the choice, one per kind. One per candidate let the luckiest of six teammates look like a reason to pass.
	const misread = (k: Candidate): Candidate => (noiseSd > 0 ? { ...k, ev: k.ev + rng.gauss(0, noiseSd) } : k);
	const pick = softmax([...byKind.values()].map((list) => softmax(list, temp * TARGET_TEMP)).map(misread), temp);
	return pick.decision;
};
