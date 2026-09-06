/**
 * Play selection at a possession start.
 *
 * Before this revision the situation was a table of cliffs: 240 seconds
 * left and three points down flipped the weights, and nothing in between
 * moved. Now the situation is continuous. A NEED curve (points required per
 * possession left) leans the attack toward or away from the two-point plays;
 * a coach's risk appetite prices the variance of each play; the defence
 * counters the opponent's observed opening shapes; an unsampled play earns
 * a shrinking exploration bonus; and a run against is settled by a
 * disciplined coach. Every factor is 1 at margin zero with a full clock, at
 * neutral leans and with no evidence, so the baseline mix is unchanged
 * where nothing is happening. Draws stay on their own fork.
 */

import type { Rng } from "../rng/Rng";
import type { CoachProfile } from "./coachProfile";
import { concededBandit, oppEdgeRatio, oppPlayShare, oppShelfShare, oppSpoutPressRate, ownPossessionsSeen, playBandit, type MatchIntel } from "./intel";
import { ATTACK_PLAYS, DEFENCE_PLAYS, PLAYS, type AttackPlayId, type DefencePlayId, type PlayId } from "./playbook";

export interface Situation {
	turn: number;
	secondsLeftTurn: number;
	secondsLeftMatch: number;
	/** Own points minus opponent points. */
	margin: number;
	/** Possessions this side can expect before the end of the match. */
	possessionsLeft: number;
	ownPlayers: number;
	oppPlayers: number;
	wardenOrbitLoadRevs: number;
	wardenFatigue: number;
	sudden: boolean;
	/** Opponent points since this side last scored. */
	unansweredAgainst: number;
	/** The opponent's hottest shooter on the pitch, 0..1. */
	oppHot: number;
	/** Players on one major on each side; absent is none. */
	ownInFoulTrouble?: number;
	oppInFoulTrouble?: number;
	/** Windows this possession has already let pass; absent is none. */
	windowsSeen?: number;
}

/** Lift on the Cinder plays per opposing defender on one major, and the drop in the press per own. */
export const FOUL_TROUBLE_PLAY_GAIN = 0.15;

// --- Knobs ----------------------------------------------------------------------
/** Points per possession at which the need curve saturates. */
export const NEED_SATURATION = 1.0;
/** Clock share below which the need curve reaches full strength. */
export const NEED_CLOCK_SHARE = 0.4;
/** Multiplicative swing of the two-point plays at full need. */
export const NEED_TWOS_GAIN = 1.2;
/** Multiplicative swing of the settle play at full lead. */
export const NEED_MEET_GAIN = 0.9;
/** Exponent gain on a play's variance from the coach's risk lean. */
export const RISK_PLAY_GAIN = 1.6;
/** A run against this long starts the settle response. */
export const SETTLE_RUN = 4;
/** Full settle strength at this run. */
export const SETTLE_RUN_FULL = 8;
/** Bonus for a play with no evidence yet, at full adaptability. */
export const EXPLORE_BONUS = 0.25;
/** Exploration fades over this many own possessions. */
export const EXPLORE_HORIZON = 12;
/** Counter gain: a defence set's weight per unit of the opponent's share of the plays it beats. */
export const COUNTER_GAIN = 1.2;

/** Which attack plays each defence set beats, and how well (10.3, 10.4). */
export const COUNTERS: Record<DefencePlayId, Partial<Record<AttackPlayId, number>>> = {
	/** Owning the axis takes the centre and the early flat shot the trail needs. */
	axisDefence: { trail: 0.8, meet: 0.3 },
	/** Shading the lead covers the leading-edge shooter and the runner's arrival. */
	edgeShade: { meet: 0.6, wallAndGo: 0.8, doubleShelf: 0.4 },
	/** A team that gives up its anchor for a second shooter loses the Spout to a press. */
	spoutPress: { doubleShelf: 1.0, bandSwitchAttack: 0.5 },
};

