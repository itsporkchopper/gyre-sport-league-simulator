/**
 * The coach: a persistent tactical identity.
 *
 * Before this module a team's tactics were a pure function of who happened
 * to be starting: `buildCoachProfile` read the seven and the bench, so two
 * clubs with similar personnel coached identically and a lineup change
 * changed the philosophy. A `CoachIdentity` is generated once, persists in
 * the league, and IMPRINTS on the personnel-derived profile: each dial is
 * moved from the personnel value toward the coach's preferred value by
 * `imprint`. Every lean is centred at 0.5 and `NEUTRAL_COACH` (imprint 0)
 * reproduces the personnel profile byte for byte, which is what lets the
 * seam gate it: an absent `coach` is the neutral coach.
 */

import { clamp } from "../attributes/scale";
import { syllableName } from "../player/names";
import type { Rng } from "../rng/Rng";
import type { CoachProfile } from "./coachProfile";
import type { AttackPlayId, DefencePlayId, PlayId } from "./playbook";
import type { FormationId } from "./types";

export interface CoachIdentity {
	id: string;
	name: string;
	/** Preferred pace, 0 slow .. 1 fast. */
	tempo: number;
	/** Appetite for the high-variance plays, 0 .. 1. */
	risk: number;
	/** Two-point lean, 0 ones .. 1 twos. */
	twoPoint: number;
	/** Spout press and early anchoring, 0 .. 1. */
	press: number;
	/** Own the axis (1) against shade the lead (0). */
	axis: number;
	/** Rotation depth: 0 rides the seven, 1 rotates deep. */
	rotation: number;
	/** Foul avoidance and settling after a run, 0 .. 1. */
	discipline: number;
	/** 0..100, the coach's own reading of a match. */
	adaptability: number;
	/** Staff quality, 0 .. 1; 0.4 reproduces the baseline scouting noise. */
	scouting: number;
	favoured: FormationId;
	/** Emphasis multipliers over the named plays; 1 is neutral. */
	playbook: Partial<Record<PlayId, number>>;
	/** How far identity overrides personnel, 0 .. 1. */
	imprint: number;
	/** The philosophy the leans were drawn around; absent on coaches minted before archetypes and on the neutral coach. */
	archetype?: CoachArchetype;
}

export type CoachArchetype = "press" | "artillery" | "fortress" | "tempo" | "teacher" | "reader" | "balanced";
export const ARCHETYPES: readonly CoachArchetype[] = ["press", "artillery", "fortress", "tempo", "teacher", "reader", "balanced"];

type Lean = "tempo" | "risk" | "twoPoint" | "press" | "axis" | "rotation" | "discipline";
const LEANS: readonly Lean[] = ["tempo", "risk", "twoPoint", "press", "axis", "rotation", "discipline"];

/**
 * Archetype centres. Each column is chosen so the weighted population mean
 * of every lean is 0.5 (weights below), which keeps a league of coaches
 * mean-zero against the personnel baseline; `balanced` absorbs the rest.
 */
const ARCHETYPE_WEIGHT: Record<CoachArchetype, number> = { press: 2, artillery: 2, fortress: 2, tempo: 2, teacher: 2, reader: 2, balanced: 4 };
const ARCHETYPE_CENTRE: Record<Exclude<CoachArchetype, "balanced">, Record<Lean, number>> = {
	press: { tempo: 0.65, risk: 0.6, twoPoint: 0.4, press: 0.85, axis: 0.4, rotation: 0.6, discipline: 0.4 },
	artillery: { tempo: 0.5, risk: 0.6, twoPoint: 0.85, press: 0.4, axis: 0.4, rotation: 0.4, discipline: 0.45 },
	fortress: { tempo: 0.3, risk: 0.35, twoPoint: 0.35, press: 0.35, axis: 0.85, rotation: 0.4, discipline: 0.8 },
	tempo: { tempo: 0.85, risk: 0.7, twoPoint: 0.5, press: 0.55, axis: 0.4, rotation: 0.7, discipline: 0.35 },
	teacher: { tempo: 0.45, risk: 0.4, twoPoint: 0.45, press: 0.45, axis: 0.5, rotation: 0.8, discipline: 0.7 },
	reader: { tempo: 0.5, risk: 0.5, twoPoint: 0.5, press: 0.5, axis: 0.5, rotation: 0.5, discipline: 0.5 },
};
/** The balanced centre that makes every lean's weighted mean exactly 0.5. */
const balancedCentre = (lean: Lean): number => {
	let sum = 0;
	let weight = 0;
	for (const a of ARCHETYPES) {
		if (a === "balanced") continue;
		sum += ARCHETYPE_WEIGHT[a] * ARCHETYPE_CENTRE[a][lean];
		weight += ARCHETYPE_WEIGHT[a];
	}
	return (0.5 * (weight + ARCHETYPE_WEIGHT.balanced) - sum) / ARCHETYPE_WEIGHT.balanced;
};
const centreOf = (a: CoachArchetype, lean: Lean): number => (a === "balanced" ? balancedCentre(lean) : ARCHETYPE_CENTRE[a][lean]);
/** Spread of a lean around its archetype centre. */
export const ARCHETYPE_SD = 0.1;

