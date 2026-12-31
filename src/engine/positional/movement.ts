/**
 * Off-ball movement: formation targets and the kinematic integrator.
 *
 * Targets come from each team's PlayCall as (radius, signed offset from the
 * heading), recomputed every tick in `track` mode so the whole formation
 * rotates with the Keep (section 10.2 "the Sweep"), or anchored to the
 * heading at possession start in `hold` mode until the rush trigger fires
 * (the accordion rhythm of stillness and rush). Defenders mark: the Warden
 * owns the axis and shades toward the carrier, shelf markers sit goal-side of
 * their man. The integrator clamps at the Collar (law 6.1), keeps bandless
 * players out of the Ring (5.1) and holds a fourth player at the Cinder line
 * (6.3) unless they are rushed. Before the spatial pass every attacker
 * stood on his formation point whoever was on it, a defender closed where his
 * man stood rather than where he was going, the sidestep chose its side from
 * a player id, and a line was a clamp rather than something a runner slowed
 * for; now an off-ball attacker chooses along his arc (spacing.ts), a closer
 * leads a moving man, a runner reads the closest approach of the bodies ahead
 * and brakes into the line he cannot cross.
 */

import { centerOf, type CenterRole } from "../../attributes/centers";
import { clamp, z50 } from "../../attributes/scale";
import { bearingFromOffset, offsetFromHeading, signedDelta, wrapDeg, hypot } from "../../geometry/angles";
import { laneReactionSec } from "../physics/execution";
import { timeUntilOpen } from "../../geometry/window";
import { zoneOf } from "../../geometry/zones";
import { accrueMovement, accrueOrbit, fatigueEffects, recoverBench } from "../../tactics/fatigue";
import type { FormationTarget } from "../../tactics/formations";
import { shooterTendency } from "../../tactics/intel";
import { SLOT_IDS, SLOT_ROLE, type SlotId } from "../../team/types";
import type { Side } from "../events";
import {
	ACCEL_BASE,
	ACCEL_GAIN,
	AVOID_CROSSING_SPEED,
	AVOID_DEAD_AHEAD_M,
	AVOID_HORIZON_SEC,
	AVOID_MARGIN_M,
	AVOID_STEER,
	BODY_DIAMETER_M,
	CLOSE_LEAD_RANGE_M,
	CLOSE_LEAD_SEC,
	CLOSE_LEAD_SWING,
	CLOSE_HOLD_M,
	CLOSE_SWAP_M,
	WARDEN_WAKE_BAND_DEG,
	COPING_MARGIN_M,
	GATE_CLEARANCE_M,
	LEAP_ROOT_SEC,
	ANCHOR_LEAD_DEG,
	ARRIVE_EASE_SEC,
	ARRIVE_SETTLE_M,
	CUT_EVAL_SEC,
	CUT_TRIGGER_M,
	DT,
	EDGE_SHADE_DEG,
	EXPLOIT_CUT_BONUS,
	HELP_REACT_SEC,
	HELP_TRIGGER_M,
	HOT_MARK_TIGHTEN,
	BALL_STANDOFF,
	SHELF_STANDOFF,
	MARK_STANDOFF,
	PASS_SPEED,
	CARRY_SPEED_MULT,
	COLLAR_CLEARANCE,
	RING_SPEED_BASE,
	RING_SPEED_GAIN,
	REPULSE_RANGE_M,
	REPULSE_SPEED,
	ROOTED_ACCEL,
	ROUTE_CLEARANCE_M,
	SPACING_EVAL_SEC,
	SPEED_FLOOR,
	SPRINT_SPEED,
	DENY_M,
	DENY_RANGE_M,
	WARDEN_CHEAT,
	WARDEN_REST_OFFSET_DEG,
	WARDEN_THREAT_DEG,
	WARDEN_TARGET_HYSTERESIS_DEG,
	WORKRATE_CHASE,
	CHASE_MULT_BASE,
	CHASE_MULT_MAX,
	CHASE_MULT_MIN,
	GROUNDBALL_CHASE,
} from "./constants";
import { interceptPoint, reachOf } from "../physics/reach";
import { believedPosition, chooseCut, markerOf } from "./marks";
import { pickUps, runOf, updateRuns } from "./runs";
import { chooseSpacing } from "./spacing";
import { dist, onPitchPlayers, otherSide, player, polarOf, radiusOf, vecOf, type MatchState, type PlayerLive, type Vec2, wardenOf } from "./state";

const atGate = (state: MatchState, p: PlayerLive): boolean =>
	Math.abs(signedDelta(polarOf(p.pos).bearing, state.teams[p.side].gateBearing)) <= 2;

/** Begin continuous gate travel without changing player position or legal eligibility. */
export const startGateTransition = (state: MatchState, p: PlayerLive, transition: "entering" | "leaving"): void => {
	p.transition = transition;
	p.mode = "gate";
	p.target = vecOf({ r: state.rs.pitchRadiusM + (transition === "leaving" ? 1 : -1), bearing: state.teams[p.side].gateBearing });
};

export const vmaxOf = (p: PlayerLive): number => {
	const fx = fatigueEffects(p.fatigue);
	return SPRINT_SPEED * fx.speedCap * (SPEED_FLOOR + (1 - SPEED_FLOOR) * (p.attrs.speed / 100));
};

const amaxOf = (p: PlayerLive): number => ACCEL_BASE + ACCEL_GAIN * (p.attrs.acceleration / 100);

/**
 * Where a man will be in `sec`. One on a run (runs.ts) has said where he is going, so he
 * is led to it: he speeds up toward the spot and stops there. Anyone else is carried on
 * at the pace he has now, because he picks a new point every half second; leading him to
 * the point he had put half as many passes again into defenders' hands.
 */
export const foresee = (state: MatchState, p: PlayerLive, sec: number): Vec2 => {
	const run = runOf(state, p);
	if (!run) return { x: p.pos.x + p.vel.x * sec, y: p.pos.y + p.vel.y * sec };
	const gap = dist(p.pos, run.at);
	if (gap < 1e-6) return { ...run.at };
	const ux = (run.at.x - p.pos.x) / gap;
	const uy = (run.at.y - p.pos.y) / gap;
	const v0 = Math.max(0, p.vel.x * ux + p.vel.y * uy);
	const vmax = Math.max(v0, vmaxOf(p));
	const amax = amaxOf(p);
	const ramp = Math.min(sec, (vmax - v0) / amax);
	const made = Math.min(gap, v0 * ramp + 0.5 * amax * ramp * ramp + vmax * (sec - ramp));
	return { x: p.pos.x + ux * made, y: p.pos.y + uy * made };
};

