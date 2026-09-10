/**
 * The per-tick flight resolver: hands, the Window, the venue, the floor.
 *
 * Until engine 0.3 a flight's fate was drawn at release and the flight was
 * bent to match it; the physics could only veto. Here the loop asks, for the
 * slice of a flight that this tick covers: did a hand reach it (the earliest
 * first, id order on a tie), and with what quality; did it arrive at the drum
 * face, and what did the Window look like at that instant; did it meet the
 * coping, the roof or the floor. Contacts draw their quality on the main
 * stream at the contact instant; nothing else here draws. The resolver
 * updates the physical ball (truncating at a hand, relaunching off a palm,
 * rebounding off a surface, coming to rest on the floor) and returns the
 * sporting fact for the loop to record and emit.
 */

import { centerOf } from "../../attributes/centers";
import { z50 } from "../../attributes/scale";
import { wrapDeg, hypot } from "../../geometry/angles";
import { BALL_COR, WINDOW_SILL_M } from "../../geometry/constants";
import type { Rng } from "../../rng/Rng";
import { fatigueEffects } from "../../tactics/fatigue";
import { windowCrossing, type Crossing } from "../physics/aperture";
import { catchPosture, type CatchPosture } from "../physics/catch";
import { catchQuality, gradeCatch, handPlacementSd, interceptQuality, laneHandSd } from "../physics/execution";
import { perturbLaunch, segmentFromVelocity, timeToHeight, type Vec3 } from "../physics/launch";
import { contactAt, reachOf, type Reach } from "../physics/reach";
import { reflect } from "../physics/surfaces";
import { reachM } from "./actions/shot";
import { constrainFlight, launchRebound, sampleTrajectory, trajectorySegment } from "./ballMotion";
import { BLOCK_COR, BLOCK_TANGENT, BOUNCE_TANGENT, FINGER_R, FUMBLE_COR, GROUND_DECEL, HAND_SETTLE_SEC, HAND_SPEED, HAND_UP_M, LEAP_ARC_STEP, LEAP_GRAVITY, LEAP_HAND_PENALTY, LEAP_LOAD_SEC, LEAP_MIN_NOTICE, LEAP_REACH_BASE, LEAP_REACH_GAIN, PALM_R, PASS_BOUNCES, PLUG_P, REACQUIRE_HAND, SPOUT_DECEL, TIP_DEFLECT_RAD, WARDEN_SET_RANGE } from "./constants";
import { dist, leapHeightAt, onPitchPlayers, otherSide, player, radiusOf, type BallTrajectorySegment, type CatchRecord, type FlightContactKind, type FlightState, type GroundOrigin, type MatchState, type PlayerLive, type ShotAttempt, type ShotOutcomeKind, type SpoutBall, type Vec2 } from "./state";

export type FlightOutcome =
	/** A shot (or a blocked shot's rebound) through the Window. */
	| { kind: "score"; entryHeading: number; deflected: boolean; tipped: boolean }
	/** A shot's fate is known and it did not score; the ball has already been relaunched or grounded, or waits at the coping when `overCoping`. */
	| { kind: "shot"; outcome: ShotOutcomeKind; blocker: string | null; overCoping: boolean }
	/** A receiver held a pass, or -- `loose` -- somebody took a ball nobody threw to him out of the air;
	 * a scavenged blocked or missed shot carries its waiting `shot` so the loop can emit it. */
	| { kind: "caught"; by: string; catch: CatchRecord; loose?: { origin: GroundOrigin; shot?: { attempt: ShotAttempt; outcome: ShotOutcomeKind; blocker: string | null }; spout?: SpoutBall } }
	| { kind: "intercepted"; by: string }
	| { kind: "fumbled"; by: string }
	| { kind: "knocked"; by: string }
	/** A pass nobody held: incomplete; the ball is loose, grounded, or at the coping when `overCoping`. */
	| { kind: "passEnded"; overCoping: boolean }
	/** A loose ball came to the floor or the coping. */
	| { kind: "looseEnded"; overCoping: boolean }
	| { kind: "recoverEnded" }
	| { kind: "stillShot"; made: boolean; entryHeading: number }
	| null;

