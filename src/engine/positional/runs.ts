/**
 * Movement off the ball: who goes, where, when, and what the others do about it.
 *
 * Before this module (2026-12-24) an attacker off the ball held a formation point
 * and shuffled along his arc for room, and there was no open man to find. Its first
 * version sent one man at a time to the best spot in front of the Window, and that
 * was mostly running about: 900 breaks a match, a quarter of them thrown to, the
 * middle one heading for a spot worth 0.12 points where a carrier wants 0.41. It
 * priced the look as if the Warden set off when the runner did. He does not. He is
 * on the ball until the ball is thrown, which is the whole reason to run.
 *
 * So a break is now priced through the pass that would find it: the throw timed to
 * meet the man, the Warden on the carrier until it leaves the hand, the runner's own
 * marker with him all the way, and the lane as it stands. It has to be worth
 * throwing to, it is turned or given up when the defence gets there first, and the
 * carrier can see it coming and wait (`select.ts`). Round it, two supporting jobs:
 * a man whose marker is standing where the break is going clears out and takes him along, and
 * when the carrier is pressed or short of time with nobody to give it to, the
 * nearest man shows for it. There is no screen: obstructing a man without the ball
 * is a foul (7.2). Reads resolved state and draws nothing.
 */

import { centerOf } from "../../attributes/centers";
import { z50 } from "../../attributes/scale";
import { bearingFromOffset, offsetFromHeading, signedDelta, wrapDeg } from "../../geometry/angles";
import type { Side } from "../events";
import { passProbabilities } from "./actions/pass";
import {
	CLEAR_DEG,
	CLEAR_M,
	CLEAR_MARKER_M,
	CONTEST_RANGE_M,
	MARK_STANDOFF,
	PASS_MAX_M,
	PASS_SPEED,
	PICKUP_M,
	PICKUP_SEC,
	PICKUP_SWING,
	RUN_BREAKS,
	RUN_CALL_LEAN,
	RUN_DRAG,
	RUN_DROP,
	RUN_GAIN_MIN,
	RUN_LINGER_SEC,
	RUN_LOOK_MIN,
	RUN_MAX_SEC,
	RUN_OFFSETS_DEG,
	RUN_RADII_IN,
	RUN_RADII_OUT,
	RUN_READ_SEC,
	RUN_REST_SEC,
	RUN_SPACE_M,
	RUN_TURN_GAIN,
	SHOW_AWAY_M,
	SHOW_CLOCK_SEC,
	SHOW_DISTS_M,
	SHOW_PRESS_M,
	SHOW_SAFE_P,
	SHOW_SEC,
} from "./constants";
import { markerOf } from "./marks";
import { goalSideOf, runSec } from "./movement";
import { dist, onPitchPlayers, otherSide, player, polarOf, radiusOf, vecOf, wardenOf, type MatchState, type PlayerLive, type Vec2 } from "./state";
import { laneClearsKeep, pScoreFrom, reactionSec, shotValue, wardenReadSec } from "./values";

export type RunKind = "break" | "clear" | "show";

/** A man with somewhere to be: a break for a shot, a clear-out for somebody else's, or a show for the ball. */
export interface Run {
	kind: RunKind;
	id: string;
	at: Vec2;
	startT: number;
	/** When he gets there, and when he gives it up. */
	arriveT: number;
	untilT: number;
	/** The defender who has picked him up, once one has. */
	by: string | null;
	/** What a break is worth to the side through the pass that finds it, points; 0 for the supporting jobs. */
	worth: number;
}

export const runOf = (state: MatchState, p: PlayerLive): Run | null => state.teams[p.side].runs.find((r) => r.id === p.id) ?? null;

const free = (p: PlayerLive, carrier: string): boolean => p.id !== carrier && !p.isWarden && p.mode === "formation" && !p.transition && p.slot !== null;

/** The chance a throw from `from` to `m` arriving at `to` is caught, against the defence as it stands. */
export const throwSafe = (state: MatchState, from: PlayerLive, m: PlayerLive, to: Vec2): number => {
	if (dist(from.pos, to) > PASS_MAX_M || !laneClearsKeep(from.pos, to)) return 0;
	const probs = passProbabilities(from, m, from.pos, to, onPitchPlayers(state, otherSide(from.side)), { wall: false, outputMult: 1, mistakeGain: 1, gravityMps2: state.rs.gravityMps2 });
	return probs.interceptors.reduce((acc, i) => acc * (1 - i.p), probs.pComplete);
};

