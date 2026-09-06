/**
 * Substitutions (10.1-10.3) and band switches (5.3, 10.3).
 *
 * Both are procedures with a cost in time, not instantaneous swaps. A sub
 * walks to the gate, the incoming player enters only once the outgoing one
 * has both feet outside the coping, and the newcomer runs to the slot from
 * the gate. A band switch waits for the trailing edge, the Warden steps out
 * of the Ring, the bands change hands over a beat, and the newcomer steps
 * in; while the bands are in transit the team has no Warden. Botched
 * procedures are Crowding (5.2, 10.2). Decisions read the coach profile;
 * botch rolls draw on their own forks.
 */

import { centerOf } from "../../attributes/centers";
import { z50 } from "../../attributes/scale";
import type { Rng } from "../../rng/Rng";
import { labels } from "../../rng/labels";
import { roleFit } from "../../team/roles";
import { SLOT_IDS, SLOT_ROLE, type SlotId } from "../../team/types";
import type { EventSink, Side } from "../events";
import { BAND_TIMING_SEC, PROCEDURE_TIMEOUT, REACQUIRE_SEC, REACQUIRE_SWING, REORGANISE_BOTCH_MULT } from "./constants";
import { bearingFromOffset } from "../../geometry/angles";
import { timeUntilOpen } from "../../geometry/window";
import { refreshMarks } from "./marks";
import { startGateTransition } from "./movement";
import { gatePoint, wardenOffset } from "./restarts";
import { dist, isClutch, otherSide, player, polarOf, radiusOf, vecOf, wardenOf, type MatchState, type PlayerLive } from "./state";
import { CLUTCH_MARGIN, CLUTCH_SECONDS } from "./constants";

export const SUB_EVAL_INTERVAL = 10;
export const SUB_FATIGUE_THRESHOLD = 0.55;
export const SUB_BOTCH_BASE = 0.03;
export const BAND_BOTCH_BASE = 0.06;
export const BAND_HANDOFF_SEC = 1.0;
export const BAND_MIN_GAP_SEC = 90;
/** A player who just entered is not swapped straight back out. */
export const SUB_COOLDOWN_SEC = 240;

/** Law 1.4's nominees may come from the bench, but an active sanction still makes them ineligible. */
export const shootoutNominees = (state: MatchState, side: Side): PlayerLive[] => {
	const team = state.teams[side];
	const eligible = team.roster.map(id => player(state, id)).filter(p => !p.dismissed && p.excludedUntilT === null);
	const ordered = team.stillShotOrder.flatMap(id => eligible.find(p => p.id === id) ?? []);
	eligible.sort((a, b) => b.attrs.stillShot - a.attrs.stillShot || (a.id < b.id ? -1 : 1));
	return [...new Map([...ordered, ...eligible].map(p => [p.id, p])).values()].slice(0, 3);
};

export interface RosterHooks {
	/** Called on a botched procedure so the loop can apply the Crowding free pass. */
	onCrowding: (side: Side, offender: PlayerLive) => void;
}

const minutesFraction = (state: MatchState): number => Math.min(1, state.t / (state.rs.turns * state.rs.turnSeconds));

/** How much a hot opposing shelf shooter makes a marker's shadowing count, per unit of heat. */
export const HOT_MATCHUP_GAIN = 0.5;

interface SubContext {
	target: Record<string, number>;
	holderFit: number;
	clutch: boolean;
	closing: string[] | null;
	/** Heat of the shooter this slot would mark, 0 when nobody is hot. */
	markHeat: number;
	foulDiscipline: number;
}

const slotFit = (p: PlayerLive, slot: SlotId, markHeat: number): number => {
	const fit = roleFit(p.attrs, SLOT_ROLE[slot]);
	// A hot opposing shooter turns the shelf slot into a marking job.
	if ((slot === "S1" || slot === "S2") && markHeat > 0) return fit + HOT_MATCHUP_GAIN * markHeat * (p.attrs.shadowing - fit);
	return fit;
};

const priority = (state: MatchState, p: PlayerLive, slot: SlotId, ctx: SubContext): number => {
	const { target, holderFit, clutch, closing } = ctx;
	const debt = (target[p.id] ?? 0) * minutesFraction(state) - p.secsPlayedMatch;
	const fat = p.fatigue > SUB_FATIGUE_THRESHOLD ? -(p.fatigue - SUB_FATIGUE_THRESHOLD) * 900 : 0;
	const fit = (slotFit(p, slot, ctx.markHeat) - holderFit) * 8;
	// Foul trouble: a disciplined bench sits a player on his first major; a loose one rides him.
	const foul = p.foulsMajor === 1 && !clutch ? -800 * (0.5 + ctx.foulDiscipline) : 0;
	const clutchBonus = clutch ? (closing && closing.includes(p.id) ? 5000 : 0) : 0;
	const margin = Math.abs(state.score[0] - state.score[1]);
	const garbage = margin >= 8 && state.turn === state.rs.turns && state.clock < 300 ? (p.onPitch ? -1000 : 1000) : 0;
	return debt + fat + fit + foul + clutchBonus + garbage;
};

