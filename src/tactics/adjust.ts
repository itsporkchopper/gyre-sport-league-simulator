/**
 * Adaptive coaching: a noisy pre-match plan and between-Turn adjustments.
 *
 * Before this layer a coaching profile was frozen at the Spin. With it the
 * coach reads the opponent through scouting noise (a dull staff mis-reads
 * more), scores the formations against that read, and between Turns folds
 * the evidence of the Turn just played into the read and the profile.
 * Presence-gated by `tacticsConfig.adaptive`; every draw is on its own fork.
 */

import { centerOf } from "../attributes/centers";
import type { GyreAttributes } from "../attributes/derive";
import { clamp, mean, z50 } from "../attributes/scale";
import type { Rng } from "../rng/Rng";
import type { SlotId } from "../team/types";
import type { CoachProfile } from "./coachProfile";
import type { ScoutingReport } from "./coach";
import { concededBandit, oppEdgeRatio, oppShelfShare, oppSpoutPressRate, type MatchIntel } from "./intel";
import { DEFENCE_PLAYS, PLAYS, type PlayId } from "./playbook";
import type { FormationId } from "./types";

export interface Scout {
	shelfThreat: number;
	jabThreat: number;
	wardenBlock: number;
	spoutCollect: number;
	pressPropensity: number;
	discipline: number;
	confidence: number;
}

export interface MatchPlan {
	scout: Scout;
	turnsSeen: number;
}

export const IMPOSE_COST: Record<FormationId, number> = { sweep: 0, doubleShelf: 0.1, highPivot: 0.05, wideSweep: 0.06 };
export const PROACTIVE_GAP = 0.08;
/** Matches of league scouting at which the tendency read carries its full weight. */
export const SCOUT_REPORT_FULL = 6;
/** Deficit entering the last Turn at which the rotation tightens to the best seven. */
export const TIGHTEN_DEFICIT = 5;
/** Own points per play needed above the anchor before the coach leans the book that way. */
export const PLAY_LEAN_GAIN = 0.15;

/** Fold evidence into a prior at a learning rate that shrinks with Turns seen and grows with adaptability. */
const fold = (prior: number, evidence: number, alpha: number): number => prior + (evidence - prior) * alpha;

const truth = (slots: Record<SlotId, string>, attrs: Record<string, GyreAttributes>): Omit<Scout, "confidence"> => {
	const a = (s: SlotId): GyreAttributes => attrs[slots[s]]!;
	return {
		shelfThreat: mean([a("S1").lobShot, a("S2").lobShot]),
		jabThreat: mean([a("P1").jabShot, a("P2").jabShot, a("W").jabShot]),
		wardenBlock: a("W").blockTiming,
		spoutCollect: a("A").groundBall,
		pressPropensity: mean([a("A").workRate, a("R").workRate]),
		discipline: mean([a("W").discipline, a("P1").discipline, a("P2").discipline]),
	};
};

/** Score a formation against the read of the opponent, minus what it costs to impose. */
const formationScore = (f: FormationId, own: CoachProfile, scout: Scout): number => {
	const shelf = z50(scout.shelfThreat, centerOf("lobShot", "S"));
	const block = z50(scout.wardenBlock, centerOf("blockTiming", "W"));
	const press = z50(scout.pressPropensity, centerOf("workRate"));
	let v = 0;
	switch (f) {
		case "sweep":
			v = 0.05;
			break;
		case "doubleShelf":
			v = 0.1 * own.twoPointBias + 0.08 * block - 0.1 * press;
			break;
		case "highPivot":
			v = 0.08 * (1 - own.twoPointBias) - 0.08 * block;
			break;
		case "wideSweep":
			v = 0.06 * shelf + 0.04 * own.shadeLead;
			break;
	}
	return v - IMPOSE_COST[f];
};

/** Pre-match: a noisy read of the opponent and a formation choice with inertia toward the profile's own. */
export const formMatchPlan = (
	profile: CoachProfile,
	oppSlots: Record<SlotId, string>,
	oppAttrs: Record<string, GyreAttributes>,
	rng: Rng,
	report?: ScoutingReport,
): { plan: MatchPlan; profile: CoachProfile } => {
	const t = truth(oppSlots, oppAttrs);
	const noise = profile.scoutNoise * 30;
	const scout: Scout = {
		shelfThreat: t.shelfThreat + rng.gauss(0, noise),
		jabThreat: t.jabThreat + rng.gauss(0, noise),
		wardenBlock: t.wardenBlock + rng.gauss(0, noise),
		spoutCollect: t.spoutCollect + rng.gauss(0, noise),
		pressPropensity: t.pressPropensity + rng.gauss(0, noise * 1.4),
		discipline: t.discipline + rng.gauss(0, noise),
		confidence: 0.4,
	};
	// A league-level tendency report is evidence, not a guess: fold it into the noisy attribute read
	// with a weight that grows with the sample and with the staff's quality (low scoutNoise).
	if (report && report.matches > 0) {
		const w = Math.min(1, report.matches / SCOUT_REPORT_FULL) * (1 - profile.scoutNoise / 0.3) * 0.7;
		scout.pressPropensity = fold(scout.pressPropensity, 50 + 50 * (report.pressRate - 0.3), w);
		scout.shelfThreat = fold(scout.shelfThreat, 50 + 40 * (report.twoShare - 0.5), w);
		scout.confidence = Math.min(0.92, scout.confidence + 0.3 * w);
	}
	const scored = (["sweep", "doubleShelf", "highPivot", "wideSweep"] as FormationId[]).map((f) => ({ f, s: formationScore(f, profile, scout) + (f === profile.formation ? PROACTIVE_GAP : 0) }));
	scored.sort((a, b) => b.s - a.s);
	const best = scored[0]!.f;
	const out: CoachProfile = { ...profile, formation: best };
	// Defensive leanings from the read.
	out.anchorEarly = clamp(out.anchorEarly + 0.15 * z50(scout.spoutCollect, centerOf("groundBall", "A")), 0.2, 0.95);
	out.spoutPress = clamp(out.spoutPress - 0.1 * z50(scout.discipline, centerOf("discipline")), 0.05, 0.9);
	return { plan: { scout, turnsSeen: 0 }, profile: out };
};