/** How far a Warden gets round the Ring in `sec` from a standing start, m. */
export const orbitReach = (p: PlayerLive, sec: number): number => {
	const v = ringCap(p);
	const a = amaxOf(p);
	return sec <= v / a ? 0.5 * a * sec * sec : v * sec - (v * v) / (2 * a);
};

/** Seconds for a man at rest to cover `d`, and stop there. */
export const runSec = (p: PlayerLive, d: number): number => {
	const v = vmaxOf(p);
	const a = amaxOf(p);
	return d <= (v * v) / a ? 2 * Math.sqrt(d / a) : d / v + v / a;
};

export const ringCap = (p: PlayerLive): number => (RING_SPEED_BASE + RING_SPEED_GAIN * (p.attrs.lateral / 100)) * fatigueEffects(p.fatigue).speedCap;

const targetVec = (state: MatchState, side: Side, ft: FormationTarget, holdHeading: number, rushing: boolean): Vec2 => {
	const heading = ft.mode === "hold" && !rushing ? holdHeading : state.heading;
	return vecOf({ r: ft.r, bearing: bearingFromOffset(heading, state.dir, ft.offsetDeg) });
};

/** Where the attacking slot `slot` of `side` currently is, if on the pitch. */
const slotPlayer = (state: MatchState, side: Side, slot: SlotId): PlayerLive | null => {
	const id = state.teams[side].slots[slot];
	if (!id) return null;
	const p = player(state, id);
	return p.onPitch ? p : null;
};

export const goalSideOf = (mark: Vec2, standoff: number): Vec2 => {
	const r = radiusOf(mark);
	if (r < 1e-6) return mark;
	const nr = Math.max(1.6, r - standoff);
	return { x: (mark.x / r) * nr, y: (mark.y / r) * nr };
};

/**
 * Where a closer of `closer.attrs.laneReading` expects a moving man to be: led
 * on his velocity by a beat that grows with the reading and shrinks with
 * contact, so a defender already on his man does not overshoot one about to stop.
 */
export const leadPoint = (mark: { pos: Vec2; vel: Vec2 }, closer: PlayerLive): Vec2 => {
	const d = dist(closer.pos, mark.pos);
	const lead = CLOSE_LEAD_SEC * (1 + CLOSE_LEAD_SWING * z50(closer.attrs.laneReading, centerOf("laneReading"))) * clamp(d / CLOSE_LEAD_RANGE_M, 0, 1);
	return { x: mark.pos.x + mark.vel.x * lead, y: mark.pos.y + mark.vel.y * lead };
};

/**
 * The man the Warden and the closing Pivot play: the carrier, or, while an opponent's
 * pass is in the air, where it is going. Before this they played the carrier only
 * while he held the ball, so every pass dropped them back to the formation for the
 * length of its flight and the catch brought them straight back: two turns of the body
 * per pass, about 1150 passes a match, and most of the Pivots' and the Warden's
 * target changes that were undone within 1.5 s.
 *
 * It is the receiver they play, where he will be when the ball gets to him. Until
 * 2026-12-24 it was `flight.to`, which is where the ball would come down if nobody
 * touched it: the floor or the coping metres past him, on average 30 degrees round
 * from the catch, so every pass sent the Warden the wrong way. Nothing is drawn.
 */
const playedCarrier = (state: MatchState, side: Side, d: PlayerLive): { id: string; pos: Vec2; vel: Vec2 } | null => {
	const b = state.ball;
	if (b.kind === "held") return player(state, b.by);
	if (b.kind === "flight" && b.purpose === "pass" && b.side !== side && b.intended !== null) {
		// He has to see where it is going first. He used to set off for the receiver on the tick it left the hand.
		if (state.t - b.releaseT < laneReactionSec(d.attrs)) return player(state, b.by);
		const m = player(state, b.intended);
		const left = Math.max(0, dist(b.from, m.pos) / PASS_SPEED - (state.t - b.releaseT));
		return { id: m.id, pos: { x: m.pos.x + m.vel.x * left, y: m.pos.y + m.vel.y * left }, vel: { x: 0, y: 0 } };
	}
	return null;
};

/**
 * Where the Warden of `side` wants to stand, as an offset from `heading`, with `c` on the ball: a share of the way to the
 * carrier (10.4 "own the axis"), shaded to the edge that man likes, and cheated toward the opposing Warden. With the ball too
 * wide to be shot it is the man beside him who matters, and with nobody there he stays put: null. His own movement and the
 * price of a pass (`pScoreFrom`) read this one rule; the price used to put him square on the ball, and promised breaks twice
 * the look they brought. `band` widens the rest line for a Warden already moving.
 */
export const wardenPost = (state: MatchState, side: Side, c: { id: string; pos: Vec2 }, heading = state.heading, band = 0): { offset: number; on: string } | null => {
	const team = state.teams[side];
	const half = state.rs.practicalHalfAngleDeg;
	const co = offsetFromHeading(polarOf(c.pos).bearing, heading, state.dir);
	const rival = wardenOf(state, otherSide(side));
	const ro = rival && rival.id !== c.id ? offsetFromHeading(polarOf(rival.pos).bearing, heading, state.dir) : null;
	const threat = rival !== null && ro !== null && Math.abs(ro) <= half + WARDEN_THREAT_DEG;
	// Nobody can shoot from there, but the ball can be thrown to the man beside him, whom only he can guard (6.2).
	if (Math.abs(co) > WARDEN_REST_OFFSET_DEG + band) return threat ? { offset: ro, on: rival.id } : null;
	const shade = Math.max(-half, Math.min(half, co));
	// He shades by the shooter's own edge tendency once he has seen enough of him.
	const offset = Math.max(-half, Math.min(half, shade * (1 - 0.6 * team.defenceCall.ownAxis) + EDGE_SHADE_DEG * shooterTendency(team.intel, c.id)));
	return { offset: threat ? offset + WARDEN_CHEAT * (ro - offset) : offset, on: c.id };
};

/** Update the rush flag: the formation starts moving when the shelf's target opens within rushLeadSec. */
const updateRush = (state: MatchState, side: Side): void => {
	const team = state.teams[side];
	if (team.rushing) return;
	const call = team.attackCall;
	const shelf = call.targets.S1;
	const bearing = bearingFromOffset(state.heading, state.dir, shelf.offsetDeg);
	if (timeUntilOpen(bearing, state.heading, state.dir, state.rs.practicalHalfAngleDeg, state.rs.rotationDegPerSec) <= call.rushLeadSec) {
		team.rushing = true;
	}
};

const ballPos = (state: MatchState): Vec2 | null => {
	const b = state.ball;
	if (b.kind === "held") return player(state, b.by).pos;
	if (b.kind === "ground") return b.pos;
	if (b.kind === "flight") return b.to;
	return null;
};