/** Advance an in-flight substitution; returns true when it finished this tick. */
const advanceSub = (state: MatchState, sink: EventSink, side: Side, rng: Rng, hooks: RosterHooks): void => {
	const team = state.teams[side];
	const sub = team.sub;
	if (!sub) return;
	const out = player(state, sub.out);
	const inc = player(state, sub.in);
	if (state.elapsedSec - sub.startedT > PROCEDURE_TIMEOUT * 3 && !out.transition && sub.phase === "walking" && out.onPitch) {
		team.sub = null;
		out.mode = "formation";
		return;
	}
	if (sub.phase === "walking") {
		const holding = (state.ball.kind === "held" && state.ball.by === out.id) || (state.ball.kind === "flight" && state.ball.intended === out.id);
		if (holding || out.mode === "carry") {
			if (out.mode === "gate") { out.mode = "formation"; delete out.transition; }
			return;
		}
		if (!out.transition && out.onPitch) startGateTransition(state, out, "leaving");
		if (!out.onPitch && radiusOf(out.pos) >= state.rs.pitchRadiusM + 0.35) {
			// Outgoing has both feet outside the coping.
			team.onPitch = team.onPitch.filter((id) => id !== out.id);
			if (!team.bench.includes(out.id)) team.bench.push(out.id);
			if (out.slot) team.slots[out.slot] = null;
			out.slot = null;
			inc.slot = sub.slot;
			team.slots[sub.slot] = inc.id;
			startGateTransition(state, inc, "entering");
			inc.lastHeading = state.heading;
			sub.phase = "entering";
		}
	}
	if (sub.phase === "entering" && inc.onPitch) {
			team.subsMade += 1;
			team.lastEntryT[inc.id] = state.t;
			sink.emit({ kind: "sub", side, out: out.id, in: inc.id });
			const botchRng = rng.fork(labels.sub(team.teamId, team.subsMade));
			const reorganising = team.possessionIndex < team.reorganisingUntilPossession ? REORGANISE_BOTCH_MULT : 1;
			const p = Math.max(0, SUB_BOTCH_BASE * reorganising * (1 - z50(inc.attrs.discipline, centerOf("discipline"))));
			team.sub = null;
			refreshMarks(state, side);
			refreshMarks(state, otherSide(side));
			if (state.phase !== "interval" && botchRng.chance(p)) hooks.onCrowding(side, inc);
	}
};

const decideSub = (state: MatchState, side: Side): void => {
	const team = state.teams[side];
	if (team.sub || team.band) return;
	if (state.ball.kind === "dead") return;
	const clutch = isClutch(state, CLUTCH_SECONDS, CLUTCH_MARGIN);
	const margin = side === "home" ? state.score[0] - state.score[1] : state.score[1] - state.score[0];
	const closing = team.closingSeven ?? (margin > 0 ? team.closingLeading : team.closingTrailing);
	const opp = state.teams[otherSide(side)];
	const hysteresis = 360 + 480 * team.profile.subTightness;
	const bench = team.bench.map((id) => player(state, id)).filter((p) => !p.dismissed && p.excludedUntilT === null && !p.transition);
	if (bench.length === 0) return;
	let best: { out: PlayerLive; in: PlayerLive; slot: SlotId; gain: number } | null = null;
	for (const slot of SLOT_IDS) {
		if (slot === "W") continue; // Wardens change through a band switch first (5.3).
		const holderId = team.slots[slot];
		if (!holderId) continue;
		const holder = player(state, holderId);
		if (!holder.onPitch || holder.mode === "gate") continue;
		if (state.ball.kind === "held" && state.ball.by === holder.id) continue;
		if (state.t - (team.lastEntryT[holder.id] ?? -1e9) < SUB_COOLDOWN_SEC) continue;
		const markId = slot === "S1" || slot === "S2" ? opp.slots[slot] : null;
		const markHeat = markId && team.intel ? Math.max(0, team.intel.hot.get(markId) ?? 0) : 0;
		const ctx: SubContext = { target: minutesTargets(state, side), holderFit: slotFit(holder, slot, markHeat), clutch, closing, markHeat, foulDiscipline: team.profile.foulDiscipline };
		const holderPri = priority(state, holder, slot, ctx);
		for (const cand of bench) {
			if (cand.fatigue > holder.fatigue + 0.05) continue;
			const candPri = priority(state, cand, slot, ctx);
			const gain = candPri - holderPri;
			if (gain > hysteresis && (!best || gain > best.gain)) best = { out: holder, in: cand, slot, gain };
		}
	}
	if (best) team.sub = { out: best.out.id, in: best.in.id, slot: best.slot, phase: "walking", startedT: state.elapsedSec };
};