/**
 * Between Turns (the five-minute interval, law 1.3): scoreboard step, evidence
 * step, and a formation switch if the read now clearly favours another.
 */
export const adjustBetweenTurns = (
	profile: CoachProfile,
	plan: MatchPlan,
	margin: number,
	intel: MatchIntel | undefined,
	rng: Rng,
	turnsLeft = 1,
): { profile: CoachProfile; plan: MatchPlan } => {
	const out: CoachProfile = { ...profile, bandSwitch: { ...profile.bandSwitch } };
	// Scoreboard step, continuous in the margin: a coach behind chases twos, plays faster and presses;
	// one ahead slows down and anchors early. Five points is a full step.
	const lean = Math.max(-1, Math.min(1, margin / 5));
	if (lean < 0) {
		out.twoPointBias = clamp(out.twoPointBias - 0.12 * lean, 0.25, 0.9);
		out.tempo = clamp(out.tempo - 0.1 * lean, 0.1, 0.95);
		out.spoutPress = clamp(out.spoutPress - 0.1 * lean, 0.05, 0.95);
		// Entering the last Turn well behind: ride the best seven.
		if (turnsLeft <= 1 && margin <= -TIGHTEN_DEFICIT) out.subTightness = clamp(out.subTightness + 0.2, 0.3, 0.85);
	} else if (lean > 0) {
		out.tempo = clamp(out.tempo - 0.12 * lean, 0.1, 0.95);
		out.anchorEarly = clamp(out.anchorEarly + 0.1 * lean, 0.2, 0.95);
	}
	const alpha = (0.5 * (0.3 + 0.7 * (profile.adaptability / 100))) / (1 + 0.55 * plan.turnsSeen);
	const scout: Scout = { ...plan.scout, confidence: Math.min(0.92, plan.scout.confidence + 0.2) };
	if (intel) {
		const pressRate = oppSpoutPressRate(intel);
		scout.pressPropensity = fold(scout.pressPropensity, 50 + 50 * (pressRate - 0.3), alpha);
		const edge = oppEdgeRatio(intel);
		if (edge > 1.5) out.shadeLead = clamp(out.shadeLead + 0.1 * alpha, 0.2, 0.95);
		const shelf = oppShelfShare(intel);
		out.ownAxis = clamp(out.ownAxis + (shelf > 0.6 ? -0.05 : 0.05) * alpha, 0.2, 0.95);
		// Lean the defence toward the set that has conceded least, and the attack toward what has scored.
		const playbook = { ...(out.playbook ?? {}) };
		for (const set of DEFENCE_PLAYS) {
			const m = concededBandit(intel, set);
			if (m !== 1) playbook[set] = clamp((playbook[set] ?? 1) + PLAY_LEAN_GAIN * alpha * (m - 1) * 4, 0.5, 1.8);
		}
		for (const [id, t] of intel.ownPpr) {
			if (PLAYS[id].side !== "attack" || t.poss < 3) continue;
			const ppr = t.pts / t.poss;
			playbook[id as PlayId] = clamp((playbook[id as PlayId] ?? 1) + PLAY_LEAN_GAIN * alpha * (ppr - 0.8), 0.5, 1.8);
		}
		if (Object.keys(playbook).length > 0) out.playbook = playbook;
	}
	const scored = (["sweep", "doubleShelf", "highPivot", "wideSweep"] as FormationId[]).map((f) => ({ f, s: formationScore(f, out, scout) }));
	scored.sort((a, b) => b.s - a.s);
	const current = scored.find((x) => x.f === out.formation)?.s ?? 0;
	const best = scored[0]!;
	if (best.f !== out.formation && best.s - current > PROACTIVE_GAP * (1.3 - profile.adaptability / 100) && rng.chance(profile.adaptability / 100)) {
		out.formation = best.f;
	}
	return { profile: out, plan: { scout, turnsSeen: plan.turnsSeen + 1 } };
};