export interface FlightStep {
	outcome: FlightOutcome;
	/** The Warden whose reach over the Collar went inside the Throat (5.4, B.7). */
	plugging: string | null;
}

interface Candidate {
	p: PlayerLive;
	t: number;
	role: "warden" | "blocker" | "receiver" | "interceptor" | "scavenger";
	reach: Reach;
}

const EPS = 1e-9;

const velocityAt = (f: FlightState, t: number): Vec3 => sampleTrajectory(f.trajectory!, t).velocity;

/** Truncate the flight at `t`, so the ball is where the hand met it. */
const truncateAt = (f: FlightState, t: number): void => {
	const segs = f.trajectory!;
	for (let i = 0; i < segs.length; i++) {
		const seg = segs[i]!;
		if (t > seg.endT + EPS) continue;
		const at = sampleTrajectory([seg], t);
		f.trajectory = [...segs.slice(0, i), trajectorySegment(seg.from, at.pos, seg.startT, t, seg.startHeight, at.height, seg.gravity)];
		f.to = at.pos;
		f.arriveT = t;
		f.contactSurface = undefined;
		f.overCoping = undefined;
		return;
	}
};

const roleOf = (f: FlightState, s: MatchState, p: PlayerLive): Candidate["role"] | null => {
	if (p.id === f.by) return null;
	if (f.resolution.kind === "shot") {
		if (p.side === f.side) return null;
		return p.isWarden && radiusOf(p.pos) <= s.rs.ringRadiusM + 0.3 ? "warden" : "blocker";
	}
	if (f.resolution.kind === "pass") {
		if (p.id === f.resolution.receiver) return "receiver";
		return p.side === f.side ? null : "interceptor";
	}
	// A ball nobody owns is anybody's: a rebound, a knock-down, a bobble, a blocked shot.
	// Not a recover (3.4: the ball is his to pick up) and not a Still Shot.
	if (f.resolution.kind === "loose") return "scavenger";
	return null;
};

const handReach = (p: PlayerLive, role: Candidate["role"], t: number): Reach => {
	const base = reachOf(p.attrs);
	// Whatever the athlete's feet are doing, the hands go up with the body: a leap is
	// worth exactly the height it has given him at the instant the ball is there.
	const heightM = base.heightM + leapHeightAt(p, t);
	if (role === "warden") return { radiusM: reachM(p.attrs) * fatigueEffects(p.fatigue).reachMult, heightM };
	return { radiusM: base.radiusM, heightM };
};

/** How high this athlete's leap goes, m, and how long it lasts. One number under
 * gravity: a peak and an airtime cannot be chosen independently.
 *
 * The peak is the league's gravity acting on the same push off the floor, not a
 * height picked per gravity. What an athlete owns is the speed he leaves the
 * ground at -- that is muscle, and the moon does not give him more of it -- so
 * the Earth peak fixes `v0 = sqrt(2 g0 h0)` once and every other gravity gets
 * the height that take-off actually buys there. On the moon that is six times
 * as high and six times as long, which is the whole point of the setting. */
export const leapArc = (attrs: PlayerLive["attrs"], gravity: number = LEAP_GRAVITY): { peakM: number; durationSec: number } => {
	const earthPeak = LEAP_REACH_BASE + LEAP_REACH_GAIN * (attrs.acceleration / 100);
	const peakM = (earthPeak * LEAP_GRAVITY) / gravity;
	return { peakM, durationSec: 2 * Math.sqrt((2 * peakM) / gravity) };
};

/**
 * Who leaves the floor on this tick.
 *
 * A leap is decided off the read the athlete has already had to make, before the
 * hands are wanted, and it is not taken back. The arc is walked step by step rather
 * than asked about only at its top, because an athlete is above his standing reach
 * for most of a leap and a ball crossing early in one is as gettable as a ball
 * crossing at the peak. Two questions, in order: is the ball ever inside the hands
 * the arc would give him, and was it inside the ones he has with his feet down at
 * any point of it? Nobody leaps for a ball they could simply have taken, and nobody
 * leaps for one a leap does not reach either -- which is what keeps this off every
 * contest that was already being resolved correctly.
 *
 * Draws nothing. It reads the analytic trajectory, which is known at release, and
 * the athlete's own velocity, which is what he will still be carrying in the air.
 */
