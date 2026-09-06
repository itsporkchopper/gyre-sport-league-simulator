/**
 * Coaching profile: a team's tactical identity for one match.
 *
 * Derived once per match from the starting seven and the bench, then
 * optionally overridden by a human. Every field is something the sim reads.
 * Personnel signals are remapped from an approximate p20-p80 band of the
 * generated population (43..57 for a 50-centred attribute) rather than from
 * round numbers, so a merely average roster does not land on an extreme.
 */

import { centerOf } from "../attributes/centers";
import type { GyreAttributes } from "../attributes/derive";
import { clamp, mean, remapClamped, z50 } from "../attributes/scale";
import type { SlotId } from "../team/types";
import type { GamePlanOverride } from "./gamePlan";
import type { PlayId } from "./playbook";
import type { FormationId, TacticsOverride } from "./types";

export interface CoachProfile {
	tempo: number;
	twoPointBias: number;
	shelfEmphasis: number;
	trailBias: number;
	wallAndGo: number;
	formation: FormationId;
	ownAxis: number;
	shadeLead: number;
	anchorEarly: number;
	foulDiscipline: number;
	spoutPress: number;
	bandSwitch: { orbitLoadTrigger: number; fatigueTrigger: number; eager: boolean };
	subTightness: number;
	sixDrop: "S2" | "R";
	adaptability: number;
	scoutNoise: number;
	/** Appetite for the high-variance plays, 0..1; absent is the neutral 0.5. */
	risk?: number;
	/** How readily the coach settles the team after a run against, 0..1; absent is 0.5. */
	settle?: number;
	/** Emphasis multipliers over the named plays; absent is 1 everywhere. */
	playbook?: Partial<Record<PlayId, number>>;
	closingSeven?: string[];
	/** Clutch lineups when leading and when trailing; `closingSeven` wins when set. */
	closingLeading?: string[];
	closingTrailing?: string[];
	stillShotOrder?: string[];
	/** Pinned parts of the game plan, applied at match setup. */
	planOverride?: GamePlanOverride;
}

export interface ProfileInput {
	slots: Record<SlotId, string>;
	bench: string[];
	attrs: Record<string, GyreAttributes>;
}

const P20 = 43;
const P80 = 57;

export const buildCoachProfile = (input: ProfileInput): CoachProfile => {
	const a = (slot: SlotId): GyreAttributes => {
		const x = input.attrs[input.slots[slot]];
		if (!x) throw new Error(`buildCoachProfile: no attributes for slot ${slot}`);
		return x;
	};
	const starters = (Object.keys(input.slots) as SlotId[]).map(a);
	const benchAttrs = input.bench.map((id) => input.attrs[id]).filter((x): x is GyreAttributes => !!x);
	const W = a("W");
	const P1 = a("P1");
	const P2 = a("P2");
	const S1 = a("S1");
	const S2 = a("S2");
	const A = a("A");
	const R = a("R");

	const tempo = remapClamped(mean(starters.map((s) => (s.speed + s.workRate) / 2)), P20, P80, 0.25, 0.8);
	const lobMean = (S1.lobShot + S2.lobShot) / 2;
	const jabMean = (P1.jabShot + P2.jabShot + W.jabShot) / 3;
	const twoPointBias = clamp(0.5 + 0.35 * z50(lobMean, centerOf("lobShot", "S")) - 0.2 * z50(jabMean, centerOf("jabShot", "P")), 0.25, 0.85);
	const shelfEmphasis = clamp(0.5 + 0.4 * z50(Math.max(S1.windowTiming, S2.windowTiming), centerOf("windowTiming", "S")), 0.2, 0.9);
	const trailBias = clamp(0.3 + 0.5 * z50((S1.quickRelease + S2.quickRelease) / 2, centerOf("quickRelease", "S")), 0.1, 0.7);
	const wallAndGo = clamp(0.3 + 0.5 * z50(R.wallPass, centerOf("wallPass", "R")) + 0.2 * z50(R.speed, centerOf("speed", "R")), 0.05, 0.8);

	let formation: FormationId = "sweep";
	if (S1.lobShot >= P80 && S2.lobShot >= P80 && A.groundBall <= 50) formation = "doubleShelf";
	else if (P1.jabShot >= P80) formation = "highPivot";
	else if (W.lateral >= P80) formation = "wideSweep";

	const ownAxis = clamp(0.55 + 0.3 * z50(W.blockTiming, centerOf("blockTiming", "W")), 0.2, 0.95);
	const shadeLead = clamp(0.6 + 0.3 * z50(P2.acceleration, centerOf("acceleration", "P")), 0.2, 0.95);
	const anchorEarly = clamp(0.6 + 0.3 * z50(A.spoutRead, centerOf("spoutRead", "A")), 0.2, 0.95);
	const foulDiscipline = clamp(0.5 + 0.4 * z50((W.discipline + P1.discipline + P2.discipline) / 3, centerOf("discipline")), 0.1, 0.95);
	const spoutPress = clamp(
		0.25 + 1.5 * z50((A.workRate + R.workRate) / 2, centerOf("workRate")) + 0.15 * z50(A.groundBall, centerOf("groundBall", "A")),
		0.05,
		0.8,
	);
	const orbitLoadTrigger = clamp(12 - 5 * z50(W.orbitStamina, centerOf("orbitStamina", "W")), 6, 20);
	const wFits = [P1, P2].map((p) => (p.lateral + p.blockTiming + p.reach) / 3);
	const wSelf = (W.lateral + W.blockTiming + W.reach) / 3;
	const eager = Math.max(...wFits) >= 0.9 * wSelf;
	const topFit = mean(starters.map((s) => (s.decision + s.windowTiming) / 2));
	const benchFit = benchAttrs.length > 0 ? mean(benchAttrs.map((s) => (s.decision + s.windowTiming) / 2)) : topFit - 10;
	const subTightness = clamp(0.5 + (0.3 * (topFit - benchFit)) / 20, 0.3, 0.85);
	const adaptability = mean(
		[...starters, ...benchAttrs]
			.map((s) => s.adaptability)
			.sort((x, y) => y - x)
			.slice(0, 3),
	);

	return {
		tempo,
		twoPointBias,
		shelfEmphasis,
		trailBias,
		wallAndGo,
		formation,
		ownAxis,
		shadeLead,
		anchorEarly,
		foulDiscipline,
		spoutPress,
		bandSwitch: { orbitLoadTrigger, fatigueTrigger: 0.6, eager },
		subTightness,
		sixDrop: "S2",
		adaptability,
		scoutNoise: 0.18,
	};
};

