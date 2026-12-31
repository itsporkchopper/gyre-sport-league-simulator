/**
 * Restarts, TDD sections 7.2 and 7.9: the Spin, the free pass, the Still
 * Shot, and the exclusion re-entry. Setup advances physical elapsed time;
 * free passes run the clock, while Still Shots and intervals stop it.
 */

import { centerOf } from "../../attributes/centers";
import { signedDelta, wrapDeg } from "../../geometry/angles";
import { WINDOW_SILL_M, WINDOW_HEIGHT_M } from "../../geometry/constants";
import { ballSpeedForDistance } from "../../geometry/lead";
import type { Rng } from "../../rng/Rng";
import { SLOT_IDS, type SlotId } from "../../team/types";
import type { EventSink, Side } from "../events";
import { CLUTCH_MARGIN, CLUTCH_SECONDS, CLUTCH_SWING, FREE_PASS_CLEARANCE, OCCUPANCY_SUSPENSION, SPIN_RADIUS, STILL_SHOT_WALL_SEC } from "./constants";
import { integrateMovement, placeAt, startGateTransition } from "./movement";
import { BALL_RETURN_SPEED, RESTART_READY_SEC, SETUP_ARRIVAL_M, TURN_INTERVAL_SEC } from "./procedureConstants";
import { HAND_HEIGHT, constrainFlight, launchRebound, sampleBall, windowPoint } from "./ballMotion";
import { stillShotError } from "../physics/execution";
import { perturbLaunch, segmentFromVelocity, solveLaunch, timeToHeight } from "../physics/launch";
import { BALL_GATHER_SECONDS } from "./constants";
import { dist, isClutch, onPitchPlayers, otherSide, player, polarOf, radiusOf, vecOf, type MatchState, type PlayerLive, type Vec2 } from "./state";

/** Spread a team's on-pitch players across a semicircle on the Verge line (2.2). */
const spinBearings = (start: number, n: number): number[] => {
	const out: number[] = [];
	for (let i = 0; i < n; i++) out.push(wrapDeg(start + 15 + (150 * i) / Math.max(1, n - 1)));
	return out;
};

/** Interval positions are reached by walking; only the initial lineup is placed directly. */
export const startInterval = (state: MatchState, nextTurn: number): void => {
	const targets: Record<string, Vec2> = {};
	for (const side of ["home", "away"] as const) {
		const homeRight = nextTurn === 1 || nextTurn >= 3;
		const ids = state.teams[side].onPitch;
		const bearings = spinBearings((side === "home") === homeRight ? 0 : 180, ids.length);
		ids.forEach((id, i) => { targets[id] = vecOf({ r: SPIN_RADIUS, bearing: bearings[i]! }); });
	}
	state.phase = "interval";
	state.keepStopped = true;
	state.stoppage = { kind: "interval", stage: "setup", startedSec: state.elapsedSec, readySec: null,
		minSeconds: TURN_INTERVAL_SEC, stoppedClock: true, heading: 0, targets,
		side: null, taker: null, context: null, ballFrom: null, ballTo: null };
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
			if (state.elapsedSec === 0) placeAt(p, SPIN_RADIUS, bearings[i]!);
			p.vel = { x: 0, y: 0 };
			p.target = null;
			p.mode = "formation";
			p.lastHeading = state.heading;
		});
		team.rushing = false;
		team.holdHeading = state.heading;
		team.freePassPending = false;
		team.occupancySuspendedUntilT = contested ? state.t + OCCUPANCY_SUSPENSION : 0;
	}
	sink.heading = state.heading;
	state.phase = "play";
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
	state.possession = { side: null, startT: state.t, startHeading: state.heading, index: state.possession.index, shots: 0, passes: 0, openSec: 0, windowsSeen: 0 };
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

/**
 * A point `clearance` from the spot for `p` to stand on. It used to avoid where the
 * others stood but not where they had already been sent, so two players clearing the
 * same spot could be given the same point. Two bodies cannot both stand within
 * SETUP_ARRIVAL_M of one point (their discs are BODY_DIAMETER_M wide), so the setup
 * only ever finished when the jostling happened to dip both under it; a restart that
 * waits for that can wait the whole Turn.
 */