const profileWeight = (play: PlayId, p: CoachProfile): number => {
	let w: number;
	switch (play) {
		case "meet":
			w = 1;
			break;
		case "trail":
			w = p.trailBias;
			break;
		case "doubleShelf":
			w = p.twoPointBias * p.shelfEmphasis * (p.formation === "doubleShelf" ? 1.6 : 1);
			break;
		case "wallAndGo":
			w = p.wallAndGo;
			break;
		case "bandSwitchAttack":
			w = p.bandSwitch.eager ? 0.4 : 0;
			break;
		case "axisDefence":
			w = p.ownAxis;
			break;
		case "edgeShade":
			w = p.shadeLead;
			break;
		case "spoutPress":
			w = p.spoutPress;
			break;
	}
	return w * (p.playbook?.[play] ?? 1);
};

/** Signed need in [-1, 1]: positive when points are required, negative when a lead is being protected. */
export const needOf = (s: Situation): number => {
	const perPossession = -s.margin / Math.max(1, s.possessionsLeft);
	const strength = Math.max(-1, Math.min(1, perPossession / NEED_SATURATION));
	const total = 45 * 60;
	const clockShare = Math.max(0, Math.min(1, s.secondsLeftMatch / total));
	const urgency = clockShare >= NEED_CLOCK_SHARE ? (1 - clockShare) / (1 - NEED_CLOCK_SHARE) * 0.5 : 0.5 + 0.5 * (1 - clockShare / NEED_CLOCK_SHARE);
	return strength * urgency || 0;
};

const needFactor = (play: PlayId, need: number): number => {
	if (need > 0) {
		switch (play) {
			case "doubleShelf":
				return 1 + NEED_TWOS_GAIN * need;
			case "trail":
				return 1 + 0.5 * NEED_TWOS_GAIN * need;
			case "spoutPress":
				return 1 + 0.6 * need;
			case "meet":
				return 1 - 0.5 * need;
			default:
				return 1;
		}
	}
	const lead = -need;
	switch (play) {
		case "meet":
			return 1 + NEED_MEET_GAIN * lead;
		case "doubleShelf":
			return 1 - 0.7 * lead;
		case "wallAndGo":
			return 1 - 0.3 * lead;
		case "spoutPress":
			return 1 - 0.5 * lead;
		case "axisDefence":
			return 1 + 0.3 * lead;
		default:
			return 1;
	}
};

const riskFactor = (play: PlayId, p: CoachProfile): number => {
	const lean = (p.risk ?? 0.5) - 0.5;
	if (lean === 0) return 1;
	return Math.exp((PLAYS[play].risk - 1) * lean * RISK_PLAY_GAIN);
};

const settleFactor = (play: PlayId, p: CoachProfile, s: Situation): number => {
	if (s.unansweredAgainst < SETTLE_RUN) return 1;
	const run = Math.min(1, (s.unansweredAgainst - SETTLE_RUN + 1) / (SETTLE_RUN_FULL - SETTLE_RUN + 1));
	const settle = run * (p.settle ?? 0.5) * 2;
	if (play === "meet" || play === "axisDefence") return 1 + 0.4 * settle;
	if (PLAYS[play].risk > 1.1) return 1 - 0.3 * settle;
	return 1;
};

