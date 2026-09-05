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
import { oppEdgeRatio, oppShelfShare, oppSpoutPressRate, type MatchIntel } from "./intel";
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
	const scored = (["sweep", "doubleShelf", "highPivot", "wideSweep"] as FormationId[]).map((f) => ({ f, s: formationScore(f, profile, scout) + (f === profile.formation ? PROACTIVE_GAP : 0) }));
	scored.sort((a, b) => b.s - a.s);
	const best = scored[0]!.f;
	const out: CoachProfile = { ...profile, formation: best };
	// Defensive leanings from the read.
	out.anchorEarly = clamp(out.anchorEarly + 0.15 * z50(scout.spoutCollect, centerOf("groundBall", "A")), 0.2, 0.95);
	out.spoutPress = clamp(out.spoutPress - 0.1 * z50(scout.discipline, centerOf("discipline")), 0.05, 0.9);
	return { plan: { scout, turnsSeen: 0 }, profile: out };
};

/** Fold evidence into a prior at a learning rate that shrinks with Turns seen and grows with adaptability. */
const fold = (prior: number, evidence: number, alpha: number): number => prior + (evidence - prior) * alpha;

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
): { profile: CoachProfile; plan: MatchPlan } => {
	const out: CoachProfile = { ...profile, bandSwitch: { ...profile.bandSwitch } };
	if (margin <= -5) {
		out.twoPointBias = clamp(out.twoPointBias + 0.12, 0.25, 0.9);
		out.tempo = clamp(out.tempo + 0.1, 0.1, 0.95);
		out.spoutPress = clamp(out.spoutPress + 0.1, 0.05, 0.95);
	} else if (margin >= 5) {
		out.tempo = clamp(out.tempo - 0.12, 0.1, 0.95);
		out.anchorEarly = clamp(out.anchorEarly + 0.1, 0.2, 0.95);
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
