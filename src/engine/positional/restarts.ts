/**
 * Restarts, TDD sections 7.2 and 7.9: the Spin, the free pass, the Still
 * Shot, and the exclusion re-entry. Stoppage procedures advance wall time
 * for telemetry but never the match clock or the heading (law 1.1, 1.2).
 */

import { centerOf } from "../../attributes/centers";
import { sigmoid } from "../../attributes/scale";
import { signedDelta, wrapDeg } from "../../geometry/angles";
import type { Rng } from "../../rng/Rng";
import { SLOT_IDS, type SlotId } from "../../team/types";
import type { EventSink, Side } from "../events";
import { CLUTCH_MARGIN, CLUTCH_SECONDS, CLUTCH_SWING, FREE_PASS_CLEARANCE, OCCUPANCY_SUSPENSION, SPIN_RADIUS, STILL_BASE, STILL_SHOT_WALL_SEC, STILL_SKILL } from "./constants";
import { placeAt } from "./movement";
import { dist, isClutch, onPitchPlayers, otherSide, player, polarOf, radiusOf, vecOf, type MatchState, type PlayerLive, type Vec2 } from "./state";

/** Spread a team's on-pitch players across a semicircle on the Verge line (2.2). */
const spinBearings = (start: number, n: number): number[] => {
	const out: number[] = [];
	for (let i = 0; i < n; i++) out.push(wrapDeg(start + 15 + (150 * i) / Math.max(1, n - 1)));
	return out;
};

/** The Spin: Window at 12, Spout to 6, ball ejected on the whistle (7.2). */
export const spin = (state: MatchState, sink: EventSink, contested = false): void => {
	state.heading = 0;
	state.omega = state.rs.rotationDegPerSec * state.dir;
	state.keepStopped = false;
	for (const side of ["home", "away"] as const) {
		const team = state.teams[side];
		// Home takes 12 through 3 to 6 in Turn 1; benches change after Turn 1 (1.3).
		const homeRight = state.turn === 1 || state.turn >= 3;
		const start = (side === "home") === homeRight ? 0 : 180;
		const ids = team.onPitch;
		const bearings = spinBearings(start, ids.length);
		ids.forEach((id, i) => {
			const p = player(state, id);
			placeAt(p, SPIN_RADIUS, bearings[i]!);
			p.mode = "formation";
			p.lastHeading = state.heading;
		});
		team.rushing = false;
		team.holdHeading = state.heading;
		team.freePassPending = false;
		team.occupancySuspendedUntilT = contested ? state.t + OCCUPANCY_SUSPENSION : 0;
	}
	sink.heading = state.heading;
	state.ball = {
		kind: "ground",
		pos: vecOf({ r: 0.85, bearing: 180 }),
		vel: { x: 0, y: -state.rs.spoutSpeedMps },
		lastTouch: "",
		lastTouchSide: "home",
		sinceT: state.t,
		fromSpout: null,
		decel: 0.32,
		origin: "spin",
	};
	state.possession = { side: null, startT: state.t, startHeading: state.heading, index: state.possession.index, shots: 0, passes: 0, openSec: 0 };
	sink.emit({ kind: "spin", spoutHeading: 180, ...(contested ? { contested: true as const } : {}) });
};

/** Nearest on-pitch player of `side` to a point (excluding gate walkers). */
export const nearestOf = (state: MatchState, side: Side, at: Vec2, except: string | null = null): PlayerLive | null => {
	let best: PlayerLive | null = null;
	let bd = Number.POSITIVE_INFINITY;
	for (const p of onPitchPlayers(state, side)) {
		if (p.id === except || p.mode === "gate") continue;
		const d = dist(p.pos, at);
		if (d < bd) {
			bd = d;
			best = p;
		}
	}
	return best;
};

/** Free pass (9.1): at the spot or the nearest point outside the Cinder, opponents 3 m away, no direct shot. */
export const freePass = (state: MatchState, sink: EventSink, side: Side, at: Vec2, preferred: PlayerLive | null): void => {
	const spotPolar = polarOf(at);
	const r = Math.max(spotPolar.r, state.rs.cinderRadiusM + 0.3);
	const spot = vecOf({ r: Math.min(r, state.rs.pitchRadiusM - 1), bearing: spotPolar.bearing });
	const taker = preferred && preferred.onPitch && preferred.mode !== "gate" ? preferred : nearestOf(state, side, spot);
	if (!taker) {
		// The fouled team cannot field a taker (every player dismissed): the ball is placed live at the spot.
		state.ball = { kind: "ground", pos: spot, vel: { x: 0, y: 0 }, lastTouch: "", lastTouchSide: side, sinceT: state.t, fromSpout: null, decel: 1.5, origin: "loose" };
		return;
	}
	placeAt(taker, polarOf(spot).r, polarOf(spot).bearing);
	taker.mode = "formation";
	for (const o of onPitchPlayers(state, otherSide(side))) {
		const d = dist(o.pos, spot);
		if (d < FREE_PASS_CLEARANCE) {
			const away = d < 1e-6 ? { x: 0, y: 1 } : { x: (o.pos.x - spot.x) / d, y: (o.pos.y - spot.y) / d };
			const np = { x: spot.x + away.x * FREE_PASS_CLEARANCE, y: spot.y + away.y * FREE_PASS_CLEARANCE };
			const pp = polarOf(np);
			placeAt(o, Math.max(state.rs.collarRadiusM + 0.1, Math.min(state.rs.pitchRadiusM - 0.3, pp.r)), pp.bearing);
		}
	}
	const team = state.teams[side];
	team.freePassPending = true;
	state.ball = { kind: "held", by: taker.id, heldSinceT: state.t, steps: 0, releaseUsed: false, actionEndT: null, action: null };
	taker.reactUntilT = state.t + 0.5;
	sink.emit({ kind: "freePass", side, taker: taker.id, radiusM: polarOf(spot).r, bearing: polarOf(spot).bearing });
};