/** The player of `side` marked by `slot`: the assigned mark when one exists, the same slot otherwise. */
const markOf = (state: MatchState, side: Side, slot: SlotId): PlayerLive | null => {
	const id = state.teams[side].marks[slot];
	if (id) {
		const p = player(state, id);
		if (p.onPitch) return p;
	}
	return slotPlayer(state, otherSide(side), slot);
};

/** When two marked shooters have crossed, the markers swap men rather than chase across each other. */
const switchOnCrossing = (state: MatchState, side: Side): void => {
	const team = state.teams[side];
	const m1 = markOf(state, side, "S1");
	const m2 = markOf(state, side, "S2");
	const d1 = slotPlayer(state, side, "S1");
	const d2 = slotPlayer(state, side, "S2");
	if (!m1 || !m2 || !d1 || !d2 || m1 === m2) return;
	const off = (p: PlayerLive): number => offsetFromHeading(polarOf(p.pos).bearing, state.heading, state.dir);
	if ((off(m1) - off(m2)) * (off(d1) - off(d2)) < 0) {
		team.marks = { ...team.marks, S1: m2.id, S2: m1.id };
	}
};

/** The point in the lane from the ball to the opposing Warden that takes the pass away, or null when he is no threat or has the ball. */
const denySpot = (state: MatchState, side: Side, ball: { id: string; pos: Vec2 }): { at: Vec2; on: string } | null => {
	const rival = wardenOf(state, otherSide(side));
	if (!rival || rival.id === ball.id) return null;
	const ro = offsetFromHeading(polarOf(rival.pos).bearing, state.heading, state.dir);
	const d = dist(rival.pos, ball.pos);
	if (Math.abs(ro) > state.rs.practicalHalfAngleDeg + WARDEN_THREAT_DEG || d > DENY_RANGE_M || d < 2 * DENY_M) return null;
	const at = { x: rival.pos.x + ((ball.pos.x - rival.pos.x) * DENY_M) / d, y: rival.pos.y + ((ball.pos.y - rival.pos.y) * DENY_M) / d };
	const r = radiusOf(at);
	const floor = state.rs.ringRadiusM + 0.3;
	return { at: r >= floor || r < 1e-6 ? at : { x: (at.x / r) * floor, y: (at.y / r) * floor }, on: rival.id };
};

/**
 * Help and recover: when the carrier is a threat and his nearest defender has
 * been beaten, the nearest free defender closes after a beat that shrinks
 * with his lane reading. Returns the helper, or null.
 */
const helperFor = (state: MatchState, side: Side): PlayerLive | null => {
	const team = state.teams[side];
	if (state.ball.kind !== "held") {
		team.helpSinceT = -1;
		return null;
	}
	const c = player(state, state.ball.by);
	if (c.side === side) {
		team.helpSinceT = -1;
		return null;
	}
	const cp = polarOf(c.pos);
	const threat = cp.r <= state.rs.cinderRadiusM + 1.5 && Math.abs(offsetFromHeading(cp.bearing, state.heading, state.dir)) <= state.rs.practicalHalfAngleDeg;
	const defenders = onPitchPlayers(state, side).filter((d) => d.mode === "formation" || d.mode === "ball");
	const nearest = defenders.reduce((best, d) => Math.min(best, dist(d.pos, c.pos)), Number.POSITIVE_INFINITY);
	if (!threat || nearest <= HELP_TRIGGER_M) {
		team.helpSinceT = -1;
		return null;
	}
	if (team.helpSinceT < 0) team.helpSinceT = state.t;
	const free = defenders
		.filter((d) => !d.isWarden && d.slot !== null)
		.filter((d) => {
			const mark = d.slot ? markOf(state, side, d.slot) : null;
			return !mark || Math.abs(offsetFromHeading(polarOf(mark.pos).bearing, state.heading, state.dir)) > state.rs.practicalHalfAngleDeg;
		})
		.sort((a, b) => dist(a.pos, c.pos) - dist(b.pos, c.pos) || a.id.localeCompare(b.id));
	const helper = free[0];
	if (!helper) return null;
	const react = HELP_REACT_SEC * (1 - z50(helper.attrs.laneReading, centerOf("laneReading")));
	return state.t - team.helpSinceT >= react ? helper : null;
};