/** The shot `p` would have at `at`, thrown to so that ball and man arrive together. */
const lookAt = (state: MatchState, carrier: PlayerLive, p: PlayerLive, at: Vec2): { look: number; sec: number } => {
	const sec = runSec(p, dist(p.pos, at));
	const flight = dist(carrier.pos, at) / PASS_SPEED;
	const wait = Math.max(0, sec - flight);
	const fromThrow = flight + reactionSec(p, true);
	const own = markerOf(state, otherSide(p.side), p.id);
	const make = pScoreFrom(state, p, at, wait + fromThrow, { on: carrier, sec: wait + wardenReadSec(state, p.side), closing: (d) => (d === own || d.duty?.on === p.id ? wait + fromThrow : fromThrow) });
	return { look: shotValue(state, at, make), sec };
};

/** The defender a break by `p` to `at` would bring along: his own marker, or whoever would pick him up. */
const bringsAlong = (state: MatchState, p: PlayerLive, at: Vec2): PlayerLive | null => {
	const side = otherSide(p.side);
	const own = markerOf(state, side, p.id);
	if (own && (own.slot === "S1" || own.slot === "S2")) return own;
	let best = PICKUP_M;
	let by: PlayerLive | null = null;
	for (const d of onPitchPlayers(state, side)) {
		if (!free(d, "") || d.id === state.teams[side].closerId || (d.slot !== "P1" && d.slot !== "P2" && d.slot !== "R")) continue;
		const gap = dist(d.pos, at);
		if (gap < best) {
			best = gap;
			by = d;
		}
	}
	return by;
};

/** What the defender a break moves is worth to his own Warden's look: positive when he is taken off him, negative when he is brought to him. */
export const dragOf = (state: MatchState, p: PlayerLive, at: Vec2): number => {
	const w = wardenOf(state, p.side);
	if (!w || Math.abs(offsetFromHeading(polarOf(w.pos).bearing, state.heading, state.dir)) > state.rs.practicalHalfAngleDeg) return 0;
	const d = bringsAlong(state, p, at);
	if (!d) return 0;
	const on = (pos: Vec2): number => Math.max(0, 1 - dist(pos, w.pos) / CONTEST_RANGE_M);
	return RUN_DRAG * (on(d.pos) - on(goalSideOf(at, MARK_STANDOFF)));
};

/** The best break open to `side` with `carrier` on the ball, or null when none is worth throwing to. `only` prices one man's. */
export const chooseBreak = (state: MatchState, side: Side, carrier: PlayerLive, only: string | null = null): Run | null => {
	const team = state.teams[side];
	const mates = onPitchPlayers(state, side);
	const warden = wardenOf(state, side);
	const others = team.runs.filter((r) => r.kind === "break" && r.id !== only);
	const found: { p: PlayerLive; at: Vec2; look: number; sec: number; lean: number; drag: number }[] = [];
	for (const p of mates) {
		if (only !== null ? p.id !== only : !free(p, carrier.id) || p.slot === "A" || team.runs.some((r) => r.id === p.id)) continue;
		const pivot = p.slot === "P1" || p.slot === "P2";
		const here = lookAt(state, carrier, p, p.pos).look;
		const lean = RUN_CALL_LEAN * (p.slot ? (team.attackCall.receiverBias[p.slot] ?? 0) : 0);
		for (const r of pivot ? RUN_RADII_IN : RUN_RADII_OUT) {
			for (const off of RUN_OFFSETS_DEG) {
				// The Window will have turned by the time he is there: aim off the heading of then, not now.
				const guess = runSec(p, dist(p.pos, vecOf({ r, bearing: bearingFromOffset(state.heading, state.dir, off) })));
				if (guess > RUN_MAX_SEC) continue;
				const at = vecOf({ r, bearing: bearingFromOffset(wrapDeg(state.heading + state.omega * guess), state.dir, off) });
				if (dist(carrier.pos, at) > PASS_MAX_M || !laneClearsKeep(carrier.pos, at)) continue;
				if (dist(carrier.pos, at) < RUN_SPACE_M || (warden && warden.id !== p.id && dist(warden.pos, at) < RUN_SPACE_M / 2) || others.some((o) => dist(o.at, at) < CLEAR_M)) continue;
				const { look, sec } = lookAt(state, carrier, p, at);
				const drag = dragOf(state, p, at);
				// Worth making for the shot, or for the man it takes away.
				if (look > 0 && look + drag >= RUN_LOOK_MIN && (only !== null || look + drag - here >= RUN_GAIN_MIN)) found.push({ p, at, look, sec, lean: lean + drag, drag });
			}
		}
	}
	found.sort((a, b) => b.look + b.lean - a.look - a.lean || a.p.id.localeCompare(b.p.id));
	let best: Run | null = null;
	let bestValue = 0;
	// Lanes are dear to price: only while a look could still beat the best one a throw can reach.
	for (const f of found) {
		if (best && f.look + f.lean <= bestValue) break;
		const worth = f.look * throwSafe(state, carrier, f.p, f.at);
		if (worth + f.drag < RUN_LOOK_MIN * SHOW_SAFE_P || worth + f.lean <= bestValue) continue;
		bestValue = worth + f.lean;
		best = { kind: "break", id: f.p.id, at: f.at, startT: state.t, arriveT: state.t + f.sec, untilT: state.t + f.sec + RUN_LINGER_SEC, by: null, worth };
	}
	return best;
};

