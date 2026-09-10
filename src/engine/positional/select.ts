/**
 * The carrier's decision: softmax over subjective expected value.
 *
 * Every candidate action is priced with the same analytic models the
 * resolvers use (a shot at its true make probability, a pass at its
 * completion and interception odds, a carry or a hold at the value of where
 * it leaves the ball when the Window arrives), then perturbed by a noise
 * that shrinks with the carrier's window reading and sampled at a
 * temperature that rises with fatigue, a closing possession clock and a
 * deficit. The engine resolves with the true probabilities; only the CHOICE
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
import {
	CLOCK_HOLD_EV,
	CLOCK_HURRY_EV,
	EV_PER_POINT,
	EXPLOIT_RECEIVER_BIAS,
	FOUL_BAIT_EV,
	FOUL_BAIT_RECEIVER,
	FORCED_RELEASE_SEC,
	HOLD_EV_PENALTY,
	FREEZE_P,
	HOLD_STEP,
	OPP_ANSWER_SEC,
	PASS_EV_COST,
	PASS_MAX_M,
	P_EST_NOISE,
	PPR_ANCHOR,
	RELEASE_KEEP_P,
	READ_EDGE_EV,
	RISK_UNIT,
	SHOT_CONE_MARGIN_DEG,
	SHOT_MIN_P,
	STEP_LENGTH,
	STRIP_RANGE,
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
import { laneClearsKeep, locationValue, pScoreFrom, pointsAt, receiverValue } from "./values";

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

const predicted = (p: PlayerLive, sec: number): Vec2 => ({ x: p.pos.x + p.vel.x * sec, y: p.pos.y + p.vel.y * sec });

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
	const bias = (k: ActionKind): number => call.evBias[k] ?? 0;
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
		return b;
	};
	const posture = postureOf(state, c);
	const burn = Math.max(0, -posture);
	const hurry = Math.max(0, posture);
	const cands: Candidate[] = [];
	const visionEv = VISION_EV * z50(c.attrs.vision, centerOf("vision"));
	const visionRisk = Math.max(0.3, 1 - VISION_RISK * z50(c.attrs.vision, centerOf("vision")));

	// Shot.
	if (!team.freePassPending && Math.abs(offset) <= state.rs.limitHalfAngleDeg - SHOT_CONE_MARGIN_DEG + (mustRelease ? 6 : 0)) {
		const p = pScoreFrom(state, c, c.pos);
		const pts = pointsAt(state, cp.r);
		const kind: ActionKind = offset < -10 ? "shotTrail" : pts > state.rs.insidePoints ? "shot2" : "shot1";
		const missCost = 0.5 * PPR_ANCHOR;
		const ev = p * pts * EV_PER_POINT - (1 - p) * missCost + bias(kind) + (kind === "shotTrail" ? bias("shot2") * 0.5 : 0);
		// Readers shoot early into the cone; poor readers are as happy on the trailing edge (8.3).
		const readEv = READ_EDGE_EV * z50(c.attrs.windowTiming, centerOf("windowTiming")) * Math.max(-1, Math.min(1, offset / state.rs.practicalHalfAngleDeg));
		const earlyEv = tempoLean > 0 ? TEMPO_EARLY_EV * 2 * tempoLean : 0;
		const clockEv = CLOCK_HURRY_EV * hurry - 0.5 * CLOCK_HOLD_EV * burn;
		if (p >= SHOT_MIN_P || mustRelease) cands.push({ decision: { kind: "shot", action: kind }, ev: ev + readEv + earlyEv + clockEv, risk: 0.2 });
	}

	// Passes.
	for (const m of mates) {
		const flightGuess = dist(c.pos, m.pos) / 12;
		const to = predicted(m, flightGuess);
		if (dist(c.pos, to) > PASS_MAX_M || !laneClearsKeep(c.pos, to)) continue;
		const probs = passProbabilities(c, m, c.pos, to, opp, { wall: false, outputMult: fx.outputMult, mistakeGain: fx.mistakeGain, gravityMps2: state.rs.gravityMps2 });
		const pInt = 1 - probs.interceptors.reduce((acc, i) => acc * (1 - i.p), 1);
		const pC = probs.pComplete * (1 - pInt);
		const value = receiverValue(state, c, m, to);
		const kind: ActionKind = m.isWarden ? "dumpToWarden" : "pass";
		const risk = (pInt + 0.3 * (1 - probs.pComplete)) * visionRisk;
		// Burning the clock favours the safe pass; hurrying favours the man on the leading edge.
		const leading = offsetFromHeading(polarOf(to).bearing, state.heading, state.dir) > 0;
		const clockEv = (risk < 0.2 ? CLOCK_HOLD_EV * burn : 0) + (leading ? CLOCK_HURRY_EV * hurry : 0);
		const ev = pC * value - pInt * PPR_ANCHOR - (1 - probs.pComplete) * 0.4 * PPR_ANCHOR + bias(kind) + receiverBias(m) - PASS_EV_COST + visionEv + clockEv;
		cands.push({ decision: { kind: "pass", to: m, wall: null, action: kind }, ev, risk });
		// Wall pass for a receiver on the move (10.3 Wall and go).
		const moving = hypot(m.vel.x, m.vel.y) > 2.0;
		if (moving && !team.freePassPending) {
			const refl = wallReflection(cp, polarOf(predicted(m, 1.2)), state.rs.pitchRadiusM, WALL_TANGENT / BALL_COR);
			if (refl && refl.leg1M + refl.leg2M <= 24 && laneClearsKeep(c.pos, vecOf(refl.point)) && laneClearsKeep(vecOf(refl.point), predicted(m, 1.2))) {
				const wto = predicted(m, refl.leg1M / 12 + refl.leg2M / 7);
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
				const wev =
					wC * receiverValue(state, c, m, wto) -
					wInt * PPR_ANCHOR -
					(1 - wp.pComplete) * 0.4 * PPR_ANCHOR +
					bias("wallPass") +
					receiverBias(m) -
					PASS_EV_COST -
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
				const bait = baits.includes(tgt) ? FOUL_BAIT_EV : 0;
				const ev = locationValue(state, c, end) * (1 - stripRisk) - HOLD_EV_PENALTY * 0.5 + bias("carry") + bait;
				cands.push({ decision: { kind: "carry", target: end, action: "carry" }, ev, risk: stripRisk });
			}
		}
		// Hold: wait for the cone.
		const holdEv = locationValue(state, c, c.pos) - HOLD_EV_PENALTY * (1 + heldSec) - (nearestDef < STRIP_RANGE ? 0.1 * fx.mistakeGain : 0) + bias("hold") - TEMPO_HOLD_EV * 2 * tempoLean + CLOCK_HOLD_EV * burn;
		cands.push({ decision: { kind: "hold", untilT: state.t + Math.min(HOLD_STEP, Math.max(0.1, secondsLeft - FORCED_RELEASE_SEC)), action: "hold" }, ev: holdEv, risk: 0.05 });
		// Release and recover: beat a shadowing defender (3.4).
		if (!releaseUsed && nearestDef < 1.2 && secondsLeft > 1.5) {
			const ev = RELEASE_KEEP_P * locationValue(state, c, c.pos) - (1 - RELEASE_KEEP_P) * PPR_ANCHOR + bias("releaseRecover");
			cands.push({ decision: { kind: "releaseRecover", action: "releaseRecover" }, ev, risk: 0.35 });
		}
	}

	if (cands.length === 0) {
		// Nobody to pass to and no shot: hold out the clock.
		return { kind: "hold", untilT: state.t + Math.max(0.1, secondsLeft), action: "hold" };
	}
	// At the forced-release point a carrier can freeze and take the violation (3.3).
	if (mustRelease && rng.chance(Math.max(0, FREEZE_P * fx.mistakeGain * (1 - 1.5 * z50(c.attrs.decision, centerOf("decision")) - 0.5 * z50(c.attrs.composure, centerOf("composure")))))) {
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
		ev: k.ev - RISK_UNIT * k.risk * riskPosture + (noiseSd > 0 ? rng.gauss(0, noiseSd) : 0),
	}));
	const maxEv = Math.max(...scored.map((s) => s.ev));
	const weights = scored.map((s) => Math.exp((s.ev - maxEv) / temp));
	const pick = rng.weightedPick(scored, weights);
	return pick.decision;
};