/** Assign targets to every on-pitch player for this tick. */
export const assignTargets = (state: MatchState): void => {
	const possSide = state.possession.side;
	const liveBall = state.ball;
	const spoutBearing = liveBall.kind === "transit" ? wrapDeg(liveBall.entryHeading + 180 + state.dir * 9)
		: liveBall.kind === "flight" && liveBall.purpose === "shot"
			? wrapDeg(state.heading + state.omega * Math.max(0, liveBall.arriveT - state.t) + 180 + state.dir * 9) : null;
	for (const side of ["home", "away"] as const) {
		const team = state.teams[side];
		const spoutPoint = spoutBearing === null ? null : vecOf({ r: state.rs.ringRadiusM + 0.7, bearing: spoutBearing });
		const fullCinder = liveBall.kind === "transit" && onPitchPlayers(state, side).filter(p => radiusOf(p.pos) <= state.rs.cinderRadiusM).length >= state.rs.cinderOccupancy
			&& state.t >= team.occupancySuspendedUntilT;
		const spoutCollector = liveBall.kind === "transit" && spoutPoint ? onPitchPlayers(state, side)
			.filter(p => !p.isWarden && !p.transition && p.mode !== "gate" && p.mode !== "procedure" && p.mode !== "carry")
			.filter(p => !fullCinder || radiusOf(p.pos) <= state.rs.cinderRadiusM)
			.sort((a, b) => dist(a.pos, spoutPoint) - dist(b.pos, spoutPoint) || a.id.localeCompare(b.id))[0] : null;
		const attacking = possSide === side;
		if (attacking) updateRush(state, side);
		if (attacking) updateRuns(state, side);
		const picked = attacking ? null : pickUps(state, side);
		const call = attacking ? team.attackCall : team.defenceCall;
		const opp = otherSide(side);
		const ball = ballPos(state);
		const half = state.rs.practicalHalfAngleDeg;
		if (!attacking) switchOnCrossing(state, side);
		const helper = attacking ? null : helperFor(state, side);
		const helperMark = helper?.slot ? markOf(state, side, helper.slot) : null;
		// Last tick's closing Pivot, read once; this tick's is decided below.
		const prevCloser = team.closerId;
		team.closerId = null;
		for (const id of team.onPitch) {
			const p = player(state, id);
			// A duty is this tick's, and it is recorded where the target is decided, below.
			p.duty = null;
			if (p.mode === "gate" || p.mode === "off" || p.mode === "procedure") continue;
			if (p.mode === "carry") continue; // carry target set by the action
			if (p === spoutCollector && spoutPoint) {
				p.target = spoutPoint;
				continue;
			}
			if (spoutBearing !== null && liveBall.kind === "flight" && liveBall.purpose === "shot" && liveBall.side === side && (p.slot === "A" || p.slot === "R")) {
				// Cover the return side on every shot attempt, without knowing the sampled outcome.
				p.target = vecOf({ r: state.rs.cinderRadiusM + 0.6, bearing: spoutBearing + (p.slot === "A" ? -18 : 18) });
				continue;
			}
			if (state.ball.kind === "flight" && state.ball.trajectory && state.ball.hands && p.id in state.ball.hands && state.ball.resolution.kind === "pass") {
				// A receiver or a reading defender runs to the earliest point of the flight he can reach before the ball.
				const reactAt = state.ball.hands[p.id]!;
				const now = state.ball.timeBase === "elapsed" ? state.elapsedSec : state.t;
				if (now >= reactAt - 1e-9 && !(state.ball.contacts ?? []).some((c) => c.by === p.id)) {
					const meet = interceptPoint(state.ball.trajectory, { pos: p.pos, vmax: vmaxOf(p), reach: reachOf(p.attrs), motion: { vel: p.vel, amax: amaxOf(p), now } }, reactAt);
					if (meet) {
						p.target = meet.pos;
						continue;
					}
					if (state.ball.intended === id) {
						p.target = state.ball.to;
						continue;
					}
				}
			}
			if (p.mode === "ball") {
				p.target = ball ?? p.pos;
				continue;
			}
			if (state.ball.kind === "held" && state.ball.by === id) {
				p.target = null;
				continue;
			}
			const slot = p.slot;
			if (!slot) {
				p.target = null;
				continue;
			}
			const ft = call.targets[slot];
			if (!ft) {
				p.target = null;
				continue;
			}
			if (attacking) {
				const run = runOf(state, p);
				if (run) {
					p.target = run.at;
					continue;
				}
				const base = targetVec(state, side, ft, team.holdHeading, team.rushing);
				// A marked shooter on the rush picks a cut along the arc timed to the window (8.2); still formations do not cut.
				if ((slot === "S1" || slot === "S2") && team.rushing && p.mode === "formation") {
					let marker: PlayerLive | null = null;
					let nearest = MARK_STANDOFF + CUT_TRIGGER_M;
					for (const d of onPitchPlayers(state, opp)) {
						const x = dist(d.pos, base);
						if (x <= nearest) {
							nearest = x;
							marker = d;
						}
					}
					if (marker) {
						const formation = polarOf(base);
						if (!p.cut || state.t - p.cut.evalT >= CUT_EVAL_SEC) {
							const current = p.cut ? { r: formation.r, bearing: wrapDeg(formation.bearing + p.cut.deg) } : null;
							const myMarker = markerOf(state, opp, p.id);
							const chosen = chooseCut({
								formation,
								current,
								marker: marker.pos,
								heading: state.heading,
								dir: state.dir,
								rs: state.rs,
								windowTiming: p.attrs.windowTiming,
								tolDeg: ft.tolDeg ?? 15,
								exploitBonus: myMarker && team.exploitSlot !== null && myMarker.slot === team.exploitSlot ? EXPLOIT_CUT_BONUS : 0,
							});
							p.cut = { deg: signedDelta(formation.bearing, chosen.bearing), evalT: state.t };
						}
						p.target = vecOf({ r: formation.r, bearing: wrapDeg(formation.bearing + p.cut.deg) });
						continue;
					}
				}
				// Everyone else chooses along his arc: room from his teammates, a lane from the ball, the nearest opponent.
				const formation = polarOf(base);
				if (!p.cut || state.t - p.cut.evalT >= SPACING_EVAL_SEC) {
					const current = p.cut ? { r: formation.r, bearing: wrapDeg(formation.bearing + p.cut.deg) } : null;
					const carrier = state.ball.kind === "held" && player(state, state.ball.by).side === side ? player(state, state.ball.by).pos : null;
					const chosen = chooseSpacing({
						formation,
						current,
						tolDeg: ft.tolDeg ?? 15,
						dir: state.dir,
						carrier,
						teammates: onPitchPlayers(state, side).filter((o) => o.id !== p.id).map((o) => o.target ?? o.pos),
						opponents: onPitchPlayers(state, opp).map((o) => o.pos),
						laneReading: p.attrs.laneReading,
						vision: p.attrs.vision,
						role: slot[0] as CenterRole,
					});
					p.cut = { deg: signedDelta(formation.bearing, chosen.bearing), evalT: state.t };
				}
				p.target = vecOf({ r: formation.r, bearing: wrapDeg(formation.bearing + p.cut.deg) });
				continue;
			}
			if (helper && p.id === helper.id) {
				const c = state.ball.kind === "held" ? player(state, state.ball.by) : null;
				p.target = goalSideOf(c ? leadPoint(c, p) : ball ?? p.pos, MARK_STANDOFF);
				if (c) p.duty = { kind: "help", on: c.id };
				continue;
			}
			// Defence.
			const played = playedCarrier(state, side, p);
			const runner = picked?.get(id);
			if (runner) {
				p.target = goalSideOf(leadPoint(runner, p), MARK_STANDOFF);
				p.duty = { kind: "mark", on: runner.id };
				continue;
			}
			if (slot === "W") {
				const c = played;
				let offset = 0;
				if (c) {
					// An orbiting Warden (he has a point) rests only past the band: a carrier on the line does not stop and start him.
					const post = wardenPost(state, side, c, state.heading, p.target ? WARDEN_WAKE_BAND_DEG : 0);
					// Resting or orbiting, the axis is his and the carrier is what comes down it.
					p.duty = { kind: "warden", on: post?.on ?? c.id };
					if (!post) {
						// The threat is far from the Window: hold position rather than orbit (10.2 stillness and rush).
						p.target = null;
						continue;
					}
					offset = post.offset;
				}
				const want = bearingFromOffset(state.heading, state.dir, offset);
				// Hysteresis: a Warden does not chase every twitch of the carrier's bearing.
				// A Warden reacquiring after the attack switched bands (10.3) retargets sluggishly.
				const hysteresis = state.t < p.reacquireUntilT ? 2 * WARDEN_TARGET_HYSTERESIS_DEG : WARDEN_TARGET_HYSTERESIS_DEG;
				if (p.target && Math.abs(signedDelta(polarOf(p.target).bearing, want)) < hysteresis && Math.abs(polarOf(p.target).r - ft.r) < 0.2) continue;
				p.target = vecOf({ r: ft.r, bearing: want });
				continue;
			}
			if (slot === "S1" || slot === "S2") {
				const mark = markOf(state, side, slot);
				if (mark && state.ball.kind === "held" && state.ball.by === mark.id) {
					// His man has the ball: stay with him. Until 2026-12-24 the marker went back to his formation point here.
					p.target = goalSideOf(leadPoint(mark, p), radiusOf(mark.pos) <= state.rs.cinderRadiusM ? BALL_STANDOFF : SHELF_STANDOFF);
					p.duty = { kind: "close", on: mark.id };
					continue;
				}
				if (mark) {
					// A hot hand is a defensive fact (intel.ts): the marker tightens on him.
					const heat = team.intel ? Math.max(0, team.intel.hot.get(mark.id) ?? 0) : 0;
					const believed = believedPosition(mark, p.attrs.shadowing, state.heading, state.dir, half);
					p.target = goalSideOf(believed, MARK_STANDOFF * (1 - HOT_MARK_TIGHTEN * heat));
					p.duty = { kind: "mark", on: mark.id };
					continue;
				}
			}
			if (slot === "A" && state.possession.side === opp) {
				// Anchor early (10.4): stand where the Spout will be, leading the rotation by the coach's lean.
				const lead = (call.targets.A.offsetDeg === 180 ? 1 : 0) * ANCHOR_LEAD_DEG * (team.profile.anchorEarly - 0.6);
				if (lead !== 0) {
					p.target = targetVec(state, side, { ...ft, offsetDeg: ft.offsetDeg + lead }, team.holdHeading, true);
					continue;
				}
			}
			if ((slot === "P1" || slot === "P2") && played) {
				const c = played;
				const cr = radiusOf(c.pos);
				const held = prevCloser === p.id;
				// The nearer pivot closes the carrier inside the Cinder; the other holds the formation.
				// The one already closing keeps him until the other is clearly nearer or he is clearly out.
				if ((team.closerId === null || team.closerId === p.id) && cr <= state.rs.cinderRadiusM + 1.5 + (held ? CLOSE_HOLD_M : 0)) {
					const other = slot === "P1" ? slotPlayer(state, side, "P2") : slotPlayer(state, side, "P1");
					const mine = dist(p.pos, c.pos);
					const margin = held ? CLOSE_SWAP_M : other && prevCloser === other.id ? -CLOSE_SWAP_M : 0;
					if (!other || mine <= dist(other.pos, c.pos) + margin) {
						team.closerId = p.id;
						// While a helper has the carrier, the beaten man recovers to the helper's vacated mark.
						if (helper && helperMark) {
							p.target = goalSideOf(believedPosition(helperMark, p.attrs.shadowing, state.heading, state.dir, half), MARK_STANDOFF);
							p.duty = { kind: "mark", on: helperMark.id };
							continue;
						}
						p.target = goalSideOf(leadPoint(c, p), cr <= state.rs.cinderRadiusM ? BALL_STANDOFF : SHELF_STANDOFF);
						p.duty = { kind: "close", on: c.id };
						continue;
					}
				}
			}
			// The Pivot who is not closing takes away the pass to the Warden (10.1), the nearer of the two to the lane.
			if ((slot === "P1" || slot === "P2") && played && team.closerId !== p.id) {
				const spot = denySpot(state, side, played);
				const other = slot === "P1" ? slotPlayer(state, side, "P2") : slotPlayer(state, side, "P1");
				const otherFree = other !== null && team.closerId !== other.id && prevCloser !== other.id;
				if (spot && (!otherFree || dist(p.pos, spot.at) < dist(other.pos, spot.at) || (slot === "P1" && dist(p.pos, spot.at) === dist(other.pos, spot.at)))) {
					p.target = spot.at;
					p.duty = { kind: "mark", on: spot.on };
					continue;
				}
			}
			// The wide Pivot picks up the Runner when he comes to the leading edge (10.1: "fills whichever zone has a vacancy").
			if (slot === "P2") {
				const mark = markOf(state, side, "P2");
				if (mark && mark.slot === "R" && !(state.ball.kind === "held" && state.ball.by === mark.id)) {
					const mp = polarOf(mark.pos);
					if (mp.r <= state.rs.cinderRadiusM + 2 && Math.abs(offsetFromHeading(mp.bearing, state.heading, state.dir)) <= half + 15) {
						p.target = goalSideOf(believedPosition(mark, p.attrs.shadowing, state.heading, state.dir, half), MARK_STANDOFF);
						p.duty = { kind: "mark", on: mark.id };
						continue;
					}
				}
			}
			p.target = targetVec(state, side, ft, team.holdHeading, true);
		}
	}
};