export const commitLeaps = (s: MatchState, t: number): void => {
	const f = s.ball;
	if (f.kind !== "flight" || !f.trajectory || !f.hands) return;
	// A leap is carried on the running clock, because that is the clock the athlete's
	// own body is on. A flight resolved against elapsed seconds is a restart, where
	// nobody is contesting anything and the two clocks do not agree.
	if (f.timeBase) return;
	const touched = new Set((f.contacts ?? []).map((c) => c.by));
	for (const id of Object.keys(f.hands).sort()) {
		if (touched.has(id)) continue;
		const p = s.players.get(id);
		if (!p || !p.onPitch || p.air || p.dismissed || p.transition || p.excludedUntilT !== null || p.mode === "gate" || p.mode === "off") continue;
		if (p.rootedUntilT !== undefined && t < p.rootedUntilT) continue;
		if (t < f.hands[id]! + LEAP_LOAD_SEC) continue;
		const role = roleOf(f, s, p);
		if (!role) continue;
		const standing = handReach(p, role, t);
		const arc = leapArc(p.attrs, s.rs.gravityMps2);
		if (t + LEAP_MIN_NOTICE > f.arriveT + EPS) continue;
		// Both questions are asked against where he will be, which in the air is where
		// his own velocity puts him: he carries it and steers nothing.
		const steps = Math.max(2, Math.round(arc.durationSec / LEAP_ARC_STEP));
		let takeOff: boolean | null = null;
		for (let i = 1; i < steps && takeOff === null; i++) {
			const lo = t + (arc.durationSec * (i - 1)) / steps;
			const hi = t + (arc.durationSec * i) / steps;
			if (lo > f.arriveT + EPS) break;
			const at = { x: p.pos.x + p.vel.x * (lo - t), y: p.pos.y + p.vel.y * (lo - t) };
			const u = i / steps;
			const raised = { radiusM: standing.radiusM, heightM: standing.heightM + 4 * arc.peakM * u * (1 - u) };
			for (const seg of f.trajectory) {
				const a = Math.max(lo, seg.startT);
				const b = Math.min(hi, seg.endT);
				if (b < a) continue;
				if (contactAt(seg, a, b, at, standing) !== null) { takeOff = false; break; }
				if (contactAt(seg, a, b, at, raised) !== null) { takeOff = true; break; }
			}
		}
		if (takeOff) p.air = { fromT: t, from: { ...p.pos }, peakM: arc.peakM, durationSec: arc.durationSec };
	}
};

/** Hand candidates in the slice (t0, t1], earliest first, id order on a tie. */
const candidates = (s: MatchState, f: FlightState, t0: number, t1: number): Candidate[] => {
	const out: Candidate[] = [];
	if (!f.hands || !f.trajectory) return out;
	const touched = new Set((f.contacts ?? []).map((c) => c.by));
	for (const [id, reactAt] of Object.entries(f.hands)) {
		if (touched.has(id)) continue;
		const p = s.players.get(id);
		if (!p || !p.onPitch || p.dismissed || p.transition || p.excludedUntilT !== null || p.mode === "gate" || p.mode === "off") continue;
		const role = roleOf(f, s, p);
		if (!role) continue;
		// `t0` is this flight's own clock, and the leap height is on the running one.
		// They are the same clock for every flight that can have a leaper in it: an
		// elapsed-clock flight is a restart, `commitLeaps` refuses to start a leap on
		// one, and the integrator has already landed everybody by the time the clock
		// stopped. Nobody is ever in the air with these two disagreeing.
		const reach = handReach(p, role, t0);
		// The hand starts HAND_UP_M out from the body and travels the rest at HAND_SPEED once the player has reacted; a set Warden's arm is already out.
		const set = role === "warden" && dist(p.pos, player(s, f.by).pos) <= WARDEN_SET_RANGE;
		const ready = reactAt + (set ? 0 : Math.max(0, reach.radiusM - HAND_UP_M) / HAND_SPEED);
		for (const seg of f.trajectory) {
			if (seg.endT < t0 - EPS || seg.startT > t1 + EPS) continue;
			const entry = contactAt(seg, Math.max(t0, ready), t1, p.pos, reach);
			if (entry === null) continue;
			// A receiver takes the ball where it comes closest to his body, not where it
			// first touches his fingertips: a pass thrown at the chest is caught at the
			// chest. The instant is deferred to a later slice while the ball is still on
			// its way in, and a defender's hand between here and there is resolved first.
			// A defender's or a scavenger's hand goes to the first touch: he wants it now.
			const t = role === "receiver" ? closestApproach(seg, entry, p.pos, reach) : entry;
			if (t > t1 + EPS) break;
			out.push({ p, t, role, reach });
			break;
		}
	}
	return out.sort((a, b) => a.t - b.t || (a.p.id < b.p.id ? -1 : 1));
};

