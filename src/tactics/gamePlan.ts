/**
 * The game plan: what the coach intends before the Spin.
 *
 * Before this module the pre-match plan was four scalar nudges on the
 * profile and nothing anyone could read. A GamePlan is a value the coach
 * builds from the scouting read, the opponent's personnel through his
 * staff's quality, his own leans and his own men: a formation, a pace, a
 * shot mix, one opponent to attack through and one of his own to shield,
 * mark assignments, a press policy and contingencies that fire in-Turn.
 * It is pure (the read it consumes was drawn on the `plan:` fork), it
 * writes into the profile inside the existing clamps, and the human can
 * pin parts of it through `TacticsOverride.plan`.
 */

import { centerOf } from "../attributes/centers";
import type { GyreAttributes } from "../attributes/derive";
import { clamp, z50 } from "../attributes/scale";
import type { SlotId } from "../team/types";
import type { Scout } from "./adjust";
import type { ScoutingReport } from "./coach";
import type { CoachProfile } from "./coachProfile";
import type { FormationId } from "./types";

export type PressPolicy = "never" | "situational" | "always" | "counter";

export type PlanMove =
	| { kind: "formation"; to: FormationId }
	| { kind: "lean"; dial: "spoutPress" | "ownAxis" | "shadeLead" | "tempo" | "twoPointBias"; delta: number }
	| { kind: "tighten" }
	| { kind: "restWarden" };

export interface Contingency {
	when: "trailingBy" | "leadingBy" | "runAgainst" | "wardenLoad";
	threshold: number;
	/** Only from this Turn on. */
	turn?: number;
	move: PlanMove;
}

export interface GamePlan {
	formation: FormationId;
	/** Target tempo, 0..1. */
	pace: number;
	/** Two-point lean, 0..1. */
	shotMix: number;
	/** The opponent's slot to attack through. */
	exploit: { slot: SlotId; reason: string } | null;
	/** Own slot to shield. */
	protect: { slot: SlotId; reason: string } | null;
	/** Own defensive slot -> opponent slot it marks; overrides the matchup assignment where set. */
	marks: Partial<Record<SlotId, SlotId>>;
	press: PressPolicy;
	contingencies: Contingency[];
	notes: string[];
}

/** What a human may pin; every field optional and absent is inert. */
export interface GamePlanOverride {
	exploit?: SlotId | null;
	protect?: SlotId | null;
	marks?: Partial<Record<SlotId, SlotId>>;
	press?: PressPolicy;
	pace?: number;
	shotMix?: number;
}

export interface PersonnelRead {
	slots: Record<SlotId, string>;
	attrs: Record<string, GyreAttributes>;
}

export interface PlanInput {
	profile: CoachProfile;
	scout: Scout;
	own: PersonnelRead;
	opp: PersonnelRead;
	report?: ScoutingReport;
}

/** Weakness a marker must show before the plan names him, at perfect scouting; the staff's noise adds to it. */
export const EXPLOIT_MIN = 0.08;
/** Warden orbit stamina below which the plan shields him, z50 units, and the opponent pace above which it matters. */
export const PROTECT_WARDEN_Z = -0.15;
export const PROTECT_PACE = 1.05;
/** Spout retention below which a press counters the opponent's anchoring. */
export const COUNTER_PRESS_RETENTION = 0.5;
export const PRESS_ALWAYS = 0.7;
export const PRESS_NEVER = 0.15;
/** Pace and shot-mix swings from the read of the opposing Warden. */
export const PACE_STAMINA_GAIN = 0.15;
export const SHOT_MIX_BLOCK_GAIN = 0.1;

const MARKING_SLOTS: readonly SlotId[] = ["S1", "S2", "P2"];
/** The attacking slot each marking slot covers in the base Sweep. */
const COVERS: Record<"S1" | "S2" | "P2", SlotId> = { S1: "S1", S2: "S2", P2: "R" };

const roleOf = (slot: SlotId): "W" | "P" | "S" | "A" | "R" => (slot === "W" ? "W" : slot === "A" ? "A" : slot === "R" ? "R" : slot.startsWith("P") ? "P" : "S");

/** How poorly an opponent's marker covers the man our slot puts on him: shadowing, discipline and pace below centre. */
const markerWeakness = (a: GyreAttributes, slot: SlotId): number => {
	const role = roleOf(slot);
	return -z50(a.shadowing, centerOf("shadowing", role)) - 0.5 * z50(a.discipline, centerOf("discipline", role)) - 0.3 * z50(a.speed, centerOf("speed", role));
};

