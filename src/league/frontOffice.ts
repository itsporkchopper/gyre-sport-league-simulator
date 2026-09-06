/**
 * The front office: a club's persistent roster-building identity.
 *
 * Before this module every CPU club was the same club: one club-independent
 * value, one "weakest slot", no memory of its own record. A `FrontOffice`
 * carries leans (ambition, risk, youth, loyalty, scouting, spend) drawn
 * once on the club's fork, and a WINDOW (contend, retool, rebuild) derived
 * RNG-free each offseason from the roster's strength rank, its core age,
 * the last finishes and the owner's ambition, with hysteresis so a club does
 * not flip its plan on one bad month. The window sets the HORIZON every
 * valuation looks at. The neutral front office (absent) has horizon zero and
 * reproduces the pre-identity policy.
 */

import type { Rng } from "../rng/Rng";
import { teamStrength } from "../team/strength";
import { SLOT_IDS } from "../team/types";
import {
	CORE_AGE_PENALTY,
	CORE_AGE_START,
	HORIZON_BY_WINDOW,
	WINDOW_CONTEND_AT,
	WINDOW_MIN_SEASONS,
	WINDOW_REBUILD_AT,
	WINDOW_UNAMBIGUOUS,
} from "./constants";
import { teamOf } from "./roster";
import type { FrontOffice, LeagueState, Window } from "./types";

/**
 * The stand-in for a club with no front office.
 *
 * Note that it is NOT the same neutral as an absent one everywhere: `horizonOf`
 * is given the raw `frontOffice` field, so absent means horizon zero (today
 * only, the pre-identity policy), while this object's "retool" window means
 * horizon two. Every club minted by `createLeague` has a real front office, so
 * the two only diverge for a hand-built state.
 */
export const NEUTRAL_FRONT_OFFICE: FrontOffice = { ambition: 0.5, risk: 0.5, youth: 0.5, loyalty: 0.5, scouting: 0.5, spend: 0.5, window: "retool", windowSince: 0 };

export const frontOfficeOf = (state: LeagueState, teamId: string): FrontOffice => state.teams[teamId]?.frontOffice ?? NEUTRAL_FRONT_OFFICE;

/** Seasons ahead the club values a player. Zero for the neutral front office: today only. */
export const horizonOf = (fo: FrontOffice | undefined): number => (fo ? HORIZON_BY_WINDOW[fo.window] : 0);

export const windowOf = (state: LeagueState, teamId: string): Window | undefined => state.teams[teamId]?.frontOffice?.window;

export const generateFrontOffice = (rng: Rng, season: number): FrontOffice => {
	const lean = (label: string): number => Math.round(rng.fork(label).gaussClamped(0.5, 0.18, 0.05, 0.95) * 100) / 100;
	return {
		ambition: lean("ambition"),
		risk: lean("risk"),
		youth: lean("youth"),
		loyalty: lean("loyalty"),
		scouting: lean("scouting"),
		spend: lean("spend"),
		window: "retool",
		windowSince: season,
	};
};

/** Strength rank of every club as a share, 1 for the strongest. RNG-free. */
export const strengthShares = (state: LeagueState): Map<string, number> => {
	const rows = state.teamIds.map((id) => ({ id, s: state.teams[id]!.roster.length >= 7 ? teamStrength(teamOf(state, id)) : 0 }));
	rows.sort((a, b) => b.s - a.s || (a.id < b.id ? -1 : 1));
	const n = Math.max(1, rows.length - 1);
	return new Map(rows.map((r, i) => [r.id, 1 - i / n]));
};

/**
 * Mean age of the starting seven.
 *
 * Not minutes-weighted, despite what this said: the seven are all on targets
 * within a fifth of each other (six starters at STARTER_TARGET_SEC, the Warden
 * at WARDEN_TARGET_SEC), so weighting them moves the number by hundredths and
 * the claim was doing nothing but inviting someone to trust it.
 */
export const coreAge = (state: LeagueState, teamId: string): number => {
	const team = state.teams[teamId]!;
	if (team.roster.length < 7) return 27;
	const t = teamOf(state, teamId);
	const ages = SLOT_IDS.map((s) => state.players[t.depthChart.starters.slots[s]]?.age ?? 27);
	return ages.reduce((a, b) => a + b, 0) / ages.length;
};

/** Composite 0..1 reading of where the club stands. */
export const windowScore = (state: LeagueState, teamId: string, shares = strengthShares(state)): number => {
	const fo = frontOfficeOf(state, teamId);
	const strength = shares.get(teamId) ?? 0.5;
	const history = state.teams[teamId]!.history;
	const n = Math.max(1, state.teamIds.length - 1);
	const recent = history.slice(-2).map((h) => 1 - (h.rank - 1) / n);
	const finish = recent.length > 0 ? recent.reduce((a, b) => a + b, 0) / recent.length : strength;
	const age = coreAge(state, teamId);
	const agePenalty = CORE_AGE_PENALTY * Math.max(0, Math.min(1, (age - CORE_AGE_START) / 6));
	return Math.max(0, Math.min(1, 0.5 * strength + 0.3 * finish + 0.2 * fo.ambition - agePenalty));
};

const windowFor = (score: number): Window => (score >= WINDOW_CONTEND_AT ? "contend" : score <= WINDOW_REBUILD_AT ? "rebuild" : "retool");

/** The window the club should be in now, honouring hysteresis on a young window. RNG-free. */
export const deriveWindow = (state: LeagueState, teamId: string, shares?: Map<string, number>): Window => {
	const fo = state.teams[teamId]?.frontOffice;
	const score = windowScore(state, teamId, shares);
	const next = windowFor(score);
	if (!fo || next === fo.window) return next;
	if (state.season - fo.windowSince >= WINDOW_MIN_SEASONS) return next;
	const margin = next === "contend" ? score - WINDOW_CONTEND_AT : next === "rebuild" ? WINDOW_REBUILD_AT - score : Math.min(score - WINDOW_REBUILD_AT, WINDOW_CONTEND_AT - score);
	return margin >= WINDOW_UNAMBIGUOUS ? next : fo.window;
};

/** Re-derive every club's window; returns the clubs whose window changed. */
export const refreshWindows = (state: LeagueState): { teamId: string; from: Window; to: Window }[] => {
	const shares = strengthShares(state);
	const out: { teamId: string; from: Window; to: Window }[] = [];
	for (const teamId of state.teamIds) {
		const fo = state.teams[teamId]!.frontOffice;
		if (!fo) continue;
		const next = deriveWindow(state, teamId, shares);
		if (next !== fo.window) {
			out.push({ teamId, from: fo.window, to: next });
			fo.window = next;
			fo.windowSince = state.season;
		}
	}
	return out;
};

/** A short, human-readable posture for the observation. */
export const postureOf = (fo: FrontOffice): string => {
	const words: string[] = [];
	words.push(fo.window === "contend" ? "contending now" : fo.window === "rebuild" ? "rebuilding around youth" : "retooling on the fly");
	if (fo.spend >= 0.65) words.push("spends to the cap");
	else if (fo.spend <= 0.35) words.push("keeps the purse tight");
	if (fo.youth >= 0.65) words.push("drafts for upside");
	else if (fo.youth <= 0.35) words.push("buys ready players");
	if (fo.loyalty >= 0.65) words.push("keeps its own");
	if (fo.risk >= 0.65) words.push("gambles on deals");
	else if (fo.risk <= 0.35) words.push("hates a bad deal");
	return words.join(", ");
};