/**
 * The instant on `seg`, at or after `entry`, at which the ball is nearest the body in
 * plan while still inside the reach: the closest approach, clamped to the interval the
 * ball is inside. A ball already receding at `entry` (it dropped into reach from above)
 * is taken at `entry`.
 */
const closestApproach = (seg: BallTrajectorySegment, entry: number, pos: Vec2, reach: Reach): number => {
	const duration = Math.max(1e-9, seg.endT - seg.startT);
	const vx = (seg.to.x - seg.from.x) / duration;
	const vy = (seg.to.y - seg.from.y) / duration;
	const a = vx * vx + vy * vy;
	if (a < 1e-12) return entry;
	const px = seg.from.x - pos.x;
	const py = seg.from.y - pos.y;
	const tc = seg.startT - (px * vx + py * vy) / a;
	if (tc <= entry) return entry;
	// The last instant inside the envelope: the far root of the same quadratic.
	const b = 2 * (px * vx + py * vy);
	const c = px * px + py * py - reach.radiusM * reach.radiusM;
	const disc = b * b - 4 * a * c;
	const exit = disc < 0 ? entry : Math.min(seg.endT, seg.startT + (-b + Math.sqrt(disc)) / (2 * a));
	const t = Math.max(entry, Math.min(tc, exit));
	// A ball still rising can be out of reach overhead by the time it is nearest: it is taken on the way in.
	return sampleTrajectory([seg], t).height <= reach.heightM ? t : entry;
};

const record = (f: FlightState, by: string, atT: number, kind: FlightContactKind): void => {
	(f.contacts ??= []).push({ by, atT, kind });
	if (kind !== "miss") f.touch = { by, atT, resolved: true, kind };
};

/** The posture a hand at `at` takes the ball in, read off resolved state. */
const postureOf = (s: MatchState, p: PlayerLive, at: ReturnType<typeof sampleTrajectory>, reach: Reach): CatchPosture =>
	catchPosture({
		receiver: { pos: p.pos, vel: p.vel },
		ball: { pos: at.pos, height: at.height, velocity: at.velocity },
		reach,
		markers: onPitchPlayers(s, otherSide(p.side)).map((d) => ({ pos: d.pos, shadowing: d.attrs.shadowing })),
	});

const catchRecord = (grade: "clean" | "bobble", posture: CatchPosture, loose: boolean): CatchRecord => ({
	grade, extension: posture.extension, side: posture.side, blind: posture.blind, hands: posture.hands, relSpeed: posture.relSpeed, ...(loose ? { loose: true as const } : {}),
});