const situationFactor = (play: PlayId, p: CoachProfile, s: Situation, intel?: MatchIntel): number => {
	let f = needFactor(play, needOf(s));
	if (s.sudden) {
		if (play === "meet") f *= 1.4;
		if (play === "doubleShelf") f *= 0.7;
		if (play === "spoutPress") f *= 1.5;
	}
	if (s.ownPlayers < 7) {
		if (PLAYS[play].needsSeven) f = 0;
		if (play === "meet") f *= 1.3;
	}
	if (s.oppPlayers < 7) {
		if (play === "spoutPress") f *= 1.4;
		if (play === "doubleShelf") f *= 1.2;
	}
	if (s.wardenOrbitLoadRevs >= p.bandSwitch.orbitLoadTrigger || s.wardenFatigue >= p.bandSwitch.fatigueTrigger) {
		if (play === "bandSwitchAttack") f *= 3;
	}
	// A hot opposing shelf shooter pulls the defence to the edge he shoots from.
	if (s.oppHot > 0.3 && play === "edgeShade") f *= 1 + 0.6 * (s.oppHot - 0.3);
	// A formation that has already let a window pass plays the simple thing on the next one.
	if ((s.windowsSeen ?? 0) >= 1) {
		if (play === "meet") f *= 1.2;
		if (play === "doubleShelf") f *= 0.8;
		if (play === "wallAndGo") f *= 0.9;
	}
	// A defence that cannot afford to contest inside invites the Cinder plays; a side in trouble presses less.
	const oppTrouble = s.oppInFoulTrouble ?? 0;
	if (oppTrouble > 0 && (play === "meet" || play === "trail")) f *= 1 + FOUL_TROUBLE_PLAY_GAIN * oppTrouble;
	const ownTrouble = s.ownInFoulTrouble ?? 0;
	if (ownTrouble > 0 && play === "spoutPress") f *= Math.max(0.3, 1 - FOUL_TROUBLE_PLAY_GAIN * ownTrouble);
	if (intel) {
		if (oppSpoutPressRate(intel) > 0.4) {
			if (play === "doubleShelf") f *= 0.5;
			if (play === "meet") f *= 1.2;
		}
		if (oppEdgeRatio(intel) > 1.5 && play === "edgeShade") f *= 1.5;
		const shelf = oppShelfShare(intel);
		if (shelf > 0.6 && play === "edgeShade") f *= 1.3;
		if (shelf <= 0.6 && play === "axisDefence") f *= 1.3;
	}
	return f;
};

/** The defence's read of the opponent's opening shapes, against the counter table. */
const counterFactor = (play: PlayId, intel?: MatchIntel): number => {
	const table = COUNTERS[play as DefencePlayId];
	if (!table || !intel) return 1;
	let gain = 0;
	for (const [atk, strength] of Object.entries(table) as [AttackPlayId, number][]) {
		const share = oppPlayShare(intel, atk);
		if (share === null) return 1;
		// A play seen at its neutral share (one fifth of the book) is no evidence either way.
		gain += strength * (share - 1 / ATTACK_PLAYS.length);
	}
	return Math.max(0.5, 1 + COUNTER_GAIN * gain);
};

const exploreFactor = (play: PlayId, p: CoachProfile, intel?: MatchIntel): number => {
	if (!intel) return 1;
	const seen = ownPossessionsSeen(intel);
	if (seen >= EXPLORE_HORIZON) return 1;
	const t = intel.ownPpr.get(play);
	if (t && t.poss > 0) return 1;
	return 1 + EXPLORE_BONUS * (p.adaptability / 100) * (1 - seen / EXPLORE_HORIZON);
};

const pick = <T extends PlayId>(ids: readonly T[], p: CoachProfile, s: Situation, rng: Rng, intel?: MatchIntel): T => {
	const weights = ids.map((id) => {
		const bandit = PLAYS[id].side === "attack" ? playBandit(intel, id) : concededBandit(intel, id);
		const w =
			profileWeight(id, p) *
			situationFactor(id, p, s, intel) *
			riskFactor(id, p) *
			settleFactor(id, p, s) *
			counterFactor(id, intel) *
			exploreFactor(id, p, intel) *
			bandit *
			Math.exp(-PLAYS[id].imposeCost / 0.25);
		return Number.isFinite(w) && w > 0 ? w : 0;
	});
	if (weights.every((w) => w === 0)) return ids[0]!;
	return rng.weightedPick(ids, weights);
};

export const chooseAttackPlay = (p: CoachProfile, s: Situation, rng: Rng, intel?: MatchIntel): AttackPlayId =>
	pick(ATTACK_PLAYS, p, s, rng, intel);

export const chooseDefencePlay = (p: CoachProfile, s: Situation, rng: Rng, intel?: MatchIntel): DefencePlayId =>
	pick(DEFENCE_PLAYS, p, s, rng, intel);