/** Opponent tendencies read from past matches; every share is 0..1 and `matches` is the sample. */
export interface ScoutingReport {
	matches: number;
	twoShare: number;
	pressRate: number;
	shelfShare: number;
	leadingShare: number;
	/** Possessions per match against a league mean of 1. */
	pace: number;
	/** Scouting 2 (league/scouting.ts): every field optional, absent reproduces the aggregate read. */
	spoutRetention?: number;
	coneFoulRate?: number;
	/** The opponent's top shooters by attempts. */
	players?: { id: string; shots: number; twoShare: number; leadingShare: number; heat: number }[];
	/** The opponent's markers who foul most in the cone (12.2: the expensive fouls). */
	markers?: { id: string; foulsInCone: number }[];
	warden?: { orbitPerTurn: number; blockRate: number };
	/** Opening shares of the attack plays and the defence sets. */
	plays?: Partial<Record<AttackPlayId, number>>;
	sets?: Partial<Record<DefencePlayId, number>>;
}

/** The identity coach: every lean 0.5, no imprint. Byte-identical to no coach. */
export const NEUTRAL_COACH: CoachIdentity = {
	id: "neutral",
	name: "Nobody",
	tempo: 0.5,
	risk: 0.5,
	twoPoint: 0.5,
	press: 0.5,
	axis: 0.5,
	rotation: 0.5,
	discipline: 0.5,
	adaptability: 50,
	scouting: 0.4,
	favoured: "sweep",
	playbook: {},
	imprint: 0,
};

/** The baseline scouting noise (coachProfile.ts) expressed through the staff dial. */
export const SCOUT_NOISE_MAX = 0.3;
/** Above this imprint a coach's favoured formation replaces an undemanding personnel choice. */
export const FORMATION_IMPRINT = 0.5;

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

/**
 * Generate a coach on its own fork. An archetype is drawn first and every
 * lean is gaussian around its centre, so a coach reads as a philosophy
 * while the weighted population stays mean-zero against the personnel
 * baseline; the playbook emphasises a couple of plays and shrugs at one.
 */
export const generateCoach = (rng: Rng, id: string): CoachIdentity => {
	const archetype = rng.fork("archetype").weightedPick<CoachArchetype>([...ARCHETYPES], ARCHETYPES.map((a) => ARCHETYPE_WEIGHT[a]));
	const lean = (label: Lean): number => rng.fork(label).gaussClamped(centreOf(archetype, label), ARCHETYPE_SD, 0.05, 0.95);
	const plays: PlayId[] = ["meet", "trail", "doubleShelf", "wallAndGo", "bandSwitchAttack", "axisDefence", "edgeShade", "spoutPress"];
	const playbook: Partial<Record<PlayId, number>> = {};
	const prng = rng.fork("playbook");
	for (const p of plays) {
		const m = Math.round(Math.exp(prng.gauss(0, 0.2)) * 100) / 100;
		if (m !== 1) playbook[p] = clamp(m, 0.6, 1.6);
	}
	const favouredWeights: Record<CoachArchetype, number[]> = {
		press: [5, 2, 2, 2],
		artillery: [3, 6, 1, 2],
		fortress: [4, 1, 5, 2],
		tempo: [4, 2, 2, 4],
		teacher: [6, 2, 2, 2],
		reader: [5, 2, 2, 2],
		balanced: [5, 2, 2, 2],
	};
	const favoured = rng.fork("favoured").weightedPick<FormationId>(["sweep", "doubleShelf", "highPivot", "wideSweep"], favouredWeights[archetype]);
	// A reader reads the match and the tape; a teacher installs less of himself.
	const adaptCentre = archetype === "reader" ? 65 : 50;
	const scoutCentre = archetype === "reader" ? 0.6 : 0.4;
	const imprintCentre = archetype === "teacher" ? 0.45 : archetype === "fortress" || archetype === "artillery" ? 0.7 : 0.6;
	const out: CoachIdentity = {
		id,
		name: syllableName(rng.fork("name")),
		tempo: lean("tempo"),
		risk: lean("risk"),
		twoPoint: lean("twoPoint"),
		press: lean("press"),
		axis: lean("axis"),
		rotation: lean("rotation"),
		discipline: lean("discipline"),
		adaptability: Math.round(rng.fork("adaptability").gaussTruncated(adaptCentre, 12, 20, 88)),
		scouting: Math.round(rng.fork("scouting").gaussClamped(scoutCentre, 0.15, 0.05, 0.9) * 100) / 100,
		favoured,
		playbook,
		imprint: Math.round(rng.fork("imprint").gaussClamped(imprintCentre, 0.15, 0.25, 0.9) * 100) / 100,
		archetype,
	};
	void LEANS;
	return out;
};