/** A hand at the ball. Returns the outcome when the contact settles the flight, null when the ball flies on. */
const resolveContact = (s: MatchState, rng: Rng, f: FlightState, c: Candidate, plugging: { id: string | null }): { outcome: FlightOutcome; changed: boolean } => {
	const at = sampleTrajectory(f.trajectory!, c.t);
	const v = at.velocity;
	if (c.role === "warden" || c.role === "blocker") {
		if (f.resolution.kind !== "shot") return { outcome: null, changed: false };
		// How much time the hand had in hand before the ball arrived.
		const reactAt = f.hands![c.p.id]!;
		const set = c.role === "warden" && dist(c.p.pos, player(s, f.by).pos) <= WARDEN_SET_RANGE;
		// A set Warden's arm is already out over the Collar, so the rushed term (a hand still travelling) does not apply to him however quick the shot.
		const travel = set ? 0 : Math.max(0, c.reach.radiusM - HAND_UP_M) / HAND_SPEED;
		const spare = set ? Math.max(HAND_SETTLE_SEC, c.t - reactAt) : c.t - reactAt - travel;
		// A Warden still reacquiring after a band switch does not know whose hands to read; the arm goes up as fast but lands worse (10.3).
		const reacquiring = c.role === "warden" && s.t < c.p.reacquireUntilT;
		// A hand at the top of a leap has no planted foot under it to correct against.
		const airborne = c.p.air ? 1 + LEAP_HAND_PENALTY : 1;
		const placement = rng.gauss(0, handPlacementSd(c.p.attrs, spare) * (reacquiring ? 1 + REACQUIRE_HAND : 1) * airborne);
		const off = Math.abs(placement);
		if (off >= FINGER_R) {
			record(f, c.p.id, c.t, "miss");
			return { outcome: null, changed: false };
		}
		if (c.role === "warden" && rng.chance(Math.max(0, PLUG_P * (1 - z50(c.p.attrs.discipline, centerOf("discipline")))))) plugging.id = c.p.id;
		if (off < PALM_R) {
			// A palm: the ball comes off the hand, loose, and the shot waits for its fate (4.4).
			record(f, c.p.id, c.t, "palm");
			const r = Math.max(1e-6, dist(c.p.pos, at.pos));
			const n: Vec3 = { x: (at.pos.x - c.p.pos.x) / r, y: (at.pos.y - c.p.pos.y) / r, z: 0 };
			const out = reflect(v, n, BLOCK_COR, BLOCK_TANGENT);
			const attempt = f.resolution.attempt;
			const outcome: ShotOutcomeKind = c.role === "warden" ? "blocked_warden" : "blocked_other";
			const touch = f.touch;
			launchRebound(s, at.pos, at.height, out, "block", c.p.id, c.p.side, false, c.t, c.p.id);
			if (s.ball.kind === "flight") {
				s.ball.resolution = { kind: "loose", origin: "block", shot: { attempt, outcome, blocker: c.p.id } };
				if (touch) s.ball.touch = touch;
				if (f.timeBase) s.ball.timeBase = f.timeBase;
			}
			return { outcome: null, changed: true };
		}
		// A fingertip: a small deflection, the flight goes on (B.1).
		record(f, c.p.id, c.t, "tip");
		const tipped = perturbLaunch(v, { yaw: rng.gauss(0, TIP_DEFLECT_RAD), pitch: rng.gauss(0, TIP_DEFLECT_RAD), speedFrac: 0 });
		relaunch(s, f, at.pos, at.height, tipped, c.t);
		f.resolution.tipped = true;
		return { outcome: null, changed: true };
	}
	if (c.role === "receiver" || c.role === "scavenger") {
		const loose = c.role === "scavenger";
		const posture = postureOf(s, c.p, at, c.reach);
		// A ball taken off the floor is taken worse: there is no second hand to bring to
		// it and no base to absorb it on. The leap bought the contact, not the catch.
		const q = catchQuality(c.p.attrs, c.p.fatigue, posture, loose);
		const airborne = (p: number): number => (c.p.air ? p / (p + (1 - p) * (1 + LEAP_HAND_PENALTY)) : p);
		const grade = gradeCatch(rng.next(), { hold: airborne(q.hold), clean: airborne(q.clean) });
		if (grade !== "fumble") {
			record(f, c.p.id, c.t, "catch");
			truncateAt(f, c.t);
			const res = f.resolution;
			const held = catchRecord(grade, posture, loose);
			if (res.kind === "loose") return { outcome: { kind: "caught", by: c.p.id, catch: held, loose: { origin: res.origin, ...(res.shot ? { shot: res.shot } : {}), ...(res.spout ? { spout: res.spout } : {}) } }, changed: true };
			return { outcome: { kind: "caught", by: c.p.id, catch: held }, changed: true };
		}
		record(f, c.p.id, c.t, "fumble");
		const touch = f.touch;
		const spilled = f.resolution.kind === "loose" ? f.resolution : null;
		// A fumbled pass is charged to the man who dropped it; a fumbled loose ball stays whatever it was.
		launchRebound(s, at.pos, at.height, { x: v.x * FUMBLE_COR, y: v.y * FUMBLE_COR, z: Math.max(0.3, Math.abs(v.z) * FUMBLE_COR) }, spilled?.origin ?? "drop", loose ? f.by : c.p.id, loose ? f.side : c.p.side, false, c.t, c.p.id);
		if (s.ball.kind === "flight") {
			if (spilled?.shot) s.ball.resolution = { kind: "loose", origin: spilled.origin, shot: spilled.shot };
			if (touch) s.ball.touch = touch;
			if (f.timeBase) s.ball.timeBase = f.timeBase;
		}
		return { outcome: loose ? null : { kind: "fumbled", by: c.p.id }, changed: true };
	}
	// An interceptor's hand on a pass: the hand must land on the ball's line, then take it.
	const reactAt = f.hands![c.p.id]!;
	const spare = c.t - reactAt - Math.max(0, c.reach.radiusM - HAND_UP_M) / HAND_SPEED;
	const placement = Math.abs(rng.gauss(0, laneHandSd(c.p.attrs, spare) * (c.p.air ? 1 + LEAP_HAND_PENALTY : 1)));
	if (placement >= FINGER_R) {
		record(f, c.p.id, c.t, "miss");
		return { outcome: null, changed: false };
	}
	const q = interceptQuality(c.p.attrs, c.p.fatigue);
	if (placement < PALM_R && rng.chance(q.pClean)) {
		record(f, c.p.id, c.t, "intercept");
		truncateAt(f, c.t);
		return { outcome: { kind: "intercepted", by: c.p.id }, changed: true };
	}
	if (placement < PALM_R || rng.chance(q.pKnock)) {
		record(f, c.p.id, c.t, "knock");
		const touch = f.touch;
		// Knocked down: loose, still the passer's ball to lose (a defending pickup is his turnover).
		launchRebound(s, at.pos, at.height, { x: v.x * FUMBLE_COR, y: v.y * FUMBLE_COR, z: -Math.abs(v.z) * FUMBLE_COR - 0.5 }, "drop", f.by, f.side, false, c.t, c.p.id);
		if (s.ball.kind === "flight") {
			if (touch) s.ball.touch = touch;
			if (f.timeBase) s.ball.timeBase = f.timeBase;
		}
		return { outcome: { kind: "knocked", by: c.p.id }, changed: true };
	}
	record(f, c.p.id, c.t, "miss");
	return { outcome: null, changed: false };
};

