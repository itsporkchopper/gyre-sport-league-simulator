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
import type { GamePlan, PlanMove } from "./gamePlan";
import { concededBandit, mostBeaten, oppEdgeRatio, oppShelfShare, oppSpoutPressRate, type MatchIntel } from "./intel";
import { DEFENCE_PLAYS, PLAYS, type DefencePlayId, type PlayId } from "./playbook";
import type { Situation } from "./playSelect";
import type { FormationId } from "./types";

export interface Scout {
	shelfThreat: number;
	jabThreat: number;
	wardenBlock: number;
	spoutCollect: number;
	pressPropensity: number;
	discipline: number;
	/** The opposing Warden's orbit stamina: the read behind a plan to run him. */
	wardenStamina: number;
	confidence: number;
}

export interface MatchPlan {
	scout: Scout;
	turnsSeen: number;
	/** The coach's intentions (gamePlan.ts); absent when the plan was built by an older setup. */
	game?: GamePlan;
	/** Indices of contingencies already fired. */
	fired: number[];
	/** Notes written since the last interval: what the coach saw and did. */
	notes: string[];
	/** In-Turn reactions taken this match; keys the reaction fork. */
	reactions: number;
}

/** Beaten tallies at which the evidence moves the exploit target. */
export const EXPLOIT_EVIDENCE = 3;
/** Defence-lean shift toward the set that concedes least, and the conceded multiplier it needs. */
export const REACT_LEAN_STEP = 0.1;
export const REACT_SET_EDGE = 1.1;

export const IMPOSE_COST: Record<FormationId, number> = { sweep: 0, doubleShelf: 0.1, highPivot: 0.05, wideSweep: 0.06 };
export const PROACTIVE_GAP = 0.08;
/** Matches of league scouting at which the tendency read carries its full weight. */
export const SCOUT_REPORT_FULL = 6;
/**
 * Share of the opponent's shots coming from beyond the Pivot ring (intel's
 * radius read, not the slot read behind `SHELF_EVIDENCE`) above which the
 * defence stops guarding the axis and goes out to meet them.
 */
export const SHELF_HEAVY_SHARE = 0.6;
/** Deficit entering the last Turn at which the rotation tightens to the best seven. */
export const TIGHTEN_DEFICIT = 5;
/** Own points per play needed above the anchor before the coach leans the book that way. */
export const PLAY_LEAN_GAIN = 0.15;

/** Fold evidence into a prior at a learning rate that shrinks with Turns seen and grows with adaptability. */
const fold = (prior: number, evidence: number, alpha: number): number => prior + (evidence - prior) * alpha;

/**
 * Turning a scouted RATE into an attribute read.
 *
 * The first version of this fold wrote the evidence as `50 + gain * (rate -
 * anchor)` with the gain picked by eye. Both halves were wrong. A read of
 * `shelfThreat` is folded into a prior that is `mean(S1.lobShot, S2.lobShot)`
 * -- a quantity whose population centre is 62.8, not 50 -- so evidence centred
 * on 50 dragged every Shelf read 12.8 points below the truth however clean the
 * sample was. And the gain has a correct value rather than a chosen one: it is
 * the ratio of the attribute's population spread to the rate's, so a club one
 * standard deviation above the league in a rate reads one standard deviation
 * above the league in the attribute behind it.
 *
 * Every number below is measured over 160 club-matches of generated teams
 * (seeds `shelf:0..79`), the rate and its prior taken from the same matches.
 * The rate spreads are single-match spreads, so they carry the night's noise
 * as well as the club's identity; using them makes the fold UNDER-react to a
 * long sample, which is the safe direction and is already shrunk further by
 * the sample weight `w`.
 */
export interface RateEvidence {
	/** Population mean of the rate. */
	rateCenter: number;
	/** Single-match standard deviation of the rate. */
	rateSd: number;
	/** Population mean of the attribute the rate is evidence for. */
	attrCenter: number;
	/** Population standard deviation of that attribute. */
	attrSd: number;
}

/** Shelf shot share -> `mean(S1.lobShot, S2.lobShot)`. */
export const SHELF_EVIDENCE: RateEvidence = { rateCenter: 0.478, rateSd: 0.138, attrCenter: 62.8, attrSd: 5.86 };
/** Inside-Cinder shot share (`1 - twoShare`) -> `mean(P1, P2, W .jabShot)`. */
export const JAB_EVIDENCE: RateEvidence = { rateCenter: 0.472, rateSd: 0.103, attrCenter: 51.6, attrSd: 3.53 };
/** Spout press rate -> `mean(A.workRate, R.workRate)`. */
export const PRESS_EVIDENCE: RateEvidence = { rateCenter: 0.304, rateSd: 0.191, attrCenter: 52.9, attrSd: 4.73 };

