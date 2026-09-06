/**
 * In-match intelligence: the rolling memory basketball's gameIntel.ts showed
 * is the keystone of adaptivity. Deterministic and RNG-free: it only changes
 * the WEIGHTS other draws use. Presence-gated: absent, every consumer treats
 * the bandit as 1 and the tendencies as neutral.
 *
 * The hot hand is a defensive fact only: the defence reads it to mark, the
 * offence never feeds it, so a hot night cannot decouple outcome from talent.
 */

import { PPR_ANCHOR } from "../engine/positional/constants";
import type { AttackPlayId, DefencePlayId, PlayId } from "./playbook";

export interface Tally {
	pts: number;
	poss: number;
}

export interface MatchIntel {
	ownPpr: Map<PlayId, Tally>;
	oppShots: { leading: number; trailing: number; shelf: number; pivot: number; warden: number };
	oppSpoutPress: { pressed: number; scores: number };
	/** Points conceded per possession while THIS team ran each defence set. */
	oppConcededByPlay: Map<PlayId, Tally>;
	/** How often the opponent has opened with each attack play: the shape the defence can read. */
	oppPlays: Map<PlayId, number>;
	hot: Map<string, number>;
	/** Each opposing shooter's shots by edge: the tendency the Warden shades against. */
	edge: Map<string, { leading: number; trailing: number }>;
	/** How often each opposing defender has been beaten (a completed pass to his mark in the cone, or a score by his mark). */
	beaten: Map<string, number>;
}

/** A prior carried in from outside the match (the league's head-to-head memory), shrunk to `weight` pseudo-possessions. */
export interface IntelPrior {
	ppr: Partial<Record<AttackPlayId, Tally>>;
	conceded: Partial<Record<DefencePlayId, Tally>>;
	weight: number;
}

export const BANDIT_GAIN = 0.35;
export const BANDIT_SHRINK_K = 4;
export const BANDIT_CLAMP = 1.3;
export const HOT_ALPHA = 0.3;

export const createMatchIntel = (prior?: IntelPrior): MatchIntel => {
	const intel: MatchIntel = {
		ownPpr: new Map(),
		oppShots: { leading: 0, trailing: 0, shelf: 0, pivot: 0, warden: 0 },
		oppSpoutPress: { pressed: 0, scores: 0 },
		oppConcededByPlay: new Map(),
		oppPlays: new Map(),
		hot: new Map(),
		edge: new Map(),
		beaten: new Map(),
	};
	if (prior && prior.weight > 0) {
		const seed = (into: Map<PlayId, Tally>, from: Partial<Record<PlayId, Tally>>): void => {
			for (const [id, t] of Object.entries(from) as [PlayId, Tally][]) {
				if (t.poss <= 0) continue;
				into.set(id, { pts: (t.pts / t.poss) * prior.weight, poss: prior.weight });
			}
		};
		seed(intel.ownPpr, prior.ppr);
		seed(intel.oppConcededByPlay, prior.conceded);
	}
	return intel;
};

/** Shots by edge before a shooter's tendency is read. */
export const TENDENCY_MIN_SHOTS = 4;

/** Leading-minus-trailing share of a shooter's shots, in [-1, 1]; 0 until the sample is real. */
export const shooterTendency = (intel: MatchIntel | undefined, playerId: string): number => {
	const e = intel?.edge.get(playerId);
	if (!e) return 0;
	const n = e.leading + e.trailing;
	if (n < TENDENCY_MIN_SHOTS) return 0;
	return (e.leading - e.trailing) / n;
};

export const recordBeaten = (intel: MatchIntel, defenderId: string): void => {
	intel.beaten.set(defenderId, (intel.beaten.get(defenderId) ?? 0) + 1);
};

/** The most-beaten of `ids`, ties by id; null when nobody has been beaten. */
export const mostBeaten = (intel: MatchIntel | undefined, ids: readonly string[]): { id: string | null; beaten: number } => {
	let best: { id: string | null; beaten: number } = { id: null, beaten: 0 };
	if (!intel) return best;
	for (const id of [...ids].sort()) {
		const b = intel.beaten.get(id) ?? 0;
		if (b > best.beaten) best = { id, beaten: b };
	}
	return best;
};

/** The defence reads the attack's opening shape once the formation moves; a read of resolved state. */
export const recordOppPlay = (intel: MatchIntel, play: PlayId): void => {
	intel.oppPlays.set(play, (intel.oppPlays.get(play) ?? 0) + 1);
};

export const OPP_PLAY_MIN_SAMPLE = 4;

/** Share of the opponent's possessions opened with `play`; neutral until the sample is real. */
export const oppPlayShare = (intel: MatchIntel | undefined, play: PlayId): number | null => {
	if (!intel) return null;
	let n = 0;
	for (const v of intel.oppPlays.values()) n += v;
	if (n < OPP_PLAY_MIN_SAMPLE) return null;
	return (intel.oppPlays.get(play) ?? 0) / n;
};