/** Continue the same flight from a contact point with a new velocity. */
const relaunch = (s: MatchState, f: FlightState, at: Vec2, height: number, v: Vec3, t: number): void => {
	const toFloor = timeToHeight(height, v.z, s.rs.ballDiameterM / 2, s.rs.gravityMps2) ?? 0.01;
	const seg = segmentFromVelocity(at, height, v, t, t + Math.max(0.01, toFloor), s.rs.gravityMps2);
	f.from = { ...at };
	f.to = { ...seg.to };
	f.releaseT = t;
	f.arriveT = seg.endT;
	f.trajectory = [seg];
	f.contactSurface = undefined;
	f.overCoping = undefined;
	constrainFlight(s);
};

const surfaceBounce = (s: MatchState, f: FlightState, now: number): void => {
	const at = sampleTrajectory(f.trajectory!, f.arriveT);
	const v = at.velocity;
	if (f.contactSurface === "roof") {
		launchRebound(s, at.pos, at.height, { ...v, z: Math.abs(v.z) * BALL_COR }, "loose", f.by, f.side, false, f.arriveT);
	} else {
		const r = radiusOf(at.pos) || 1;
		const nx = at.pos.x / r;
		const ny = at.pos.y / r;
		const dot = v.x * nx + v.y * ny;
		launchRebound(s, at.pos, at.height, { x: v.x - 2 * dot * nx, y: v.y - 2 * dot * ny, z: v.z }, "loose", f.by, f.side, true, f.arriveT);
	}
	void now;
};