/**
 * Move the personnel profile toward the coach. Pure; `imprint === 0` returns a
 * profile deep-equal to the input. The ranges mirror the clamps in
 * `buildCoachProfile` and the override values in `applyTacticsOverride`.
 */
export const imprintCoach = (p: CoachProfile, c: CoachIdentity): CoachProfile => {
	const t = clamp(c.imprint, 0, 1);
	const out: CoachProfile = { ...p, bandSwitch: { ...p.bandSwitch } };
	out.tempo = clamp(lerp(p.tempo, 0.2 + 0.65 * c.tempo, t), 0.1, 0.95);
	out.twoPointBias = clamp(lerp(p.twoPointBias, 0.25 + 0.6 * c.twoPoint, t), 0.25, 0.9);
	out.shelfEmphasis = clamp(lerp(p.shelfEmphasis, 0.2 + 0.7 * c.twoPoint, t), 0.2, 0.9);
	out.trailBias = clamp(lerp(p.trailBias, 0.1 + 0.6 * c.risk, t), 0.1, 0.7);
	out.wallAndGo = clamp(lerp(p.wallAndGo, 0.05 + 0.75 * c.risk, t), 0.05, 0.8);
	out.ownAxis = clamp(lerp(p.ownAxis, 0.2 + 0.75 * c.axis, t), 0.2, 0.95);
	out.shadeLead = clamp(lerp(p.shadeLead, 0.2 + 0.75 * (1 - c.axis), t), 0.2, 0.95);
	out.anchorEarly = clamp(lerp(p.anchorEarly, 0.2 + 0.75 * c.press, t), 0.2, 0.95);
	out.spoutPress = clamp(lerp(p.spoutPress, 0.05 + 0.85 * c.press, t), 0.05, 0.95);
	out.foulDiscipline = clamp(lerp(p.foulDiscipline, 0.1 + 0.85 * c.discipline, t), 0.1, 0.95);
	out.subTightness = clamp(lerp(p.subTightness, 0.85 - 0.55 * c.rotation, t), 0.3, 0.85);
	out.bandSwitch.fatigueTrigger = lerp(p.bandSwitch.fatigueTrigger, 0.75 - 0.3 * c.rotation, t);
	out.adaptability = lerp(p.adaptability, c.adaptability, t);
	out.scoutNoise = lerp(p.scoutNoise, SCOUT_NOISE_MAX * (1 - c.scouting), t);
	// Absent keys stay absent at the neutral value so the identity profile round-trips unchanged.
	const risk = lerp(p.risk ?? 0.5, c.risk, t);
	if (p.risk !== undefined || risk !== 0.5) out.risk = risk;
	const settle = lerp(p.settle ?? 0.5, c.discipline, t);
	if (p.settle !== undefined || settle !== 0.5) out.settle = settle;
	if (t > FORMATION_IMPRINT && p.formation === "sweep" && c.favoured !== "sweep") out.formation = c.favoured;
	const playbook: Partial<Record<PlayId, number>> = { ...(p.playbook ?? {}) };
	for (const [id, m] of Object.entries(c.playbook) as [PlayId, number][]) {
		const v = lerp(playbook[id] ?? 1, m, t);
		if (v !== 1) playbook[id] = v;
	}
	if (Object.keys(playbook).length > 0) out.playbook = playbook;
	return out;
};