/** The men whose markers are in the way of a break. Each goes along his own arc, away from it, and takes his man along. */
export const chooseClears = (state: MatchState, side: Side, carrier: PlayerLive, run: Run): Run[] => {
	const out: Run[] = [];
	const to = polarOf(run.at).bearing;
	for (const p of onPitchPlayers(state, side)) {
		if (!free(p, carrier.id) || p.id === run.id || state.teams[side].runs.some((r) => r.id === p.id)) continue;
		const marker = markerOf(state, otherSide(side), p.id);
		if (!marker || dist(marker.pos, run.at) >= CLEAR_MARKER_M) continue;
		const pol = polarOf(p.pos);
		const away = signedDelta(to, pol.bearing) >= 0 ? 1 : -1;
		const at = vecOf({ r: Math.max(pol.r, state.rs.ringRadiusM + 1), bearing: wrapDeg(pol.bearing + away * CLEAR_DEG) });
		out.push({ kind: "clear", id: p.id, at, startT: state.t, arriveT: state.t + runSec(p, dist(p.pos, at)), untilT: run.untilT, by: null, worth: 0 });
	}
	return out;
};

/** The nearest useful man coming to a carrier in trouble, to where the throw is safe. Null when he is in none, or nobody can help. */
export const chooseShow = (state: MatchState, side: Side, carrier: PlayerLive, heldSec: number): Run | null => {
	const opp = onPitchPlayers(state, otherSide(side));
	const pressed = opp.some((d) => dist(d.pos, carrier.pos) < SHOW_PRESS_M);
	if (!pressed && state.rs.possessionSeconds - heldSec > SHOW_CLOCK_SEC) return null;
	const mates = onPitchPlayers(state, side).filter((m) => m.id !== carrier.id && m.mode === "formation");
	if (mates.some((m) => throwSafe(state, carrier, m, m.pos) >= SHOW_SAFE_P)) return null;
	const inside = onPitchPlayers(state, side).filter((m) => radiusOf(m.pos) <= state.rs.cinderRadiusM).length;
	let best: { run: Run; value: number } | null = null;
	for (const p of mates) {
		if (!free(p, carrier.id) || state.teams[side].runs.some((r) => r.id === p.id)) continue;
		const base = polarOf({ x: p.pos.x - carrier.pos.x, y: p.pos.y - carrier.pos.y }).bearing;
		for (const d of SHOW_DISTS_M) {
			for (const turn of [0, 35, -35, 70, -70]) {
				const step = vecOf({ r: d, bearing: wrapDeg(base + turn) });
				const at = { x: carrier.pos.x + step.x, y: carrier.pos.y + step.y };
				const r = radiusOf(at);
				if (r > state.rs.pitchRadiusM - SHOW_AWAY_M || r < state.rs.ringRadiusM + 0.5) continue;
				if (r <= state.rs.cinderRadiusM && radiusOf(p.pos) > state.rs.cinderRadiusM && inside >= state.rs.cinderOccupancy) continue;
				const sec = runSec(p, dist(p.pos, at));
				if (sec > SHOW_SEC) continue;
				const value = throwSafe(state, carrier, p, at) - 0.1 * sec;
				if (!best || value > best.value) best = { run: { kind: "show", id: p.id, at, startT: state.t, arriveT: state.t + sec, untilT: state.t + SHOW_SEC, by: null, worth: 0 }, value };
			}
		}
	}
	return best?.run ?? null;
};

