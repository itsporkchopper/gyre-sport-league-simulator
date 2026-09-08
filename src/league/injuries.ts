/**
 * Injuries at league level.
 *
 * The engine emits no injury events and returns no player condition, so
 * absence has to be rolled from what the match did record: seconds of
 * exposure and the robustness composite. A knock is played through as a
 * multiplicative composite penalty (the seam's `MatchModifiers`); a minor or
 * major injury is matches out. Absence ticks down once per club fixture the
 * player misses, so a saved league mid-injury resumes exactly.
 *
 * Three things the first model did not know. It did not know how old the
 * player was, so a 35-year-old and a 22-year-old with the same robustness
 * broke down equally often. It carried nothing from one injury to the next, so
 * a player who had missed half of last season was as sound as one who had
 * never been hurt. And every injury dragged the same three composites down by
 * the same amount, so a hand and a hamstring were one event under two names --
 * and the name was not recorded either way.
 *
 * All three are presence-gated on `InjuryContext`: a context carrying only
 * `robustness` reproduces the old hazard to the bit.
 */

import type { Rng } from "../rng/Rng";
import type { PlayerStatLine } from "../stats/types";
import {
	FULL_MATCH_SEC,
	INJURY_AGE_GAIN,
	INJURY_AGE_KNEE,
	INJURY_FRAGILITY_CAP,
	INJURY_FRAGILITY_CARRY,
	INJURY_FRAGILITY_GAIN,
	INJURY_FRAGILITY_RISK,
	INJURY_SITES,
	type InjurySite,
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
import type { InjurySiteId } from "./constants";

const KINDS: readonly InjuryKind[] = ["knock", "minor", "major"];

/** What the hazard knows about a player beyond the minutes he played. */
export interface InjuryContext {
	robustness: number;
	/** Absent means the age term is off. */
	age?: number;
	/** 0..1; what the body remembers of past injuries. Absent means none. */
	fragility?: number;
}

/**
 * Rate multiplier from age: flat through the twenties, then rising.
 *
 * The knee is `player/age.ts`'s own 28, where athletic attributes start to go,
 * so the two models agree about when a body stops being young.
 */
export const ageRisk = (age: number | undefined): number =>
	age === undefined ? 1 : Math.exp(INJURY_AGE_GAIN * Math.max(0, age - INJURY_AGE_KNEE));

/** Rate multiplier from what the body remembers. */
export const fragilityRisk = (fragility: number | undefined): number =>
	1 + INJURY_FRAGILITY_RISK * Math.max(0, Math.min(INJURY_FRAGILITY_CAP, fragility ?? 0));

export const injuryProbability = (secondsPlayed: number, ctx: InjuryContext): number => {
	const exposure = Math.max(0, Math.min(1.5, secondsPlayed / FULL_MATCH_SEC));
	return (
		INJURY_BASE_PER_MATCH *
		exposure *
		Math.exp(-INJURY_ROBUSTNESS_GAIN * ((ctx.robustness - 50) / 50)) *
		ageRisk(ctx.age) *
		fragilityRisk(ctx.fragility)
	);
};

/**
 * Where the injury happened, and how badly.
 *
 * The site is drawn first because it shapes the severity: an ankle usually
 * plays through, a knee usually does not.
 *
 * A site table skews the severity mix by construction -- the authored
 * multipliers do not have to average to one, and they do not. Left alone they
 * moved the league's minor-injury rate a third of the way up, which is not
 * what a site table is for: sites decide WHERE the league loses players, not
 * how many. `SEVERITY_NORM` is a per-kind factor, solved once at load by
 * proportional fitting, that makes the marginal mix over all sites reproduce
 * `INJURY_SEVERITY` exactly. The authored table therefore stays readable as a
 * statement of relative intent, and `injuries.test.ts` holds the marginal.
 */
export const drawSite = (rng: Rng): InjurySite => rng.weightedPick(INJURY_SITES, INJURY_SITES.map((x) => x.weight));

/** The mix a site would produce for a given per-kind normalisation. */
const marginalMix = (norm: Record<InjuryKind, number>): Record<InjuryKind, number> => {
	const out = { knock: 0, minor: 0, major: 0 } as Record<InjuryKind, number>;
	for (const site of INJURY_SITES) {
		const w = KINDS.map((k) => INJURY_SEVERITY[k] * site.severity[k] * norm[k]);
		const total = w.reduce((a, b) => a + b, 0);
		KINDS.forEach((k, i) => {
			out[k] += site.weight * (w[i]! / total);
		});
	}
	const sum = KINDS.reduce((a, k) => a + out[k], 0);
	for (const k of KINDS) out[k] /= sum;
	return out;
};

/** Proportional fitting: 40 passes is far more than this three-way system needs. */
const solveSeverityNorm = (): Record<InjuryKind, number> => {
	const norm = { knock: 1, minor: 1, major: 1 } as Record<InjuryKind, number>;
	for (let i = 0; i < 40; i++) {
		const mix = marginalMix(norm);
		for (const k of KINDS) norm[k] *= INJURY_SEVERITY[k] / Math.max(1e-12, mix[k]);
	}
	return norm;
};

export const SEVERITY_NORM: Readonly<Record<InjuryKind, number>> = solveSeverityNorm();

/** The marginal kind mix the site table actually produces; should equal `INJURY_SEVERITY`. */
export const marginalSeverity = (): Record<InjuryKind, number> => marginalMix(SEVERITY_NORM);

export const drawKind = (rng: Rng, site: InjurySite): InjuryKind =>
	rng.weightedPick(KINDS, KINDS.map((k) => INJURY_SEVERITY[k] * site.severity[k] * SEVERITY_NORM[k]));

export interface InjuryRoll {
	playerId: string;
	injury: Injury;
}

/** One draw sequence per fixture, in stat-line order, so the fork is stable. */
export const rollInjuries = (
	rng: Rng,
	lines: readonly PlayerStatLine[],
	contextOf: (playerId: string) => InjuryContext,
	season: number,
	fixtureId: string,
): InjuryRoll[] => {
	const out: InjuryRoll[] = [];
	for (const line of lines) {
		if (line.secondsPlayed <= 0) continue;
		const p = injuryProbability(line.secondsPlayed, contextOf(line.playerId));
		if (!rng.chance(p)) continue;
		const site = drawSite(rng);
		const kind = drawKind(rng, site);
		let injury: Injury;
		if (kind === "knock") {
			const knocks: Injury["knocks"] = {};
			for (const k of site.knocks) knocks[k] = KNOCK_MULT;
			injury = { kind, matchesOut: 0, knocks, site: site.id, season, fixtureId };
		} else {
			const [lo, hi] = kind === "minor" ? INJURY_MINOR_MATCHES : INJURY_MAJOR_MATCHES;
			injury = { kind, matchesOut: rng.int(lo, hi), site: site.id, season, fixtureId };
		}
		out.push({ playerId: line.playerId, injury });
	}
	return out;
};

/** What an injury adds to the body's memory. */
export const addFragility = (career: PlayerCareer, kind: InjuryKind): void => {
	career.fragility = Math.min(INJURY_FRAGILITY_CAP, (career.fragility ?? 0) + INJURY_FRAGILITY_GAIN[kind]);
};

/** A new injury replaces a lighter one; knocks stack to the lower multiplier. */
export const applyInjury = (career: PlayerCareer, injury: Injury): void => {
	const current = career.injury;
	if (!current) {
		career.injury = injury;
		return;
	}
	// The heavier of the two decides what the injury is CALLED and where it is,
	// so a knee that keeps a player out six weeks is not relabelled a wrist by
	// the knock he picks up on his way off.
	const heavier = injury.matchesOut >= current.matchesOut ? injury : current;
	const merged: Injury = {
		kind: heavier.kind,
		matchesOut: Math.max(current.matchesOut, injury.matchesOut),
		season: injury.season,
		fixtureId: injury.fixtureId,
	};
	if (heavier.site) merged.site = heavier.site;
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
	// A summer heals bodies but does not make them new: fragility decays, it
	// does not reset, which is what makes a player with a history a risk for
	// the rest of his career rather than only for the rest of the season.
	if (career.fragility !== undefined) {
		const next = Math.round(career.fragility * INJURY_FRAGILITY_CARRY * 1000) / 1000;
		if (next <= 0.001) delete career.fragility;
		else career.fragility = next;
	}
	if (!career.injury) return;
	career.injury.matchesOut = Math.max(0, career.injury.matchesOut - OFFSEASON_RECOVERY_MATCHES);
	delete career.injury.knocks;
	if (career.injury.matchesOut === 0) delete career.injury;
	delete career.suspension;
};

const SITE_LABEL: Record<InjurySiteId, string> = Object.fromEntries(INJURY_SITES.map((s) => [s.id, s.label])) as Record<InjurySiteId, string>;

/**
 * How an injury reads in a news line: "a knee knock", "an ankle injury".
 *
 * The feed used to say "picked up a knock" and "out 6 with a major injury",
 * which told a reader nothing about what had happened or what it would cost.
 * An injury with no site (restored from a save written before sites existed)
 * falls back to the old wording rather than inventing a body part.
 */
export const injuryPhrase = (injury: Injury): string => {
	const site = injury.site ? SITE_LABEL[injury.site] : undefined;
	const noun = injury.kind === "knock" ? "knock" : `${injury.kind} injury`;
	if (!site) return `a ${noun}`;
	return `${"aeiou".includes(site[0]!) ? "an" : "a"} ${site} ${noun}`;
};