/**
 * How many of `side` stand inside the Cinder line, by team.onPitch membership.
 *
 * The integrator asks this for nearly every player on nearly every step, and each
 * ask used to walk the side's roster through the id map and take a length per
 * body: a quadratic scan inside a loop that is already quadratic. A step now
 * tallies the line once and keeps the tally current at the three places a
 * position is written, so the ask is a subtraction. The answer is the same
 * number the scan gave: the same `radiusOf` on the same positions, counted over
 * the same membership, which does not change until the step's closing pass.
 */
interface CinderTally {
	inside: Map<PlayerLive, boolean>;
	count: Record<Side, number>;
}

const tallyCinder = (state: MatchState): CinderTally => {
	const inside = new Map<PlayerLive, boolean>();
	const count: Record<Side, number> = { home: 0, away: 0 };
	const cinderR = state.rs.cinderRadiusM;
	for (const side of ["home", "away"] as const) {
		for (const id of state.teams[side].onPitch) {
			const p = player(state, id);
			const inCinder = radiusOf(p.pos) <= cinderR;
			inside.set(p, inCinder);
			if (inCinder) count[side] += 1;
		}
	}
	return { inside, count };
};

/** Write a position and keep the Cinder tally true to it. Positions are replaced, never mutated in place, so this is the only door. */
const commitPos = (state: MatchState, tally: CinderTally | null, p: PlayerLive, pos: Vec2): void => {
	p.pos = pos;
	if (!tally) return;
	const was = tally.inside.get(p);
	if (was === undefined) return;
	const now = radiusOf(pos) <= state.rs.cinderRadiusM;
	if (now !== was) {
		tally.inside.set(p, now);
		tally.count[p.side] += now ? 1 : -1;
	}
};

const cinderCount = (state: MatchState, tally: CinderTally | null, p: PlayerLive): number => {
	if (tally) return tally.count[p.side] - (tally.inside.get(p) === true ? 1 : 0);
	let n = 0;
	for (const o of onPitchPlayers(state, p.side)) if (o.id !== p.id && radiusOf(o.pos) <= state.rs.cinderRadiusM) n += 1;
	return n;
};

