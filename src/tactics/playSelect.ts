/**
 * Play selection at a possession start.
 *
 * Weighted pick over the eligible plays: coaching identity times the
 * situation (score, time, bodies on the pitch, Warden load) times the
 * in-match bandit, discounted by the play's impose cost. Draws on its own
 * fork so tactics never reshuffle the physics stream.
 */

import type { Rng } from "../rng/Rng";
import type { CoachProfile } from "./coachProfile";
import { oppEdgeRatio, oppShelfShare, oppSpoutPressRate, playBandit, type MatchIntel } from "./intel";
import { ATTACK_PLAYS, DEFENCE_PLAYS, PLAYS, type AttackPlayId, type DefencePlayId, type PlayId } from "./playbook";

export interface Situation {
	turn: number;
	secondsLeftTurn: number;
	secondsLeftMatch: number;
	/** Own points minus opponent points. */
	margin: number;
	ownPlayers: number;
	oppPlayers: number;
	wardenOrbitLoadRevs: number;
	wardenFatigue: number;
	sudden: boolean;
}

const profileWeight = (play: PlayId, p: CoachProfile): number => {
	switch (play) {
		case "meet":
			return 1;
		case "trail":
			return p.trailBias;
		case "doubleShelf":
			return p.twoPointBias * p.shelfEmphasis * (p.formation === "doubleShelf" ? 1.6 : 1);
		case "wallAndGo":
			return p.wallAndGo;
		case "bandSwitchAttack":
			return p.bandSwitch.eager ? 0.4 : 0;
		case "axisDefence":
			return p.ownAxis;
		case "edgeShade":
			return p.shadeLead;
		case "spoutPress":
			return p.spoutPress;
	}
};

const situationFactor = (play: PlayId, p: CoachProfile, s: Situation, intel?: MatchIntel): number => {
	let f = 1;
	const late = s.secondsLeftMatch < 240;
	if (late && s.margin <= -3) {
		if (play === "doubleShelf") f *= 1.8;
		if (play === "trail") f *= 1.3;
		if (play === "meet") f *= 0.6;
	}
	if (late && s.margin >= 3) {
		if (play === "meet") f *= 1.7;
		if (play === "doubleShelf") f *= 0.4;
		if (play === "spoutPress") f *= 0.5;
	}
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

const pick = <T extends PlayId>(ids: readonly T[], p: CoachProfile, s: Situation, rng: Rng, intel?: MatchIntel): T => {
	const weights = ids.map((id) => {
		const w = profileWeight(id, p) * situationFactor(id, p, s, intel) * playBandit(intel, id) * Math.exp(-PLAYS[id].imposeCost / 0.25);
		return Number.isFinite(w) && w > 0 ? w : 0;
	});
	if (weights.every((w) => w === 0)) return ids[0]!;
	return rng.weightedPick(ids, weights);
};

export const chooseAttackPlay = (p: CoachProfile, s: Situation, rng: Rng, intel?: MatchIntel): AttackPlayId =>
	pick(ATTACK_PLAYS, p, s, rng, intel);

export const chooseDefencePlay = (p: CoachProfile, s: Situation, rng: Rng, intel?: MatchIntel): DefencePlayId =>
	pick(DEFENCE_PLAYS, p, s, rng, intel);