/** The attribute read a rate implies, clamped to the attribute scale. */
export const readFromRate = (rate: number, e: RateEvidence): number =>
	clamp(e.attrCenter + (e.attrSd / e.rateSd) * (rate - e.rateCenter), 1, 99);

/** The noiseless read of a lineup: what a perfect staff would see. */
export const truthScout = (slots: Record<SlotId, string>, attrs: Record<string, GyreAttributes>): Omit<Scout, "confidence"> => {
	const a = (s: SlotId): GyreAttributes => attrs[slots[s]]!;
	return {
		shelfThreat: mean([a("S1").lobShot, a("S2").lobShot]),
		jabThreat: mean([a("P1").jabShot, a("P2").jabShot, a("W").jabShot]),
		wardenBlock: a("W").blockTiming,
		spoutCollect: a("A").groundBall,
		pressPropensity: mean([a("A").workRate, a("R").workRate]),
		discipline: mean([a("W").discipline, a("P1").discipline, a("P2").discipline]),
		wardenStamina: a("W").orbitStamina,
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
	const t = truthScout(oppSlots, oppAttrs);
	const noise = profile.scoutNoise * 30;
	const scout: Scout = {
		shelfThreat: t.shelfThreat + rng.gauss(0, noise),
		jabThreat: t.jabThreat + rng.gauss(0, noise),
		wardenBlock: t.wardenBlock + rng.gauss(0, noise),
		spoutCollect: t.spoutCollect + rng.gauss(0, noise),
		pressPropensity: t.pressPropensity + rng.gauss(0, noise * 1.4),
		discipline: t.discipline + rng.gauss(0, noise),
		wardenStamina: t.wardenStamina + rng.gauss(0, noise),
		confidence: 0.4,
	};
	// A league-level tendency report is evidence, not a guess: fold it into the noisy attribute read
	// with a weight that grows with the sample and with the staff's quality (low scoutNoise).
	if (report && report.matches > 0) {
		const w = Math.min(1, report.matches / SCOUT_REPORT_FULL) * (1 - profile.scoutNoise / 0.3) * 0.7;
		scout.pressPropensity = fold(scout.pressPropensity, readFromRate(report.pressRate, PRESS_EVIDENCE), w);
		scout.shelfThreat = fold(scout.shelfThreat, readFromRate(report.shelfShare, SHELF_EVIDENCE), w);
		scout.jabThreat = fold(scout.jabThreat, readFromRate(1 - report.twoShare, JAB_EVIDENCE), w);
		scout.confidence = Math.min(0.92, scout.confidence + 0.3 * w);
	}
	const scored = (["sweep", "doubleShelf", "highPivot", "wideSweep"] as FormationId[]).map((f) => ({ f, s: formationScore(f, profile, scout) + (f === profile.formation ? PROACTIVE_GAP : 0) }));
	scored.sort((a, b) => b.s - a.s);
	const best = scored[0]!.f;
	const out: CoachProfile = { ...profile, formation: best };
	// Defensive leanings from the read.
	out.anchorEarly = clamp(out.anchorEarly + 0.15 * z50(scout.spoutCollect, centerOf("groundBall", "A")), 0.2, 0.95);
	out.spoutPress = clamp(out.spoutPress - 0.1 * z50(scout.discipline, centerOf("discipline")), 0.05, 0.9);
	return { plan: { scout, turnsSeen: 0, fired: [], notes: [], reactions: 0 }, profile: out };
};

const applyMove = (profile: CoachProfile, move: PlanMove): { profile: CoachProfile; reorganise: boolean; note: string } => {
	const out: CoachProfile = { ...profile, bandSwitch: { ...profile.bandSwitch } };
	switch (move.kind) {
		case "formation":
			if (out.formation === move.to) return { profile, reorganise: false, note: "" };
			out.formation = move.to;
			return { profile: out, reorganise: true, note: `switch to the ${move.to}` };
		case "lean": {
			const lo = move.dial === "tempo" ? 0.1 : move.dial === "spoutPress" ? 0.05 : move.dial === "twoPointBias" ? 0.25 : 0.2;
			const hi = move.dial === "twoPointBias" ? 0.9 : 0.95;
			out[move.dial] = clamp(out[move.dial] + move.delta, lo, hi);
			return { profile: out, reorganise: false, note: `${move.delta > 0 ? "more" : "less"} ${move.dial}` };
		}
		case "tighten":
			out.subTightness = clamp(out.subTightness + 0.2, 0.3, 0.85);
			return { profile: out, reorganise: false, note: "ride the best seven" };
		case "restWarden":
			out.bandSwitch.orbitLoadTrigger = Math.max(3, out.bandSwitch.orbitLoadTrigger * 0.6);
			out.bandSwitch.fatigueTrigger = Math.max(0.3, out.bandSwitch.fatigueTrigger - 0.15);
			return { profile: out, reorganise: false, note: "rest the Warden" };
	}
};

const conditionHolds = (c: { when: string; threshold: number; turn?: number }, s: Situation): boolean => {
	if (c.turn !== undefined && s.turn < c.turn) return false;
	switch (c.when) {
		case "trailingBy":
			return -s.margin >= c.threshold;
		case "leadingBy":
			return s.margin >= c.threshold;
		case "runAgainst":
			return s.unansweredAgainst >= c.threshold;
		case "wardenLoad":
			return s.wardenOrbitLoadRevs >= c.threshold;
		default:
			return false;
	}
};

const DIAL_OF_SET: Record<DefencePlayId, "ownAxis" | "shadeLead" | "spoutPress"> = { axisDefence: "ownAxis", edgeShade: "shadeLead", spoutPress: "spoutPress" };

/**
 * A reaction at a dead ball or after a run (no timeouts: the clock never
 * stops for tactics, 1.1). Each move is an evaluation plus one chance draw
 * at the coach's adaptability; a formation change is reported so the loop
 * can charge the impose cost. Notes accumulate until the interval.
 */
export const reactInTurn = (
	profile: CoachProfile,
	plan: MatchPlan,
	intel: MatchIntel | undefined,
	s: Situation,
	rng: Rng,
	oppSlotOf: (playerId: string) => SlotId | null,
): { profile: CoachProfile; plan: MatchPlan; reorganise: boolean } => {
	let out = profile;
	const next: MatchPlan = { ...plan, fired: [...plan.fired], notes: [...plan.notes], reactions: plan.reactions + 1, ...(plan.game ? { game: { ...plan.game } } : {}) };
	let reorganise = false;
	const chance = (): boolean => rng.chance(profile.adaptability / 100);
	// 1. The defence leans toward the set that has conceded least.
	if (intel) {
		let best: { set: DefencePlayId; m: number } | null = null;
		for (const set of DEFENCE_PLAYS) {
			const m = concededBandit(intel, set);
			if (!best || m > best.m) best = { set, m };
		}
		if (best && best.m >= REACT_SET_EDGE && chance()) {
			const dial = DIAL_OF_SET[best.set];
			out = { ...out, bandSwitch: { ...out.bandSwitch }, [dial]: clamp(out[dial] + REACT_LEAN_STEP, 0.05, 0.95) };
			next.notes.push(`${best.set} is holding: lean on it`);
		}
		// 2. The exploit follows the evidence.
		if (next.game) {
			const beaten = mostBeaten(intel, [...intel.beaten.keys()]);
			const slot = beaten.id ? oppSlotOf(beaten.id) : null;
			if (slot && beaten.beaten >= EXPLOIT_EVIDENCE && next.game.exploit?.slot !== slot) {
				next.game = { ...next.game, exploit: { slot, reason: `beaten ${beaten.beaten} times` } };
				next.notes.push(`their ${slot} has been beaten ${beaten.beaten} times: go through him`);
			}
		}
	}
	// 3. Contingencies whose condition holds, once each.
	if (next.game) {
		next.game.contingencies.forEach((c, index) => {
			if (next.fired.includes(index) || !conditionHolds(c, s)) return;
			if (!chance()) return;
			const applied = applyMove(out, c.move);
			next.fired.push(index);
			if (applied.note === "") return;
			out = applied.profile;
			reorganise = reorganise || applied.reorganise;
			next.notes.push(`${c.when} ${c.threshold}: ${applied.note}`);
		});
	}
	return { profile: out, plan: next, reorganise };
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
	evidence?: TurnEvidence,
): { profile: CoachProfile; plan: MatchPlan } => {
	const out: CoachProfile = { ...profile, bandSwitch: { ...profile.bandSwitch } };
	const notes: string[] = [...plan.notes];
	let game = plan.game;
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
		scout.pressPropensity = fold(scout.pressPropensity, readFromRate(pressRate, PRESS_EVIDENCE), alpha);
		const edge = oppEdgeRatio(intel);
		if (edge > 1.5) out.shadeLead = clamp(out.shadeLead + 0.1 * alpha, 0.2, 0.95);
		const shelf = oppShelfShare(intel);
		out.ownAxis = clamp(out.ownAxis + (shelf > SHELF_HEAVY_SHARE ? -0.05 : 0.05) * alpha, 0.2, 0.95);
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
		// Per-slot evidence: the exploit follows the most-beaten opponent, the protect target the most-beaten own man.
		if (game && evidence) {
			const theirs = mostBeaten(intel, evidence.oppDefenders.map((d) => d.id));
			const theirSlot = theirs.id ? evidence.oppDefenders.find((d) => d.id === theirs.id)?.slot ?? null : null;
			if (theirSlot && theirs.beaten >= EXPLOIT_EVIDENCE && game.exploit?.slot !== theirSlot) {
				game = { ...game, exploit: { slot: theirSlot, reason: `beaten ${theirs.beaten} times` } };
				notes.push(`their ${theirSlot} was beaten ${theirs.beaten} times: go through him`);
			}
			const ours = mostBeaten(intel, evidence.ownDefenders.map((d) => d.id));
			const ourSlot = ours.id ? evidence.ownDefenders.find((d) => d.id === ours.id)?.slot ?? null : null;
			if (ourSlot && ours.beaten >= EXPLOIT_EVIDENCE && game.protect?.slot !== ourSlot) {
				game = { ...game, protect: { slot: ourSlot, reason: `beaten ${ours.beaten} times` } };
				notes.push(`${ourSlot} was beaten ${ours.beaten} times: switch his mark`);
			}
		}
	}
	if (game && evidence) {
		// A Warden carrying a heavy orbit against a fast side is rested; the press that feeds their pace is dropped.
		if (evidence.wardenOrbitRevs >= out.bandSwitch.orbitLoadTrigger * 0.8 && evidence.oppPossessionSec < POSSESSION_FAST_SEC) {
			out.bandSwitch.orbitLoadTrigger = Math.max(3, out.bandSwitch.orbitLoadTrigger * 0.7);
			if (game.press !== "never") game = { ...game, press: "never" };
			out.spoutPress = Math.min(out.spoutPress, 0.1);
			notes.push(`the Warden orbited ${evidence.wardenOrbitRevs.toFixed(1)} revolutions against a fast side: rest him, drop the press`);
		}
		// Own pace against the plan: a side playing slower than it meant to is nudged along.
		if (evidence.ownPossessionSec > 0) {
			const wanted = POSSESSION_SLOW_SEC + (POSSESSION_FAST_SEC - POSSESSION_SLOW_SEC) * game.pace;
			if (evidence.ownPossessionSec > wanted * 1.25) {
				out.tempo = clamp(out.tempo + 0.08, 0.1, 0.95);
				notes.push(`possessions ran ${evidence.ownPossessionSec.toFixed(0)} s against a plan of ${wanted.toFixed(0)}: play faster`);
			} else if (evidence.ownPossessionSec < wanted * 0.75) {
				out.tempo = clamp(out.tempo - 0.08, 0.1, 0.95);
				notes.push(`possessions ran ${evidence.ownPossessionSec.toFixed(0)} s against a plan of ${wanted.toFixed(0)}: slow it down`);
			}
		}
	}
	const scored = (["sweep", "doubleShelf", "highPivot", "wideSweep"] as FormationId[]).map((f) => ({ f, s: formationScore(f, out, scout) }));
	scored.sort((a, b) => b.s - a.s);
	const current = scored.find((x) => x.f === out.formation)?.s ?? 0;
	const best = scored[0]!;
	if (best.f !== out.formation && best.s - current > PROACTIVE_GAP * (1.3 - profile.adaptability / 100) && rng.chance(profile.adaptability / 100)) {
		out.formation = best.f;
		notes.push(`the read favours the ${best.f}: switch`);
	}
	if (game && game.formation !== out.formation) game = { ...game, formation: out.formation };
	return { profile: out, plan: { ...plan, scout, turnsSeen: plan.turnsSeen + 1, notes, ...(game ? { game } : {}) } };
};

/** What a Turn showed the bench, read from resolved state at the interval. */
export interface TurnEvidence {
	wardenOrbitRevs: number;
	/** Mean seconds per possession for each side this Turn; 0 when none. */
	ownPossessionSec: number;
	oppPossessionSec: number;
	ownDefenders: { id: string; slot: SlotId }[];
	oppDefenders: { id: string; slot: SlotId }[];
}

/** Possession lengths the plan's pace maps onto, s: a pace of 1 wants the fast end. */
export const POSSESSION_SLOW_SEC = 30;
export const POSSESSION_FAST_SEC = 16;