const clearanceTarget = (state: MatchState, p: PlayerLive, spot: Vec2, clearance: number, taken: Record<string, Vec2>): Vec2 => {
	let best = p.pos;
	let bestDistance = Infinity;
	for (let i = 0; i < 72; i++) {
		const offset = vecOf({ r: clearance + SETUP_ARRIVAL_M * 2, bearing: i * 5 });
		const candidate = { x: spot.x + offset.x, y: spot.y + offset.y };
		const r = radiusOf(candidate);
		if (r < state.rs.cinderRadiusM + 0.5 || r > state.rs.pitchRadiusM - 0.5) continue;
		if ([...state.players.values()].some((o) => o.onPitch && o.id !== p.id && dist(o.pos, candidate) < 1)) continue;
		if (Object.entries(taken).some(([id, t]) => id !== p.id && dist(t, candidate) < 1)) continue;
		const d = dist(p.pos, candidate);
		if (d < bestDistance) { best = candidate; bestDistance = d; }
	}
	return { ...best };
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
	const targets: Record<string, Vec2> = { [taker.id]: spot };
	for (const o of state.players.values()) {
		if (!o.onPitch || o.id === taker.id) continue;
		const d = dist(o.pos, spot);
		const clearance = o.side === side ? 1 : FREE_PASS_CLEARANCE;
		if (d < clearance + SETUP_ARRIVAL_M) {
			targets[o.id] = clearanceTarget(state, o, spot, clearance, targets);
		}
	}
	const before = sampleBall(state);
	const from = before.pos ?? { ...at };
	state.stoppage = { kind: "freePass", stage: "setup", startedSec: state.elapsedSec, readySec: null,
		minSeconds: dist(from, spot) / BALL_RETURN_SPEED, stoppedClock: false, heading: null,
		targets, side, taker: taker.id, context: null, ballFrom: from, ballFromHeight: before.height, ballTo: spot };
	state.ball = { kind: "dead", reason: "apparatus" };
	state.phase = "restart";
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
 * occupancy suspended for three seconds. Schedules setup and a physical throw.
 */
export const stillShot = (
	state: MatchState,
	sink: EventSink,
	rng: Rng,
	side: Side,
	context: "major" | "shootout",
	shooterOverride: PlayerLive | null = null,
): void => {
	const shooter = shooterOverride ?? stillShooter(state, side);
	if (!shooter) return;
	const before = sampleBall(state);
	// The shooter stands at any point on the Cinder line of their choosing (9.4), and the
	// point they choose is the one the halted Window already faces. Taking their bearing
	// where the whistle caught them instead left the Keepwright turning the drum onto them
	// at playing rotation -- six degrees a second, so a quarter-turn was sixteen seconds of
	// a stopped clock with every athlete standing on a mark, which is how a major foul came
	// to stop the broadcast. The shooter walks the arc; the Keep no longer grinds round.
	const bearing = state.heading;
	state.keepStopped = true;
	state.omega = 0;
	const targets: Record<string, Vec2> = { [shooter.id]: vecOf({ r: state.rs.cinderRadiusM, bearing }) };
	let index = 0;
	for (const p of state.players.values()) {
		if (!p.onPitch || p.id === shooter.id) continue;
		if (radiusOf(p.pos) <= state.rs.cinderRadiusM + 0.3) {
			targets[p.id] = vecOf({ r: state.rs.cinderRadiusM + 1, bearing: wrapDeg(bearing + 30 + index++ * 25) });
		}
	}
	state.phase = context === "shootout" ? "shootout" : "restart";
	state.stoppage = { kind: "stillShot", stage: "setup", startedSec: state.elapsedSec, readySec: null,
		minSeconds: STILL_SHOT_WALL_SEC, stoppedClock: true, heading: bearing,
		targets, side, taker: shooter.id, context, ballFrom: before.pos ?? { ...shooter.pos }, ballFromHeight: before.height, ballTo: targets[shooter.id]! };
	state.ball = { kind: "dead", reason: "majorFoul" };
};

/** Advances physical setup without teleporting participants or charging paused playing time. */
export const advanceProcedure = (state: MatchState, sink: EventSink, rng: Rng, dt: number): void => {
	const procedure = state.stoppage;
	if (!procedure) return;
	if (procedure.kind === "freePass" && procedure.ballTo) {
		for (const p of onPitchPlayers(state, otherSide(procedure.side!))) {
			if (!procedure.targets[p.id] && dist(p.pos, procedure.ballTo) < FREE_PASS_CLEARANCE + SETUP_ARRIVAL_M * 2) {
				procedure.targets[p.id] = clearanceTarget(state, p, procedure.ballTo, FREE_PASS_CLEARANCE, procedure.targets);
			}
		}
	}
	for (const p of state.players.values()) {
		if (!p.onPitch) continue;
		p.mode = "procedure";
		p.target = procedure.targets[p.id] ?? null;
	}
	const settled = Object.entries(procedure.targets).every(([id, target]) => !player(state, id).onPitch || dist(player(state, id).pos, target) <= SETUP_ARRIVAL_M);
	if (!procedure.stoppedClock || !settled || [...state.players.values()].some((p) => p.transition)) {
		integrateMovement(state, dt, { runningClock: !procedure.stoppedClock });
	} else {
		for (const p of state.players.values()) p.vel = { x: 0, y: 0 };
	}
	state.elapsedSec += dt;
	if (procedure.stoppedClock) state.stoppedSec += dt;
	else {
		state.t += dt;
		state.clock = Math.max(0, state.clock - dt);
		state.matchSeconds += dt;
		state.heading = wrapDeg(state.heading + state.omega * dt);
	}
	if (procedure.heading !== null) {
		const delta = signedDelta(state.heading, procedure.heading);
		state.heading = wrapDeg(state.heading + Math.sign(delta) * Math.min(Math.abs(delta), state.rs.rotationDegPerSec * dt));
	}
	sink.t = state.t;
	sink.clock = state.clock;
	sink.heading = state.heading;
	sink.elapsedSec = state.elapsedSec;
	const arrived = Object.entries(procedure.targets).every(([id, target]) => !player(state, id).onPitch || dist(player(state, id).pos, target) <= SETUP_ARRIVAL_M);
	const aligned = procedure.heading === null || Math.abs(signedDelta(state.heading, procedure.heading)) < 1e-6;
	const clear = procedure.kind !== "freePass" || onPitchPlayers(state, otherSide(procedure.side!)).every((p) => dist(p.pos, player(state, procedure.taker!).pos) >= FREE_PASS_CLEARANCE);
	if (!arrived || !aligned || !clear || state.elapsedSec - procedure.startedSec < procedure.minSeconds) {
		procedure.readySec = null;
		return;
	}
	procedure.stage = "ready";
	procedure.readySec ??= state.elapsedSec;
	if (procedure.kind !== "interval" && state.elapsedSec - procedure.readySec < RESTART_READY_SEC) return;
	state.stoppage = null;
	for (const p of state.players.values()) if (p.onPitch) { p.mode = "formation"; p.target = null; }
	if (procedure.kind === "interval") return;
	const side = procedure.side!;
	const shooter = player(state, procedure.taker!);
	if (procedure.kind === "freePass") {
		state.teams[side].freePassPending = true;
		state.ball = { kind: "held", by: shooter.id, heldSinceT: state.t, steps: 0, releaseUsed: false, actionEndT: null, action: null,
			gather: { from: { ...(procedure.ballTo ?? shooter.pos) }, height: HAND_HEIGHT, startedT: state.t, durationSec: BALL_GATHER_SECONDS } };
		shooter.reactUntilT = state.t + 0.3;
		state.phase = "play";
		if (procedure.stoppedClock) {
			state.keepStopped = false;
			state.omega = state.rs.rotationDegPerSec * state.dir;
			sink.emit({ kind: "clockStart" });
		}
		sink.emit({ kind: "freePass", side, taker: shooter.id, radiusM: radiusOf(shooter.pos), bearing: polarOf(shooter.pos).bearing });
		return;
	}
	const context = procedure.context!;
	const bearing = state.heading;
	const start = context === "shootout" ? state.elapsedSec : state.t;
	// A set shot at a halted Keep: the throw is executed with the Still Shot spread and read at the Window (9.4).
	const err = stillShotError(shooter.attrs, clutchAdj(state, shooter));
	const aim = windowPoint(bearing, state.rs.throatDepthM / 2);
	const speed = ballSpeedForDistance(radiusOf(shooter.pos));
	const ideal = solveLaunch(shooter.pos, HAND_HEIGHT, aim, WINDOW_SILL_M + WINDOW_HEIGHT_M / 2, speed, state.rs.gravityMps2) ?? { x: 0, y: 0, z: 0 };
	const v = perturbLaunch(ideal, { yaw: rng.gauss(0, err.yawSd), pitch: rng.gauss(0, err.pitchSd), speedFrac: rng.gauss(0, err.speedSdFrac) });
	const toFloor = timeToHeight(HAND_HEIGHT, v.z, state.rs.ballDiameterM / 2, state.rs.gravityMps2) ?? 0.5;
	const segment = segmentFromVelocity(shooter.pos, HAND_HEIGHT, v, start, start + Math.max(0.05, toFloor), state.rs.gravityMps2);
	state.ball = { kind: "flight", by: shooter.id, side, purpose: "shot", from: { ...shooter.pos }, to: { ...segment.to },
		releaseT: start, arriveT: segment.endT, intended: null, copingBearing: null,
		...(context === "shootout" ? { timeBase: "elapsed" as const } : {}),
		trajectory: [segment],
		resolution: { kind: "stillShot", side, shooter: shooter.id, context, bearing } };
	constrainFlight(state);
	if (context === "major") {
		state.keepStopped = false;
		state.omega = state.rs.rotationDegPerSec * state.dir;
		state.phase = "play";
		sink.emit({ kind: "clockStart" });
	}
};

/** The Still Shot has arrived: `made` was read at the drum face by the flight resolver. */
export const finishStillShot = (state: MatchState, sink: EventSink, rng: Rng, made: boolean, entryHeading: number): boolean => {
	if (state.ball.kind !== "flight" || state.ball.resolution.kind !== "stillShot") return false;
	const flight = state.ball;
	if (flight.resolution.kind !== "stillShot") return false;
	const { side, shooter: shooterId, context } = flight.resolution;
	const shooter = player(state, shooterId);
	sink.emit({ kind: "stillShot", side, shooter: shooter.id, made, context, bearing: entryHeading });
	if (made) {
		sink.score = side === "home" ? [sink.score[0] + state.rs.insidePoints, sink.score[1]] : [sink.score[0], sink.score[1] + state.rs.insidePoints];
		state.score = [sink.score[0], sink.score[1]];
		sink.emit({
			kind: "score",
			side,
			player: shooter.id,
			value: state.rs.insidePoints,
			points: state.rs.insidePoints,
			headingAtEntry: entryHeading,
			deflected: false,
			radiusM: state.rs.cinderRadiusM,
			radiusBin: Math.floor(state.rs.cinderRadiusM / 0.5) * 0.5,
			offsetDeg: 0,
			offsetBin: 0,
			inCone: true,
			kicked: false,
		});
	}
	state.keepStopped = context === "shootout";
	state.omega = context === "shootout" ? 0 : state.rs.rotationDegPerSec * state.dir;
	for (const s of ["home", "away"] as const) state.teams[s].occupancySuspendedUntilT = state.t + OCCUPANCY_SUSPENSION;
	if (made) {
		const transit = Math.max(1.2, Math.min(1.8, rng.gauss(state.rs.transitSeconds, 0.12)));
		state.ball = { kind: "transit", enteredT: state.t, exitT: state.t + transit, entryHeading, scoredBy: side };
	} else if (state.ball.kind === "flight") {
		// Off the drum: a dead rebound from the contact point.
		const sample = sampleBall(state);
		launchRebound(state, flight.to, sample.height, sample.velocity, "stillMiss", shooter.id, side, true, flight.timeBase === "elapsed" ? state.elapsedSec : state.t);
		if (context === "shootout" && state.ball.kind === "flight") state.ball.timeBase = "elapsed";
	}
	return made;
};

/** Re-enter an excluded player through the gate into their vacated slot (10.3). */
export const reenter = (state: MatchState, sink: EventSink, p: PlayerLive): void => {
	const team = state.teams[p.side];
	p.excludedUntilT = null;
	p.lastHeading = state.heading;
	const vacant = SLOT_IDS.find((s) => team.slots[s] === null && s !== "W") ?? SLOT_IDS.find((s) => team.slots[s] === null) ?? null;
	if (vacant) {
		team.slots[vacant] = p.id;
		p.slot = vacant;
	}
	startGateTransition(state, p, "entering");
	sink.emit({ kind: "exclusionEnd", side: p.side, player: p.id });
};

export const gatePoint = (state: MatchState, side: Side): Vec2 => vecOf({ r: state.rs.pitchRadiusM - 0.4, bearing: state.teams[side].gateBearing });

export const slotVacant = (state: MatchState, side: Side, slot: SlotId): boolean => state.teams[side].slots[slot] === null;

export const wardenOffset = (state: MatchState, w: PlayerLive): number => signedDelta(state.heading, polarOf(w.pos).bearing) * state.dir;