export const buildGamePlan = (i: PlanInput): GamePlan => {
	const p = i.profile;
	const notes: string[] = [];
	const oppA = (s: SlotId): GyreAttributes | undefined => i.opp.attrs[i.opp.slots[s]];
	const ownA = (s: SlotId): GyreAttributes | undefined => i.own.attrs[i.own.slots[s]];

	// Exploit: the opponent's marker who covers our man worst, if the weakness outruns the staff's noise.
	let exploit: GamePlan["exploit"] = null;
	let bestWeak = EXPLOIT_MIN + p.scoutNoise;
	for (const slot of MARKING_SLOTS) {
		const a = oppA(slot);
		const ours = ownA(COVERS[slot as "S1" | "S2" | "P2"]);
		if (!a || !ours) continue;
		const threat = COVERS[slot as "S1" | "S2" | "P2"] === "R" ? z50(ours.speed, centerOf("speed", "R")) : z50(ours.lobShot, centerOf("lobShot", "S"));
		const w = markerWeakness(a, slot) + 0.5 * Math.max(0, threat);
		if (w > bestWeak) {
			bestWeak = w;
			exploit = { slot, reason: `their ${slot} shadows poorly against our ${COVERS[slot as "S1" | "S2" | "P2"]}` };
		}
	}
	if (exploit) notes.push(`Attack through ${exploit.slot}: ${exploit.reason}.`);

	// Protect: a Warden short of orbit stamina against a fast side, or the weakest of our own markers.
	let protect: GamePlan["protect"] = null;
	const marks: Partial<Record<SlotId, SlotId>> = {};
	const contingencies: Contingency[] = [];
	const w = ownA("W");
	const pace = i.report?.pace ?? 1;
	if (w && z50(w.orbitStamina, centerOf("orbitStamina", "W")) < PROTECT_WARDEN_Z && pace > PROTECT_PACE) {
		protect = { slot: "W", reason: "the Warden tires and they play fast" };
		contingencies.push({ when: "wardenLoad", threshold: Math.max(4, p.bandSwitch.orbitLoadTrigger * 0.7), move: { kind: "restWarden" } });
		notes.push("Rest the Warden early: he tires and they play fast.");
	} else {
		let worst: { slot: SlotId; z: number } | null = null;
		for (const slot of MARKING_SLOTS) {
			const a = ownA(slot);
			if (!a) continue;
			const z = z50(a.shadowing, centerOf("shadowing", roleOf(slot)));
			if (!worst || z < worst.z) worst = { slot, z };
		}
		if (worst && worst.z < -0.2) {
			protect = { slot: worst.slot, reason: `${worst.slot} is the weakest marker` };
			// Hide him on the opponent's least dangerous shooter.
			const shooters: SlotId[] = ["S1", "S2"];
			const weaker = shooters.map((s) => ({ s, lob: oppA(s)?.lobShot ?? 50 })).sort((a, b) => a.lob - b.lob || (a.s < b.s ? -1 : 1))[0];
			if (weaker && (worst.slot === "S1" || worst.slot === "S2")) {
				marks[worst.slot] = weaker.s;
				notes.push(`Hide ${worst.slot} on their ${weaker.s}.`);
			}
		}
	}

	// Press policy from the lean, or a counter against a side that loses its own Spout.
	let press: PressPolicy = "situational";
	if (p.spoutPress >= PRESS_ALWAYS) press = "always";
	else if (p.spoutPress <= PRESS_NEVER) press = "never";
	else if (i.report?.spoutRetention !== undefined && i.report.spoutRetention < COUNTER_PRESS_RETENTION) press = "counter";
	if (press === "counter") notes.push("Press the Spout: they lose their own.");

	// Pace and shot mix from the read of their Warden: run a tiring one, lob over a blocker.
	const paceTarget = clamp(p.tempo - PACE_STAMINA_GAIN * z50(i.scout.wardenStamina, centerOf("orbitStamina", "W")), 0.1, 0.95);
	const shotMix = clamp(p.twoPointBias + SHOT_MIX_BLOCK_GAIN * z50(i.scout.wardenBlock, centerOf("blockTiming", "W")), 0.25, 0.9);

	// Contingencies every coach carries, then the ones his leans add.
	contingencies.push({ when: "trailingBy", threshold: 4, turn: 3, move: { kind: "lean", dial: "twoPointBias", delta: 0.15 } });
	contingencies.push({ when: "leadingBy", threshold: 5, move: { kind: "lean", dial: "tempo", delta: -0.15 } });
	if ((p.risk ?? 0.5) >= 0.6 && p.formation !== "doubleShelf") contingencies.push({ when: "trailingBy", threshold: 3, move: { kind: "formation", to: "doubleShelf" } });
	if ((p.settle ?? 0.5) >= 0.6) contingencies.push({ when: "runAgainst", threshold: 4, move: { kind: "lean", dial: "ownAxis", delta: 0.1 } });
	if (p.subTightness >= 0.7) contingencies.push({ when: "trailingBy", threshold: 5, turn: 3, move: { kind: "tighten" } });

	return { formation: p.formation, pace: paceTarget, shotMix, exploit, protect, marks, press, contingencies, notes };
};

/** Write the plan into the profile inside the existing clamps. Pure. */
export const applyGamePlan = (p: CoachProfile, plan: GamePlan): CoachProfile => {
	const out: CoachProfile = { ...p, bandSwitch: { ...p.bandSwitch }, formation: plan.formation };
	out.tempo = clamp(plan.pace, 0.1, 0.95);
	out.twoPointBias = clamp(plan.shotMix, 0.25, 0.9);
	switch (plan.press) {
		case "always":
			out.spoutPress = Math.max(out.spoutPress, 0.85);
			break;
		case "never":
			out.spoutPress = Math.min(out.spoutPress, 0.05);
			break;
		case "counter":
			out.spoutPress = clamp(out.spoutPress + 0.2, 0.05, 0.95);
			break;
		default:
			break;
	}
	return out;
};

/** Pin parts of a plan; an empty override returns a deep-equal plan. */
export const applyPlanOverride = (plan: GamePlan, o: GamePlanOverride): GamePlan => {
	const out: GamePlan = { ...plan, marks: { ...plan.marks }, contingencies: [...plan.contingencies], notes: [...plan.notes] };
	if (o.exploit !== undefined) out.exploit = o.exploit === null ? null : { slot: o.exploit, reason: "pinned by the bench" };
	if (o.protect !== undefined) out.protect = o.protect === null ? null : { slot: o.protect, reason: "pinned by the bench" };
	if (o.marks) out.marks = { ...out.marks, ...o.marks };
	if (o.press) out.press = o.press;
	if (o.pace !== undefined) out.pace = clamp(o.pace, 0.1, 0.95);
	if (o.shotMix !== undefined) out.shotMix = clamp(o.shotMix, 0.25, 0.9);
	return out;
};
