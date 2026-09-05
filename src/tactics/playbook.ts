/**
 * The named plays of TDD section 10.3 as data, and the PlayCall contract the
 * match loop consumes.
 *
 * A play is a formation override, a rush trigger, EV biases over the
 * carrier's action kinds, receiver preferences, and a cost of imposing it.
 * The loop owns movement and resolution; the play only says where people
 * want to be and what the carrier is inclined to do.
 */

import type { SlotId } from "../team/types";
import { ATTACK_VARIANTS, DEFENCE_VARIANTS, SWEEP_ATTACK, SWEEP_DEFENCE, composeFormation, withoutSlot, type Formation } from "./formations";
import type { CoachProfile } from "./coachProfile";

export type ActionKind = "shot1" | "shot2" | "shotTrail" | "pass" | "wallPass" | "dumpToWarden" | "hold" | "carry" | "releaseRecover";

export type AttackPlayId = "meet" | "trail" | "doubleShelf" | "wallAndGo" | "bandSwitchAttack";
export type DefencePlayId = "axisDefence" | "edgeShade" | "spoutPress";
export type PlayId = AttackPlayId | DefencePlayId;

export interface Play {
	id: PlayId;
	side: "attack" | "defend";
	formation: Partial<Formation>;
	evBias: Partial<Record<ActionKind, number>>;
	receiverBias: Partial<Record<SlotId, number>>;
	imposeCost: number;
	risk: number;
	needsSeven: boolean;
}

/** Biases follow mma-sim's EV_BIAS: primary +0.35, secondary +0.16, against -0.20. */
export const PLAYS: Record<PlayId, Play> = {
	meet: {
		id: "meet",
		side: "attack",
		formation: {},
		evBias: { hold: 0.16, shot2: 0.1, pass: 0.1 },
		receiverBias: { S1: 0.3, S2: 0.2, P1: 0.3, P2: 0.3, W: 0.15 },
		imposeCost: 0,
		risk: 0.9,
		needsSeven: false,
	},
	trail: {
		id: "trail",
		side: "attack",
		formation: { S2: { r: 10, offsetDeg: -22, mode: "track" } },
		evBias: { shotTrail: 0.35, shot2: -0.1 },
		receiverBias: { S2: 0.6 },
		imposeCost: 0.05,
		risk: 1.25,
		needsSeven: false,
	},
	doubleShelf: {
		id: "doubleShelf",
		side: "attack",
		formation: ATTACK_VARIANTS.doubleShelf,
		evBias: { shot2: 0.35, shot1: -0.2, dumpToWarden: -0.2 },
		receiverBias: { S1: 0.35, S2: 0.35 },
		imposeCost: 0.1,
		risk: 1.15,
		needsSeven: true,
	},
	wallAndGo: {
		id: "wallAndGo",
		side: "attack",
		formation: { R: { r: 16, offsetDeg: -60, mode: "hold" } },
		evBias: { wallPass: 0.35, carry: 0.16, shot1: -0.1 },
		receiverBias: { R: 0.6 },
		imposeCost: 0.14,
		risk: 1.2,
		needsSeven: true,
	},
	bandSwitchAttack: {
		id: "bandSwitchAttack",
		side: "attack",
		formation: {},
		evBias: { dumpToWarden: 0.16 },
		receiverBias: { W: 0.3 },
		imposeCost: 0.12,
		risk: 1.1,
		needsSeven: false,
	},
	axisDefence: {
		id: "axisDefence",
		side: "defend",
		formation: DEFENCE_VARIANTS.axis,
		evBias: {},
		receiverBias: {},
		imposeCost: 0,
		risk: 1,
		needsSeven: false,
	},
	edgeShade: {
		id: "edgeShade",
		side: "defend",
		formation: DEFENCE_VARIANTS.edgeShade,
		evBias: {},
		receiverBias: {},
		imposeCost: 0.04,
		risk: 1,
		needsSeven: false,
	},
	spoutPress: {
		id: "spoutPress",
		side: "defend",
		formation: DEFENCE_VARIANTS.spoutPress,
		evBias: {},
		receiverBias: {},
		imposeCost: 0.12,
		risk: 1.3,
		needsSeven: true,
	},
};

export const ATTACK_PLAYS: readonly AttackPlayId[] = ["meet", "trail", "doubleShelf", "wallAndGo", "bandSwitchAttack"];
export const DEFENCE_PLAYS: readonly DefencePlayId[] = ["axisDefence", "edgeShade", "spoutPress"];

export interface PlayCall {
	playId: PlayId;
	side: "attack" | "defend";
	targets: Formation;
	/** Seconds before the cone reaches the shelf at which the formation starts to move. */
	rushLeadSec: number;
	evBias: Partial<Record<ActionKind, number>>;
	receiverBias: Partial<Record<SlotId, number>>;
	riskPosture: number;
	/** How tightly the Warden holds the axis, 0..1. */
	ownAxis: number;
	/** Suppress contests inside the cone, 0..1. */
	foulDiscipline: number;
	/** Concede the shot to win the Spout. */
	spoutPress: boolean;
}

export const rushLeadFor = (tempo: number): number => 18 + (8 - 18) * tempo;

export const buildPlayCall = (playId: PlayId, profile: CoachProfile, playersOnPitch: number): PlayCall => {
	const play = PLAYS[playId];
	const base = play.side === "attack" ? composeFormation(SWEEP_ATTACK, ATTACK_VARIANTS[profile.formation]) : SWEEP_DEFENCE;
	let targets = composeFormation(base, play.formation);
	if (playersOnPitch < 7) targets = withoutSlot(targets, profile.sixDrop);
	return {
		playId,
		side: play.side,
		targets,
		rushLeadSec: rushLeadFor(profile.tempo),
		evBias: play.evBias,
		receiverBias: play.receiverBias,
		riskPosture: play.risk,
		ownAxis: profile.ownAxis,
		foulDiscipline: profile.foulDiscipline,
		spoutPress: playId === "spoutPress",
	};
};