/** Apply the occupancy clamps to a proposed position. Returns the clamped position. `curR` is `radiusOf(p.pos)`, passed in where the caller already has it. */
export const clampPosition = (state: MatchState, p: PlayerLive, next: Vec2, rushed: boolean, tally: CinderTally | null = null, curR: number = radiusOf(p.pos)): Vec2 => {
	const nr = radiusOf(next);
	let r = nr;
	const minR = state.rs.collarRadiusM + COLLAR_CLEARANCE;
	const gateTravel = p.transition !== undefined;
	const outside = curR >= state.rs.pitchRadiusM;
	const maxR = gateTravel && (outside || atGate(state, p)) ? Math.max(state.rs.pitchRadiusM + 1.5, curR) : state.rs.pitchRadiusM - 0.2;
	const suspended = state.t < state.teams[p.side].occupancySuspendedUntilT;
	if (!p.isWarden && !(p.transition === "leaving" && curR < state.rs.ringRadiusM) && r < state.rs.ringRadiusM + 0.05) r = Math.max(r, state.rs.ringRadiusM + 1e-6, Math.min(curR, state.rs.ringRadiusM + 0.05));
	if (gateTravel && outside && !atGate(state, p)) r = Math.max(r, state.rs.pitchRadiusM + 0.4);
	if (!suspended && r <= state.rs.cinderRadiusM && curR > state.rs.cinderRadiusM) {
		const inside = cinderCount(state, tally, p);
		if (inside >= state.rs.cinderOccupancy && !rushed) r = Math.min(curR, state.rs.cinderRadiusM + 0.05);
	}
	if (r < minR) r = minR;
	if (r > maxR) r = maxR;
	if (nr < 1e-6) return { x: 0, y: r };
	return { x: (next.x / nr) * r, y: (next.y / nr) * r };
};

const innerRadius = (state: MatchState, p: PlayerLive, curR: number): number =>
	p.transition && curR >= state.rs.pitchRadiusM && !atGate(state, p) ? state.rs.pitchRadiusM + 0.4
		: p.isWarden || (p.transition === "leaving" && curR < state.rs.ringRadiusM) ? state.rs.collarRadiusM + COLLAR_CLEARANCE : state.rs.ringRadiusM + 0.05;

/** True when the Cinder line is a wall to this player right now: full, he is outside it, and he is neither rushing nor the incoming Warden of a band switch (6.3, 10.3). */
const cinderClosed = (state: MatchState, p: PlayerLive, curR: number, tally: CinderTally | null): boolean =>
	state.teams[p.side].band?.in !== p.id && curR > state.rs.cinderRadiusM && p.mode !== "carry"
	&& state.t >= state.teams[p.side].occupancySuspendedUntilT && cinderCount(state, tally, p) >= state.rs.cinderOccupancy;

/** A local waypoint around the forbidden disk avoids getting stuck against its near side. */
const routeTarget = (state: MatchState, p: PlayerLive, target: Vec2, curR: number, tally: CinderTally | null): Vec2 => {
	let minR = innerRadius(state, p, curR);
	const endR = radiusOf(target);
	if (endR > state.rs.cinderRadiusM && cinderClosed(state, p, curR, tally)) minR = Math.max(minR, state.rs.cinderRadiusM + 0.05);
	const end = endR < minR ? vecOf({ r: minR, bearing: polarOf(endR > 1e-6 ? target : p.pos).bearing }) : target;
	const dx = end.x - p.pos.x;
	const dy = end.y - p.pos.y;
	const lengthSq = dx * dx + dy * dy;
	if (lengthSq < 1e-9) return end;
	const along = Math.max(0, Math.min(1, -(p.pos.x * dx + p.pos.y * dy) / lengthSq));
	const nearest = hypot(p.pos.x + dx * along, p.pos.y + dy * along);
	if (nearest >= minR + 0.1 || along <= 0) return end;
	const current = polarOf(p.pos);
	const delta = signedDelta(current.bearing, polarOf(end).bearing);
	if (Math.abs(delta) < 5) return end;
	const direction = delta < 0 ? -1 : 1;
	return vecOf({ r: Math.max(minR + ROUTE_CLEARANCE_M, Math.min(current.r, minR + 1)), bearing: current.bearing + direction * Math.min(30, Math.abs(delta)) });
};

/** Resolve disc contacts symmetrically, removing closing velocity rather than bouncing athletes. */
const separateBodies = (state: MatchState, active: PlayerLive[], tally: CinderTally): void => {
	const contactSq = (BODY_DIAMETER_M - 1e-7) ** 2;
	for (let iteration = 0; iteration < 8; iteration++) {
		let changed = false;
		for (let i = 0; i < active.length; i++) for (let j = i + 1; j < active.length; j++) {
			const a = active[i]!;
			const b = active[j]!;
			const dx = b.pos.x - a.pos.x;
			const dy = b.pos.y - a.pos.y;
			const distanceSq = dx * dx + dy * dy;
			if (distanceSq >= contactSq) continue;
			const distance = Math.sqrt(distanceSq);
			changed = true;
			const nx = distance > 1e-9 ? (b.pos.x - a.pos.x) / distance : 1;
			const ny = distance > 1e-9 ? (b.pos.y - a.pos.y) / distance : 0;
			const correction = (BODY_DIAMETER_M - distance + 1e-6) / 2;
			commitPos(state, tally, a, clampPosition(state, a, { x: a.pos.x - nx * correction, y: a.pos.y - ny * correction }, a.mode === "carry", tally));
			commitPos(state, tally, b, clampPosition(state, b, { x: b.pos.x + nx * correction, y: b.pos.y + ny * correction }, b.mode === "carry", tally));
			const closing = (a.vel.x - b.vel.x) * nx + (a.vel.y - b.vel.y) * ny;
			if (closing > 0) {
				a.vel = { x: a.vel.x - nx * closing / 2, y: a.vel.y - ny * closing / 2 };
				b.vel = { x: b.vel.x + nx * closing / 2, y: b.vel.y + ny * closing / 2 };
			}
		}
		if (!changed) break;
	}
};

