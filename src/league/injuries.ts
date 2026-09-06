/**
 * Injuries at league level.
 *
 * The engine emits no injury events and returns no player condition, so
 * absence has to be rolled from what the match did record: seconds of
 * exposure and the robustness composite. A knock is played through as a
 * multiplicative composite penalty (the seam's `MatchModifiers`); a minor or
 * major injury is matches out. Absence ticks down once per club fixture the
 * player misses, so a saved league mid-injury resumes exactly.
 */

import type { Rng } from "../rng/Rng";
import type { PlayerStatLine } from "../stats/types";
import {
	FULL_MATCH_SEC,
	INJURY_BASE_PER_MATCH,
	INJURY_MAJOR_MATCHES,
	INJURY_MINOR_MATCHES,
	INJURY_ROBUSTNESS_GAIN,
	INJURY_SEVERITY,
	KNOCK_KEYS,
	KNOCK_MULT,
	KNOCK_RECOVERY_PER_MATCH,
	OFFSEASON_RECOVERY_MATCHES,
} from "./constants";
import type { Injury, InjuryKind, PlayerCareer } from "./types";

const KINDS: readonly InjuryKind[] = ["knock", "minor", "major"];

export const injuryProbability = (secondsPlayed: number, robustness: number): number => {
	const exposure = Math.max(0, Math.min(1.5, secondsPlayed / FULL_MATCH_SEC));
	return INJURY_BASE_PER_MATCH * exposure * Math.exp(-INJURY_ROBUSTNESS_GAIN * ((robustness - 50) / 50));
};

export interface InjuryRoll {
	playerId: string;
	injury: Injury;
}

/** One draw sequence per fixture, in stat-line order, so the fork is stable. */
export const rollInjuries = (
	rng: Rng,
	lines: readonly PlayerStatLine[],
	robustnessOf: (playerId: string) => number,
	season: number,
	fixtureId: string,
): InjuryRoll[] => {
	const out: InjuryRoll[] = [];
	for (const line of lines) {
		if (line.secondsPlayed <= 0) continue;
		const p = injuryProbability(line.secondsPlayed, robustnessOf(line.playerId));
		if (!rng.chance(p)) continue;
		const kind = rng.weightedPick(KINDS, KINDS.map((k) => INJURY_SEVERITY[k]));
		let injury: Injury;
		if (kind === "knock") {
			const knocks: Injury["knocks"] = {};
			for (const k of KNOCK_KEYS) knocks[k] = KNOCK_MULT;
			injury = { kind, matchesOut: 0, knocks, season, fixtureId };
		} else {
			const [lo, hi] = kind === "minor" ? INJURY_MINOR_MATCHES : INJURY_MAJOR_MATCHES;
			injury = { kind, matchesOut: rng.int(lo, hi), season, fixtureId };
		}
		out.push({ playerId: line.playerId, injury });
	}
	return out;
};

/** A new injury replaces a lighter one; knocks stack to the lower multiplier. */
export const applyInjury = (career: PlayerCareer, injury: Injury): void => {
	const current = career.injury;
	if (!current) {
		career.injury = injury;
		return;
	}
	const merged: Injury = {
		kind: injury.matchesOut >= current.matchesOut ? injury.kind : current.kind,
		matchesOut: Math.max(current.matchesOut, injury.matchesOut),
		season: injury.season,
		fixtureId: injury.fixtureId,
	};
	const knocks: NonNullable<Injury["knocks"]> = {};
	let any = false;
	for (const src of [current.knocks, injury.knocks]) {
		if (!src) continue;
		for (const [k, v] of Object.entries(src)) {
			if (v === undefined) continue;
			const key = k as keyof typeof knocks;
			knocks[key] = Math.min(knocks[key] ?? 1, v);
			any = true;
		}
	}
	if (any) merged.knocks = knocks;
	career.injury = merged;
};

/** After a club fixture the player did not appear in. */
export const tickAbsence = (career: PlayerCareer): void => {
	if (career.injury && career.injury.matchesOut > 0) {
		career.injury.matchesOut -= 1;
		if (career.injury.matchesOut === 0 && !career.injury.knocks) delete career.injury;
	}
	if (career.suspension) {
		career.suspension.matchesOut -= 1;
		if (career.suspension.matchesOut <= 0) delete career.suspension;
	}
};

/** After an appearance: knocks heal a little. */
export const recoverKnocks = (career: PlayerCareer): void => {
	const inj = career.injury;
	if (!inj?.knocks) return;
	let healed = true;
	for (const k of Object.keys(inj.knocks) as (keyof NonNullable<Injury["knocks"]>)[]) {
		const v = inj.knocks[k];
		if (v === undefined) continue;
		const next = Math.min(1, v + KNOCK_RECOVERY_PER_MATCH);
		if (next >= 1 - 1e-9) delete inj.knocks[k];
		else {
			inj.knocks[k] = next;
			healed = false;
		}
	}
	if (healed) {
		delete inj.knocks;
		if (inj.matchesOut === 0) delete career.injury;
	}
};

export const offseasonRecovery = (career: PlayerCareer): void => {
	if (!career.injury) return;
	career.injury.matchesOut = Math.max(0, career.injury.matchesOut - OFFSEASON_RECOVERY_MATCHES);
	delete career.injury.knocks;
	if (career.injury.matchesOut === 0) delete career.injury;
	delete career.suspension;
};