const ground = (s: MatchState, f: FlightState, now: number, origin: "miss" | "drop" | "block" | "stillMiss" | "loose" | "spout" | "spin"): void => {
	const at = sampleTrajectory(f.trajectory!, f.arriveT);
	// An angled ejection nobody took out of the air lands and rolls on, and it is
	// still the Spout's ball when it does: it keeps the side that scored, the lip
	// clock the arrival gap is measured from, and the Spout's own gentler roll.
	const spout = f.resolution.kind === "loose" ? f.resolution.spout : undefined;
	s.ball = { kind: "ground", pos: at.pos, vel: { x: at.velocity.x, y: at.velocity.y }, lastTouch: f.by, lastTouchSide: f.side, sinceT: now,
		fromSpout: spout?.afterScoreBy ?? null, decel: spout ? SPOUT_DECEL : GROUND_DECEL, origin, ...(spout ? { lipT: spout.lipT } : {}) };
};

const missKind = (crossing: Crossing, s: MatchState): ShotOutcomeKind => {
	if (crossing?.kind === "throat") return "rim";
	if (crossing?.kind === "drum" && Math.abs(crossing.lateralM) <= s.rs.windowWidthM / 2 + s.rs.ballDiameterM && crossing.heightM < WINDOW_SILL_M + s.rs.ballDiameterM / 2) return "miss_short";
	return "miss_wide";
};

/**
 * Resolve the slice (t0, t1] of the flight in `s.ball`. `now` is the flight's
 * clock at `t1` (running or elapsed). Returns the sporting fact, if any.
 */