const integrateStep = (state: MatchState, dt: number, active: PlayerLive[], runningClock: boolean): void => {
	const carrierId = state.ball.kind === "held" ? state.ball.by : null;
	// Positions are replaced, never mutated in place, so the start of the step is the object itself.
	const starts = active.map(p => p.pos);
	const tally = tallyCinder(state);
	const clearance = BODY_DIAMETER_M + AVOID_MARGIN_M;
	for (const p of active) {
		if (p.transition) {
			const r = p.transition === "entering" && !atGate(state, p) ? state.rs.pitchRadiusM + 0.9
				: state.rs.pitchRadiusM + (p.transition === "leaving" ? 1 : -1);
			p.target = vecOf({ r, bearing: state.teams[p.side].gateBearing });
			const band = state.teams[p.side].band;
			if (band?.reason === "exclusion" && band.out === p.id) {
				p.target = band.phase === "handoff" ? p.pos : vecOf({ r: state.rs.ringRadiusM + 0.5, bearing: polarOf(p.pos).bearing });
			}
		}
		const curR = radiusOf(p.pos);
		// Airborne (6.5). A leap is a commitment: the athlete carries the velocity he
		// left the floor with, steers nothing, and lands owing a beat. Everything below
		// this -- the targets, the yielding, the acceleration -- is a body pushing on a
		// floor it is not touching.
		if (p.air) {
			// A leap is carried on the running clock, which is the clock the athlete's own
			// body is on. When it stops the athlete comes down: leaving him in the air for
			// a stoppage would hold him there for as long as the stoppage lasted, and a
			// restart that waits for a player who is never going to land never comes.
			if (!runningClock || state.t >= p.air.fromT + p.air.durationSec) {
				p.air = undefined;
				// Coming down for a whistle is not a landing and is not charged for as one.
				if (runningClock) p.rootedUntilT = state.t + LEAP_ROOT_SEC;
				else p.rootedUntilT = undefined;
			} else {
				commitPos(state, tally, p, clampPosition(state, p, { x: p.pos.x + p.vel.x * dt, y: p.pos.y + p.vel.y * dt }, p.mode === "carry", tally, curR));
				continue;
			}
		}
		const inRing = curR <= state.rs.ringRadiusM;
		let vmax = vmaxOf(p);
		if (p.isWarden && inRing) vmax = Math.min(vmax, ringCap(p));
		if (carrierId === p.id) vmax *= CARRY_SPEED_MULT;
		// The chase bonus is allowed to be a bonus. Clamping the top at 1 made
		// this a pure penalty: a player above the centre in workRate or
		// groundBall got nothing, only those below it were slowed. This is the
		// named lever for workRate's Spout-steal claim and groundBall's
		// Spout-retention claim, so both attributes were half-dead here.
		if (p.mode === "ball") {
			// Against the centre of the role, not of the league. Anchors centre at
			// 57.1 on groundBall where the population centres at 52.7, so a
			// league-centred lever hands every Anchor a standing bonus - which is
			// exactly the Spout the Anchor is standing in to collect, and it showed
			// up as Spout retention drifting over its band.
			const role = p.slot === null ? "any" : SLOT_ROLE[p.slot];
			vmax *= Math.max(
				CHASE_MULT_MIN,
				Math.min(CHASE_MULT_MAX, CHASE_MULT_BASE + WORKRATE_CHASE * z50(p.attrs.workRate, centerOf("workRate", role)) + GROUNDBALL_CHASE * z50(p.attrs.groundBall, centerOf("groundBall", role))),
			);
		}
		const amax = amaxOf(p) * (runningClock && p.rootedUntilT !== undefined && state.t < p.rootedUntilT ? ROOTED_ACCEL : 1);
		let desired: Vec2 = { x: 0, y: 0 };
		if (p.target) {
			const target = routeTarget(state, p, p.target, curR, tally);
			const dx = target.x - p.pos.x;
			const dy = target.y - p.pos.y;
			const d = hypot(dx, dy);
			// Continuous in the gap: braking curve far out, proportional near in, zero at the settle (ARRIVE_SETTLE_M).
			const gap = d - ARRIVE_SETTLE_M;
			if (gap > 0) {
				const sp = Math.min(vmax, Math.sqrt(2 * amax * gap), gap / ARRIVE_EASE_SEC);
				desired = { x: (dx / d) * sp, y: (dy / d) * sp };
			}
		}
		// Read the bodies ahead: where each will be at its closest approach, not where it stands now,
		// and pass on the side it is not going to. Then yield before contact so bodies slow before they meet.
		const speed = hypot(desired.x, desired.y);
		const ux = speed > 1e-9 ? desired.x / speed : 0;
		const uy = speed > 1e-9 ? desired.y / speed : 0;
		const targetDist = p.target ? dist(p.pos, p.target) : 0;
		const reading = speed > 0.2 && p.target !== null;
		let steer = 0;
		for (const other of active) {
			if (other.id === p.id) continue;
			const rx = other.pos.x - p.pos.x;
			const ry = other.pos.y - p.pos.y;
			const d = hypot(rx, ry);
			if (reading) {
				const ahead = rx * ux + ry * uy;
				const vx = other.vel.x - desired.x;
				const vy = other.vel.y - desired.y;
				const vv = vx * vx + vy * vy;
				// Only a body that can close to the clearance within the horizon is read at all.
				if (ahead > 0.15 && ahead < targetDist - BODY_DIAMETER_M && d - clearance <= Math.sqrt(vv) * AVOID_HORIZON_SEC) {
					const tca = vv > 1e-9 ? Math.max(0, Math.min(AVOID_HORIZON_SEC, -(rx * vx + ry * vy) / vv)) : 0;
					const cx = rx + vx * tca;
					const cy = ry + vy * tca;
					const closest = hypot(cx, cy);
					if (closest < clearance) {
						// Left-positive offsets across the desired heading: where the closest approach is, and where the other body is going.
						const lateral = ux * cy - uy * cx;
						const otherLateral = ux * other.vel.y - uy * other.vel.x;
						let side: number;
						// A body crossing the line is passed behind, on the side it is leaving.
						if (Math.abs(otherLateral) >= AVOID_CROSSING_SPEED) side = otherLateral > 0 ? -1 : 1;
						// Otherwise on the side away from where it will be at the closest approach.
						else if (Math.abs(lateral) >= AVOID_DEAD_AHEAD_M) side = lateral > 0 ? -1 : 1;
						// Dead ahead and standing still: the pair's shared id convention, so two head-on runners still choose opposite physical sides.
						else {
							const firstId = p.id < other.id ? p.id : other.id;
							side = firstId.charCodeAt(firstId.length - 1) % 2 === 0 ? 1 : -1;
						}
						steer += side * Math.min(AVOID_STEER, speed) * (1 - closest / clearance) * (1 - 0.5 * tca / AVOID_HORIZON_SEC);
					}
				}
			}
			if (d < 1e-6 || d >= REPULSE_RANGE_M) continue;
			const pressure = (REPULSE_RANGE_M - d) / (REPULSE_RANGE_M / 2);
			desired.x -= (rx / d) * pressure * REPULSE_SPEED;
			desired.y -= (ry / d) * pressure * REPULSE_SPEED;
		}
		desired.x -= uy * steer;
		desired.y += ux * steer;
		// Line awareness: a runner brakes into a line he cannot cross instead of hitting the clamp at speed.
		if (!p.transition) {
			const r = curR;
			if (r > 1e-6) {
				const nx = p.pos.x / r;
				const ny = p.pos.y / r;
				const radial = desired.x * nx + desired.y * ny;
				if (radial > 0) {
					const cap = Math.sqrt(2 * amax * Math.max(0, state.rs.pitchRadiusM - COPING_MARGIN_M - r));
					if (radial > cap) {
						desired.x -= (radial - cap) * nx;
						desired.y -= (radial - cap) * ny;
					}
				} else if (radial < 0) {
					const minR = cinderClosed(state, p, curR, tally) ? Math.max(innerRadius(state, p, curR), state.rs.cinderRadiusM + 0.05) : innerRadius(state, p, curR);
					const cap = Math.sqrt(2 * amax * Math.max(0, r - minR));
					if (-radial > cap) {
						desired.x += (-radial - cap) * nx;
						desired.y += (-radial - cap) * ny;
					}
				}
			}
		}
		const desiredSpeed = hypot(desired.x, desired.y);
		if (desiredSpeed > vmax) desired = { x: desired.x * vmax / desiredSpeed, y: desired.y * vmax / desiredSpeed };
		const dvx = desired.x - p.vel.x;
		const dvy = desired.y - p.vel.y;
		const dv = hypot(dvx, dvy);
		const maxDv = amax * dt;
		if (dv > maxDv) {
			p.vel = { x: p.vel.x + (dvx / dv) * maxDv, y: p.vel.y + (dvy / dv) * maxDv };
		} else p.vel = desired;
		const proposed = { x: p.pos.x + p.vel.x * dt, y: p.pos.y + p.vel.y * dt };
		// Only a carrier driving in crosses an over-occupied line (the foul is ruled when the ball is played);
		// chasers wait at the line like everyone else (6.3).
		const rushed = p.mode === "carry";
		const clamped = clampPosition(state, p, proposed, rushed, tally, curR);
		const moved = dist(p.pos, clamped);
		if (moved < dist(p.pos, proposed) - 1e-9) {
			// Clamped: kill the radial component so the player slides along the line.
			const r = radiusOf(clamped) || 1;
			const radial = (p.vel.x * clamped.x + p.vel.y * clamped.y) / r;
			p.vel = { x: p.vel.x - (radial * clamped.x) / r, y: p.vel.y - (radial * clamped.y) / r };
		}
		commitPos(state, tally, p, clamped);
	}
	const onFloor: PlayerLive[] = [];
	for (const p of active) if (radiusOf(p.pos) <= state.rs.pitchRadiusM) onFloor.push(p);
	separateBodies(state, onFloor, tally);
	for (let i = 0; i < active.length; i++) {
		const p = active[i]!;
		const moved = dist(starts[i]!, p.pos);
		const speed = moved / dt;
		const endR = radiusOf(p.pos);
		p.line.distanceM += moved;
		if (runningClock && p.onPitch) {
			p.line.secondsPlayed += dt;
			p.secsPlayedMatch += dt;
			p.line.zoneSec[zoneOf(endR, state.rs.zones)] += dt;
		}
		p.fatigue = accrueMovement(p.fatigue, dt, speed, p.attrs);
		if (runningClock && p.onPitch && p.isWarden && endR <= state.rs.ringRadiusM) {
			// Orbit load as the TDD defines it (12.2): estimated from the heading log while the Warden is in the Ring.
			const dh = Math.abs(signedDelta(p.lastHeading, state.heading));
			p.line.secondsAsWarden += dt;
			p.line.wardenOrbitDeg += dh;
			p.orbitLoadRevs += dh / 360;
			p.orbitLoadTotalRevs += dh / 360;
			p.fatigue = accrueOrbit(p.fatigue, dh, p.attrs);
		}
		p.lastHeading = state.heading;
		p.lastBearing = polarOf(p.pos).bearing;
		if (p.transition === undefined) continue;
		const team = state.teams[p.side];
		if (p.transition === "entering" && endR <= state.rs.pitchRadiusM - GATE_CLEARANCE_M) {
			p.onPitch = true;
			if (!team.onPitch.includes(p.id)) team.onPitch.push(p.id);
			team.bench = team.bench.filter(id => id !== p.id);
			p.transition = undefined;
			p.mode = "formation";
			p.target = null;
		} else if (p.transition === "leaving" && endR >= state.rs.pitchRadiusM + GATE_CLEARANCE_M) {
			p.onPitch = false;
			team.onPitch = team.onPitch.filter(id => id !== p.id);
			if (endR >= state.rs.pitchRadiusM + 0.7) {
				p.transition = undefined;
				p.mode = "off";
				p.target = null;
				p.vel = { x: 0, y: 0 };
			}
		}
	}
};