const clutchAdj = (state: MatchState, p: PlayerLive): number =>
	isClutch(state, CLUTCH_SECONDS, CLUTCH_MARGIN) ? CLUTCH_SWING * ((p.attrs.composure - centerOf("composure")) / 50) : 0;

/** Pick the Still Shot shooter from the nominated order, falling back to the best on-pitch stillShot rating. */
export const stillShooter = (state: MatchState, side: Side): PlayerLive | null => {
	const team = state.teams[side];
	for (const id of team.stillShotOrder) {
		const p = player(state, id);
		if (p.onPitch && p.mode !== "gate") return p;
	}
	const cands = onPitchPlayers(state, side).filter((p) => p.mode !== "gate");
	cands.sort((a, b) => b.attrs.stillShot - a.attrs.stillShot || (a.id < b.id ? -1 : 1));
	return cands[0] ?? null;
};

/**
 * The Still Shot (9.4): Keep halted facing the shooter at the Cinder line,
 * everyone else outside the Cinder, one point, then live at once with
 * occupancy suspended for three seconds. Returns whether it was made.
 */
export const stillShot = (
	state: MatchState,
	sink: EventSink,
	rng: Rng,
	side: Side,
	context: "major" | "shootout",
	shooterOverride: PlayerLive | null = null,
): boolean => {
	const shooter = shooterOverride ?? stillShooter(state, side);
	if (!shooter) return false;
	const bearing = polarOf(shooter.pos).bearing;
	state.heading = bearing;
	state.keepStopped = true;
	state.omega = 0;
	sink.heading = state.heading;
	placeAt(shooter, state.rs.cinderRadiusM, bearing);
	for (const p of state.players.values()) {
		if (!p.onPitch || p.id === shooter.id) continue;
		if (radiusOf(p.pos) <= state.rs.cinderRadiusM + 0.3) {
			const pp = polarOf(p.pos);
			placeAt(p, state.rs.cinderRadiusM + 0.6 + (p.isWarden ? 0 : 0.4), pp.bearing);
		}
	}
	const p = sigmoid(STILL_BASE + STILL_SKILL * (shooter.attrs.stillShot - centerOf("stillShot")) + clutchAdj(state, shooter));
	const made = rng.chance(p);
	state.stoppedSec += STILL_SHOT_WALL_SEC;
	sink.emit({ kind: "stillShot", side, shooter: shooter.id, made, context, bearing });
	if (made) {
		sink.score = side === "home" ? [sink.score[0] + state.rs.insidePoints, sink.score[1]] : [sink.score[0], sink.score[1] + state.rs.insidePoints];
		state.score = [sink.score[0], sink.score[1]];
		sink.emit({
			kind: "score",
			side,
			player: shooter.id,
			value: state.rs.insidePoints,
			points: state.rs.insidePoints,
			headingAtEntry: bearing,
			deflected: false,
			radiusM: state.rs.cinderRadiusM,
			radiusBin: Math.floor(state.rs.cinderRadiusM / 0.5) * 0.5,
			offsetDeg: 0,
			offsetBin: 0,
			inCone: true,
			kicked: false,
		});
	}
	// Rotation restarts immediately; the ball is live (9.4).
	state.keepStopped = false;
	state.omega = state.rs.rotationDegPerSec * state.dir;
	for (const s of ["home", "away"] as const) state.teams[s].occupancySuspendedUntilT = state.t + OCCUPANCY_SUSPENSION;
	if (made) {
		const transit = Math.max(1.2, Math.min(1.8, rng.gauss(state.rs.transitSeconds, 0.12)));
		state.ball = { kind: "transit", enteredT: state.t, exitT: state.t + transit, entryHeading: bearing, scoredBy: side };
	} else {
		const landR = 1.2 + rng.next() * 1.5;
		const landB = wrapDeg(bearing + rng.gauss(0, 20));
		state.ball = { kind: "ground", pos: vecOf({ r: landR, bearing: landB }), vel: { x: 0, y: 0 }, lastTouch: shooter.id, lastTouchSide: side, sinceT: state.t, fromSpout: null, decel: 1.5, origin: "stillMiss" };
	}
	return made;
};

/** Re-enter an excluded player through the gate into their vacated slot (10.3). */
export const reenter = (state: MatchState, sink: EventSink, p: PlayerLive): void => {
	const team = state.teams[p.side];
	p.excludedUntilT = null;
	p.onPitch = true;
	p.mode = "formation";
	placeAt(p, state.rs.pitchRadiusM - 0.5, team.gateBearing);
	p.lastHeading = state.heading;
	const vacant = SLOT_IDS.find((s) => team.slots[s] === null && s !== "W") ?? SLOT_IDS.find((s) => team.slots[s] === null) ?? null;
	if (vacant) {
		team.slots[vacant] = p.id;
		p.slot = vacant;
	}
	team.onPitch.push(p.id);
	sink.emit({ kind: "exclusionEnd", side: p.side, player: p.id });
};

export const gatePoint = (state: MatchState, side: Side): Vec2 => vecOf({ r: state.rs.pitchRadiusM - 0.4, bearing: state.teams[side].gateBearing });

export const slotVacant = (state: MatchState, side: Side, slot: SlotId): boolean => state.teams[side].slots[slot] === null;

export const wardenOffset = (state: MatchState, w: PlayerLive): number => signedDelta(state.heading, polarOf(w.pos).bearing) * state.dir;