export const stepFlight = (s: MatchState, rng: Rng, t0: number, t1: number): FlightStep => {
	const plugging = { id: null as string | null };
	if (s.ball.kind !== "flight" || !s.ball.trajectory) return { outcome: null, plugging: null };
	// 1. Hands, earliest first; a hand that changes the flight ends the slice's contacts.
	for (let guard = 0; guard < 16; guard++) {
		const f = s.ball;
		if (f.kind !== "flight") break;
		const list = candidates(s, f, t0, t1);
		const first = list[0];
		if (!first) break;
		const r = resolveContact(s, rng, f, first, plugging);
		if (r.outcome) return { outcome: r.outcome, plugging: plugging.id };
		if (r.changed) break;
	}
	const f = s.ball;
	if (f.kind !== "flight" || !f.trajectory) return { outcome: null, plugging: plugging.id };
	if (t1 < f.arriveT - EPS) return { outcome: null, plugging: plugging.id };
	// 2. The flight has arrived somewhere.
	const now = t1;
	const headingAtT = (t: number): number => (s.keepStopped ? s.heading : wrapDeg(s.heading + s.omega * (t - now)));
	const last = f.trajectory[f.trajectory.length - 1]!;
	const res = f.resolution;
	if (f.contactSurface === "drum") {
		const crossing = windowCrossing(last, last.startT - 1, f.arriveT + 1e-6, headingAtT, s.rs);
		if (res.kind === "stillShot") {
			const made = crossing?.kind === "score";
			return { outcome: { kind: "stillShot", made, entryHeading: crossing?.entryHeading ?? headingAtT(f.arriveT) }, plugging: plugging.id };
		}
		if (res.kind === "shot") {
			if (crossing?.kind === "score") return { outcome: { kind: "score", entryHeading: crossing.entryHeading, deflected: res.deflected, tipped: res.tipped }, plugging: plugging.id };
			const outcome = missKind(crossing, s);
			const at = sampleTrajectory(f.trajectory, f.arriveT);
			launchRebound(s, at.pos, at.height, at.velocity, "miss", f.by, f.side, true, f.arriveT);
			return { outcome: { kind: "shot", outcome, blocker: null, overCoping: false }, plugging: plugging.id };
		}
		if (res.kind === "loose" && res.shot && crossing?.kind === "score") {
			return { outcome: { kind: "score", entryHeading: crossing.entryHeading, deflected: true, tipped: false }, plugging: plugging.id };
		}
		const shot = res.kind === "loose" ? res.shot : undefined;
		surfaceBounce(s, f, now);
		if (shot) return { outcome: { kind: "shot", outcome: shot.outcome, blocker: shot.blocker, overCoping: false }, plugging: plugging.id };
		return { outcome: res.kind === "pass" ? { kind: "passEnded", overCoping: false } : null, plugging: plugging.id };
	}
	if (f.contactSurface === "coping" || f.contactSurface === "roof") {
		if (f.overCoping) {
			if (res.kind === "shot") return { outcome: { kind: "shot", outcome: "miss_wide", blocker: null, overCoping: true }, plugging: plugging.id };
			if (res.kind === "loose") return { outcome: res.shot ? { kind: "shot", outcome: res.shot.outcome, blocker: res.shot.blocker, overCoping: true } : { kind: "looseEnded", overCoping: true }, plugging: plugging.id };
			return { outcome: { kind: "passEnded", overCoping: true }, plugging: plugging.id };
		}
		const shot = res.kind === "loose" ? res.shot : undefined;
		surfaceBounce(s, f, now);
		if (res.kind === "shot") return { outcome: { kind: "shot", outcome: "miss_wide", blocker: null, overCoping: false }, plugging: plugging.id };
		if (shot) return { outcome: { kind: "shot", outcome: shot.outcome, blocker: shot.blocker, overCoping: false }, plugging: plugging.id };
		return { outcome: res.kind === "pass" ? { kind: "passEnded", overCoping: false } : null, plugging: plugging.id };
	}
	// 3. The floor.
	if (res.kind === "recover") return { outcome: { kind: "recoverEnded" }, plugging: plugging.id };
	if (res.kind === "stillShot") {
		ground(s, f, s.t, "stillMiss");
		return { outcome: { kind: "stillShot", made: false, entryHeading: headingAtT(f.arriveT) }, plugging: plugging.id };
	}
	if (res.kind === "shot") {
		ground(s, f, s.t, "miss");
		return { outcome: { kind: "shot", outcome: "miss_short", blocker: null, overCoping: false }, plugging: plugging.id };
	}
	if (res.kind === "pass") {
		// A pass that meets the floor bounces on (a bounce pass, or a wall pass coming back low) before it is a ground ball.
		const at = sampleTrajectory(f.trajectory, f.arriveT);
		const bounces = (f.contacts ?? []).filter((c) => c.by === "floor").length;
		// Only a ball still on its way to the receiver bounces on; one past him is loose.
		const receiver = s.players.get(res.receiver);
		const ahead = receiver ? (receiver.pos.x - at.pos.x) * at.velocity.x + (receiver.pos.y - at.pos.y) * at.velocity.y > 0 : false;
		if (ahead && bounces < PASS_BOUNCES && Math.abs(at.velocity.z) > 1.5) {
			(f.contacts ??= []).push({ by: "floor", atT: f.arriveT, kind: "miss" });
			relaunch(s, f, at.pos, at.height, { x: at.velocity.x * BOUNCE_TANGENT, y: at.velocity.y * BOUNCE_TANGENT, z: Math.abs(at.velocity.z) * BALL_COR }, f.arriveT);
			return { outcome: null, plugging: plugging.id };
		}
		ground(s, f, s.t, "drop");
		return { outcome: { kind: "passEnded", overCoping: false }, plugging: plugging.id };
	}
	const shot = res.shot;
	ground(s, f, s.t, res.origin);
	if (shot) return { outcome: { kind: "shot", outcome: shot.outcome, blocker: shot.blocker, overCoping: false }, plugging: plugging.id };
	return { outcome: { kind: "looseEnded", overCoping: false }, plugging: plugging.id };
};

/** The Warden and every other opponent may get a hand on a shot; the Warden reads the release fastest. */
export const shotHands = (s: MatchState, shooter: PlayerLive, now: number, wardenReact: (w: PlayerLive) => number, otherReact: (d: PlayerLive) => number): Record<string, number> => {
	const hands: Record<string, number> = {};
	for (const d of onPitchPlayers(s, otherSide(shooter.side))) {
		hands[d.id] = now + (d.isWarden && radiusOf(d.pos) <= s.rs.ringRadiusM + 0.3 ? wardenReact(d) : otherReact(d));
	}
	return hands;
};

/** The receiver expects the ball; every opponent reads the lane after his own delay. */
export const passHands = (s: MatchState, passer: PlayerLive, receiver: PlayerLive, now: number, laneReact: (d: PlayerLive) => number): Record<string, number> => {
	const hands: Record<string, number> = { [receiver.id]: now };
	for (const d of onPitchPlayers(s, otherSide(passer.side))) hands[d.id] = now + laneReact(d);
	return hands;
};

export const flightPlayer = (s: MatchState, id: string): PlayerLive => player(s, id);