/** Points per possession this team has conceded while running `play` on defence, shrunk toward the anchor. */
export const concededBandit = (intel: MatchIntel | undefined, play: PlayId): number => {
	if (!intel) return 1;
	const t = intel.oppConcededByPlay.get(play);
	if (!t || t.poss === 0) return 1;
	const shrink = t.poss / (t.poss + BANDIT_SHRINK_K);
	const ppr = t.pts / t.poss;
	// Conceding less than the anchor makes the set more attractive.
	const m = 1 - BANDIT_GAIN * shrink * (ppr - PPR_ANCHOR);
	return Math.max(1 / BANDIT_CLAMP, Math.min(BANDIT_CLAMP, m));
};

/** The opponent's hottest hand on the pitch, 0 when nobody is hot. */
export const hottest = (intel: MatchIntel | undefined, ids: readonly string[]): { id: string | null; heat: number } => {
	let best: { id: string | null; heat: number } = { id: null, heat: 0 };
	if (!intel) return best;
	for (const id of ids) {
		const h = intel.hot.get(id) ?? 0;
		if (h > best.heat) best = { id, heat: h };
	}
	return best;
};

/** Possessions this team has opened; the exploration bonus decays with it. */
export const ownPossessionsSeen = (intel: MatchIntel | undefined): number => {
	if (!intel) return 0;
	let n = 0;
	for (const t of intel.ownPpr.values()) n += t.poss;
	return n;
};

export const recordPossession = (intel: MatchIntel, play: PlayId, pts: number): void => {
	const t = intel.ownPpr.get(play) ?? { pts: 0, poss: 0 };
	t.pts += pts;
	t.poss += 1;
	intel.ownPpr.set(play, t);
};

export const recordConceded = (intel: MatchIntel, play: PlayId, pts: number): void => {
	const t = intel.oppConcededByPlay.get(play) ?? { pts: 0, poss: 0 };
	t.pts += pts;
	t.poss += 1;
	intel.oppConcededByPlay.set(play, t);
};

export const recordOppShot = (intel: MatchIntel, offsetDeg: number, radiusM: number, shooterId: string): void => {
	if (offsetDeg >= 0) intel.oppShots.leading += 1;
	else intel.oppShots.trailing += 1;
	const e = intel.edge.get(shooterId) ?? { leading: 0, trailing: 0 };
	if (offsetDeg >= 0) e.leading += 1;
	else e.trailing += 1;
	intel.edge.set(shooterId, e);
	if (radiusM <= 3) intel.oppShots.warden += 1;
	else if (radiusM <= 8) intel.oppShots.pivot += 1;
	else intel.oppShots.shelf += 1;
};

export const recordOppSpout = (intel: MatchIntel, pressed: boolean): void => {
	intel.oppSpoutPress.scores += 1;
	if (pressed) intel.oppSpoutPress.pressed += 1;
};

export const recordShotResult = (intel: MatchIntel, playerId: string, made: boolean): void => {
	const prev = intel.hot.get(playerId) ?? 0;
	intel.hot.set(playerId, prev * (1 - HOT_ALPHA) + (made ? 1 : -1) * HOT_ALPHA);
};

/** Shrunk multiplier on a play's weight from its own observed points per possession. */
export const playBandit = (intel: MatchIntel | undefined, play: PlayId): number => {
	if (!intel) return 1;
	const t = intel.ownPpr.get(play);
	if (!t || t.poss === 0) return 1;
	const shrink = t.poss / (t.poss + BANDIT_SHRINK_K);
	const ppr = t.pts / t.poss;
	const m = 1 + BANDIT_GAIN * shrink * (ppr - PPR_ANCHOR);
	return Math.max(1 / BANDIT_CLAMP, Math.min(BANDIT_CLAMP, m));
};

export const oppEdgeRatio = (intel: MatchIntel | undefined): number => {
	if (!intel) return 1;
	const { leading, trailing } = intel.oppShots;
	if (leading + trailing < 4) return 1;
	return leading / Math.max(1, trailing);
};

export const oppShelfShare = (intel: MatchIntel | undefined): number => {
	if (!intel) return 0.5;
	const { shelf, pivot, warden } = intel.oppShots;
	const n = shelf + pivot + warden;
	return n < 4 ? 0.5 : shelf / n;
};

export const oppSpoutPressRate = (intel: MatchIntel | undefined): number => {
	if (!intel) return 0;
	const { pressed, scores } = intel.oppSpoutPress;
	return scores < 3 ? 0 : pressed / scores;
};

export const hotHand = (intel: MatchIntel | undefined, playerId: string): number => intel?.hot.get(playerId) ?? 0;