/** Keep `side`'s runs up to date: finish them, turn or drop a break the defence has met, start new ones. */
export const updateRuns = (state: MatchState, side: Side): void => {
	const team = state.teams[side];
	const ball = state.ball;
	const held = ball.kind === "held" ? player(state, ball.by) : null;
	const before = team.runs.length;
	team.runs = team.runs.filter((r) => {
		const p = player(state, r.id);
		return state.t < r.untilT && p.onPitch && p.mode === "formation" && !p.transition && held?.id !== p.id;
	});
	if (team.runs.length < before && !team.runs.some((r) => r.kind === "break")) {
		// The clear-outs were for a break that is over.
		team.runs = team.runs.filter((r) => r.kind !== "clear");
		team.runNextT = Math.max(team.runNextT, state.t + RUN_REST_SEC);
	}
	if (!held || held.side !== side || ball.kind !== "held" || state.t < team.runNextT) return;
	team.runNextT = state.t + RUN_READ_SEC;
	for (const r of team.runs.filter((x) => x.kind === "break")) {
		const now = chooseBreak(state, side, held, r.id);
		const p = player(state, r.id);
		const kept = lookAt(state, held, p, r.at).look * throwSafe(state, held, p, r.at);
		const drag = dragOf(state, p, r.at);
		// Met: turn for a better spot if there is one, and otherwise go back to the shape.
		if (now && now.worth > kept + RUN_TURN_GAIN) team.runs = team.runs.map((x) => (x === r ? { ...now, startT: r.startT, by: r.by } : x));
		else if (kept + drag < RUN_DROP) team.runs = team.runs.filter((x) => x !== r);
		else r.worth = kept;
	}
	if (team.runs.filter((r) => r.kind === "break").length < RUN_BREAKS) {
		const run = chooseBreak(state, side, held);
		if (run) {
			team.runs = [...team.runs, run];
			team.runs = [...team.runs, ...chooseClears(state, side, held, run)];
		}
	}
	if (!team.runs.some((r) => r.kind === "show")) {
		const show = chooseShow(state, side, held, state.t - ball.heldSinceT);
		if (show) team.runs = [...team.runs, show];
	}
};

/**
 * The defence's answer: which of `side` is on which man breaking. A break by a man who
 * already has a marker is that marker's business. Otherwise the nearest defender with
 * nothing better to do goes with him, a beat after he sets off, and stays with him: a
 * Pivot breaking to the Window used to be nobody's.
 */
export const pickUps = (state: MatchState, side: Side): Map<string, PlayerLive> => {
	const out = new Map<string, PlayerLive>();
	const team = state.teams[side];
	for (const run of state.teams[otherSide(side)].runs) {
		if (run.kind !== "break") continue;
		const man = player(state, run.id);
		const own = markerOf(state, side, run.id);
		if (own && (own.slot === "S1" || own.slot === "S2")) continue;
		if (run.by === null) {
			let best = PICKUP_M;
			let by: PlayerLive | null = null;
			for (const d of onPitchPlayers(state, side)) {
				if (!free(d, "") || d.id === team.closerId || out.has(d.id) || (d.slot !== "P1" && d.slot !== "P2" && d.slot !== "R")) continue;
				const gap = dist(d.pos, run.at);
				if (gap >= best) continue;
				best = gap;
				by = d;
			}
			if (!by || state.t - run.startT < PICKUP_SEC * (1 - PICKUP_SWING * z50(by.attrs.laneReading, centerOf("laneReading")))) continue;
			run.by = by.id;
		}
		const d = player(state, run.by);
		if (d.onPitch && d.mode === "formation" && d.id !== team.closerId) out.set(d.id, man);
	}
	return out;
};