/**
 * Minute targets, recomputed when the roster shape they describe changes.
 *
 * These are keyed on who is CURRENTLY a starter and who CURRENTLY wears the
 * band, so they go stale the moment either moves -- and the cache had no
 * invalidation at all, so it snapshotted the kickoff shape and served it for
 * the rest of the match. The Warden's reduced target exists because the Ring is
 * exhausting, so it has to follow the band and not the man who held it at the
 * Spin: after the first switch the retired Warden kept a 58% target while
 * playing out, and the new one carried a 71% target on top of the Ring load.
 * Bands switch about 8.5 times a match, so this was wrong for most of it.
 *
 * `bandsMade` and `subsMade` are monotone per side and are exactly the two
 * events that change the shape, so they are the whole cache key.
 */
const targetsCache = new WeakMap<MatchState, { key: string; value: Record<Side, Record<string, number>> }>();
const shapeKey = (state: MatchState): string =>
	`${state.teams.home.bandsMade}:${state.teams.home.subsMade}:${state.teams.away.bandsMade}:${state.teams.away.subsMade}`;
const minutesTargets = (state: MatchState, side: Side): Record<string, number> => {
	const key = shapeKey(state);
	const hit = targetsCache.get(state);
	let c = hit && hit.key === key ? hit.value : undefined;
	if (!c) {
		c = { home: {}, away: {} };
		for (const s of ["home", "away"] as const) {
			const team = state.teams[s];
			const total = state.rs.turns * state.rs.turnSeconds;
			const starters = new Set(Object.values(team.slots).filter((x): x is string => x !== null));
			const benchN = team.roster.length - starters.size;
			const wardenSec = total * 0.58;
			const starterSec = total * 0.71;
			const benchSec = benchN > 0 ? Math.max(0, (7 * total - 6 * starterSec - wardenSec) / benchN) : 0;
			for (const id of team.roster) c[s][id] = id === team.bandHolder ? wardenSec : starters.has(id) ? starterSec : benchSec;
		}
		targetsCache.set(state, { key, value: c });
	}
	return c[side];
};

/** Advance a band switch in flight. */
const advanceBand = (state: MatchState, sink: EventSink, side: Side, rng: Rng, hooks: RosterHooks): void => {
	const team = state.teams[side];
	const band = team.band;
	if (!band) return;
	const out = player(state, band.out);
	const inc = player(state, band.in);
	if ((!out.onPitch && !(band.reason === "exclusion" && out.transition === "leaving")) || !inc.onPitch) {
		team.band = null;
		return;
	}
	const bandRngFor = (): Rng => rng.fork(labels.band(team.teamId, team.bandsMade + 1));
	if (band.reason !== "exclusion" && state.elapsedSec - band.startedT > PROCEDURE_TIMEOUT * 2) {
		// Gave up: the Warden stays where they are.
		out.mode = "formation";
		team.band = null;
		return;
	}
	switch (band.phase) {
		case "waiting": {
			const off = wardenOffset(state, out);
			if (state.phase === "interval" || band.reason === "exclusion" || off <= -state.rs.limitHalfAngleDeg || off > 90 || state.elapsedSec - band.startedT > PROCEDURE_TIMEOUT) {
				band.phase = "stepOut";
				band.phaseT = state.elapsedSec;
			}
			break;
		}
		case "stepOut": {
			const pp = polarOf(out.pos);
			out.mode = "procedure";
			out.target = vecOf({ r: state.rs.ringRadiusM + 0.5, bearing: pp.bearing });
			inc.mode = "procedure";
			inc.target = vecOf({ r: state.rs.ringRadiusM + 1.6, bearing: pp.bearing });
			if (radiusOf(out.pos) > state.rs.ringRadiusM + 0.05) {
				band.phase = "handoff";
				band.phaseT = state.elapsedSec;
			}
			break;
		}
		case "handoff": {
			inc.mode = "procedure";
			inc.target = out.pos;
			out.mode = "procedure";
			out.target = out.pos;
			// An excluded Warden cannot wait forever for a replacement who is boxed out: the bands change hands at the timeout.
			const forced = band.reason === "exclusion" && state.elapsedSec - band.startedT > PROCEDURE_TIMEOUT * 2;
			if (dist(inc.pos, out.pos) <= 1.0 || forced) {
				if (forced || state.elapsedSec - band.phaseT >= BAND_HANDOFF_SEC) {
					// Hands change: the outgoing Warden takes the incoming pivot's slot.
					const inSlot = inc.slot;
					out.isWarden = false;
					out.slot = band.reason === "exclusion" ? null : inSlot;
					if (inSlot) team.slots[inSlot] = band.reason === "exclusion" ? null : out.id;
					inc.isWarden = true;
					inc.slot = "W";
					team.slots.W = inc.id;
					team.bandHolder = inc.id;
					out.mode = band.reason === "exclusion" ? "gate" : "formation";
					inc.mode = "formation";
					out.orbitLoadRevs = 0;
					team.bandsMade += 1;
					team.lastBandT = state.t;
					const rushed = Math.abs(wardenOffset(state, inc)) <= state.rs.practicalHalfAngleDeg;
					const reorganising = team.possessionIndex < team.reorganisingUntilPossession ? REORGANISE_BOTCH_MULT : 1;
					const p = Math.max(
						0,
						BAND_BOTCH_BASE * reorganising * (1 - 0.5 * (z50(out.attrs.discipline, centerOf("discipline")) + z50(inc.attrs.discipline, centerOf("discipline")))) * (rushed ? 2 : 1),
					);
					const botched = state.phase !== "interval" && bandRngFor().chance(p);
					sink.emit({ kind: "band", side, outgoing: out.id, incoming: inc.id, ...(botched ? { botched: true as const } : {}) });
					team.band = null;
					refreshMarks(state, side);
					refreshMarks(state, otherSide(side));
					// The defence's Warden "has just been orbiting against a player who is now gone and must reacquire a new one" (10.3).
					if (state.possession.side === side) {
						const opposing = wardenOf(state, otherSide(side));
						if (opposing) opposing.reacquireUntilT = state.t + Math.max(0, REACQUIRE_SEC - REACQUIRE_SWING * z50(opposing.attrs.laneReading, centerOf("laneReading")));
					}
					if (botched) hooks.onCrowding(side, inc);
				}
			} else band.phaseT = state.elapsedSec;
			break;
		}
		case "stepIn":
			team.band = null;
			break;
	}
};