/** One motion step per simulation tick; a longer dt (none in the loop today) is split into DT-sized steps rather than integrated coarsely. */
export const integrateMovement = (state: MatchState, dt: number, options: { runningClock?: boolean } = {}): void => {
	if (!(dt > 0)) return;
	const active: PlayerLive[] = [];
	let hasTransitions = false;
	for (const p of state.players.values()) {
		if (p.onPitch || p.transition !== undefined) {
			active.push(p);
			if (p.transition !== undefined) hasTransitions = true;
		}
	}
	const count = Math.max(1, Math.ceil(dt / DT - 1e-9));
	for (let i = 0; i < count; i++) integrateStep(state, dt / count, hasTransitions ? active.filter(p => p.onPitch || p.transition !== undefined) : active, options.runningClock !== false);
	for (const p of state.players.values()) if (!p.onPitch && !p.transition) p.fatigue = recoverBench(p.fatigue, dt, p.attrs);
};

/** Place every on-pitch player at a bearing/radius directly (restarts). */
export const placeAt = (p: PlayerLive, r: number, bearing: number): void => {
	p.pos = vecOf({ r, bearing: wrapDeg(bearing) });
	p.vel = { x: 0, y: 0 };
	// A restart puts every athlete on the floor: nobody is left mid-leap across a whistle.
	p.air = undefined;
	p.rootedUntilT = undefined;
	p.target = null;
	p.lastBearing = wrapDeg(bearing);
};

export const slotsOnPitch = (state: MatchState, side: Side): SlotId[] =>
	SLOT_IDS.filter((s) => {
		const id = state.teams[side].slots[s];
		return id !== null && player(state, id).onPitch;
	});

export const disciplineZ = (p: PlayerLive): number => z50(p.attrs.discipline, centerOf("discipline"));