/** Pure; an empty override reproduces the profile exactly. */
export const applyTacticsOverride = (p: CoachProfile, o: TacticsOverride): CoachProfile => {
	const out: CoachProfile = { ...p, bandSwitch: { ...p.bandSwitch } };
	if (o.tempo) out.tempo = o.tempo === "slow" ? 0.2 : o.tempo === "fast" ? 0.85 : 0.5;
	if (o.shots) {
		if (o.shots === "twos") {
			out.twoPointBias = 0.8;
			out.shelfEmphasis = clamp(out.shelfEmphasis + 0.25, 0, 1);
			out.trailBias = clamp(out.trailBias + 0.1, 0, 1);
		} else if (o.shots === "ones") {
			out.twoPointBias = 0.25;
			out.shelfEmphasis = clamp(out.shelfEmphasis - 0.25, 0, 1);
		} else out.twoPointBias = 0.5;
	}
	if (o.formation) out.formation = o.formation;
	if (o.defence) {
		if (o.defence === "axis") out.ownAxis = 0.9;
		else if (o.defence === "shadeLead") out.shadeLead = 0.9;
		else {
			out.spoutPress = 0.85;
			out.anchorEarly = 0.9;
		}
	}
	if (o.spoutPress) out.spoutPress = o.spoutPress === "never" ? 0 : o.spoutPress === "always" ? 0.95 : 0.4;
	if (o.bandSwitch) {
		if (o.bandSwitch === "never") out.bandSwitch = { orbitLoadTrigger: Number.POSITIVE_INFINITY, fatigueTrigger: 1.01, eager: false };
		else if (o.bandSwitch === "eager") out.bandSwitch = { ...out.bandSwitch, eager: true };
		else out.bandSwitch = { ...out.bandSwitch, eager: false };
	}
	if (o.subs) out.subTightness = o.subs === "tight" ? 0.85 : o.subs === "deep" ? 0.3 : 0.55;
	if (o.sixDrop) out.sixDrop = o.sixDrop;
	if (o.closingSeven) out.closingSeven = [...o.closingSeven];
	if (o.closingLeading) out.closingLeading = [...o.closingLeading];
	if (o.closingTrailing) out.closingTrailing = [...o.closingTrailing];
	if (o.stillShotOrder) out.stillShotOrder = [...o.stillShotOrder];
	if (o.plan) out.planOverride = { ...o.plan, ...(o.plan.marks ? { marks: { ...o.plan.marks } } : {}) };
	return out;
};