const decideBand = (state: MatchState, side: Side): void => {
	const team = state.teams[side];
	if (team.band || team.sub) return;
	if (!team.bandHolder) return;
	const w = player(state, team.bandHolder);
	if (!w.onPitch || !w.isWarden) return;
	if (state.ball.kind === "held" && state.ball.by === w.id) return;
	const trig = team.profile.bandSwitch;
	if (state.t - team.lastBandT < BAND_MIN_GAP_SEC) return;
	const load = w.orbitLoadRevs >= trig.orbitLoadTrigger;
	const tired = w.fatigue >= trig.fatigueTrigger;
	// An eager switch is timed to the cone, not to the call: the fresh Warden steps in as the shelf opens.
	const shelf = team.attackCall.targets.S1;
	const shelfBearing = bearingFromOffset(team.rushing ? state.heading : team.holdHeading, state.dir, shelf.offsetDeg);
	const opening = timeUntilOpen(shelfBearing, state.heading, state.dir, state.rs.practicalHalfAngleDeg, state.rs.rotationDegPerSec) <= BAND_TIMING_SEC;
	const eager = trig.eager && team.attackCall.playId === "bandSwitchAttack" && state.possession.side === side && opening;
	if (!load && !tired && !eager) return;
	const cands = team.onPitch
		.map((id) => player(state, id))
		.filter((p) => p.id !== w.id && p.onPitch && p.mode !== "gate" && (p.slot === "P1" || p.slot === "P2"))
		.sort((a, b) => roleFit(b.attrs, "W") - roleFit(a.attrs, "W") || (a.id < b.id ? -1 : 1));
	const inc = cands[0];
	if (!inc) return;
	if (inc.fatigue > w.fatigue + 0.1) return;
	team.band = { out: w.id, in: inc.id, phase: "waiting", startedT: state.elapsedSec, phaseT: state.elapsedSec, reason: load ? "load" : tired ? "fatigue" : "tactical" };
};

/** Called every tick; decisions are re-evaluated every SUB_EVAL_INTERVAL seconds. */
export const rosterTick = (state: MatchState, sink: EventSink, rng: Rng, hooks: RosterHooks, decisions = true): void => {
	for (const side of ["home", "away"] as const) {
		const team = state.teams[side];
		advanceSub(state, sink, side, rng, hooks);
		advanceBand(state, sink, side, rng, hooks);
		if (decisions && state.t >= team.nextSubCheckT) {
			team.nextSubCheckT = state.t + SUB_EVAL_INTERVAL;
			decideBand(state, side);
			decideSub(state, side);
		}
	}
};
