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
 * (6.3) unless they are rushed.
 */

import { centerOf } from "../../attributes/centers";
import { z50 } from "../../attributes/scale";
import { bearingFromOffset, offsetFromHeading, signedDelta, wrapDeg } from "../../geometry/angles";
import { timeUntilOpen } from "../../geometry/window";
import { zoneOf } from "../../geometry/zones";
import { accrueMovement, accrueOrbit, fatigueEffects, recoverBench } from "../../tactics/fatigue";
import type { FormationTarget } from "../../tactics/formations";
import { SLOT_IDS, type SlotId } from "../../team/types";
import type { Side } from "../events";
import {
	ACCEL_BASE,
	ACCEL_GAIN,
	ARRIVE_TOL,
	CARRY_SPEED_MULT,
	COLLAR_CLEARANCE,
	RING_SPEED_BASE,
	RING_SPEED_GAIN,
	SPEED_FLOOR,
	SPRINT_SPEED,
	WARDEN_REST_OFFSET_DEG,
	WARDEN_TARGET_HYSTERESIS_DEG,
	WORKRATE_CHASE,
	GROUNDBALL_CHASE,
} from "./constants";
import { dist, onPitchPlayers, otherSide, player, polarOf, radiusOf, vecOf, type MatchState, type PlayerLive, type Vec2 } from "./state";

const MARK_STANDOFF = 1.6;

export const vmaxOf = (p: PlayerLive): number => {
	const fx = fatigueEffects(p.fatigue);
	return SPRINT_SPEED * fx.speedCap * (SPEED_FLOOR + (1 - SPEED_FLOOR) * (p.attrs.speed / 100));
};

const amaxOf = (p: PlayerLive): number => ACCEL_BASE + ACCEL_GAIN * (p.attrs.acceleration / 100);

const ringCap = (p: PlayerLive): number => (RING_SPEED_BASE + RING_SPEED_GAIN * (p.attrs.lateral / 100)) * fatigueEffects(p.fatigue).speedCap;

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

const goalSideOf = (mark: Vec2, standoff: number): Vec2 => {
	const r = radiusOf(mark);
	if (r < 1e-6) return mark;
	const nr = Math.max(1.6, r - standoff);
	return { x: (mark.x / r) * nr, y: (mark.y / r) * nr };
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

/** Assign targets to every on-pitch player for this tick. */
export const assignTargets = (state: MatchState): void => {
	const possSide = state.possession.side;
	for (const side of ["home", "away"] as const) {
		const team = state.teams[side];
		const attacking = possSide === side;
		if (attacking) updateRush(state, side);
		const call = attacking ? team.attackCall : team.defenceCall;
		const opp = otherSide(side);
		const ball = ballPos(state);
		for (const id of team.onPitch) {
			const p = player(state, id);
			if (p.mode === "gate" || p.mode === "off" || p.mode === "procedure") continue;
			if (p.mode === "carry") continue; // carry target set by the action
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
				p.target = targetVec(state, side, ft, team.holdHeading, team.rushing);
				continue;
			}
			// Defence.
			if (slot === "W") {
				const c = state.ball.kind === "held" ? player(state, state.ball.by) : null;
				let offset = 0;
				if (c) {
					const co = offsetFromHeading(polarOf(c.pos).bearing, state.heading, state.dir);
					if (Math.abs(co) > WARDEN_REST_OFFSET_DEG) {
						// The threat is far from the Window: hold position rather than orbit (10.2 stillness and rush).
						p.target = null;
						continue;
					}
					const shade = Math.max(-state.rs.practicalHalfAngleDeg, Math.min(state.rs.practicalHalfAngleDeg, co));
					offset = shade * (1 - 0.6 * call.ownAxis);
				}
				const want = bearingFromOffset(state.heading, state.dir, offset);
				// Hysteresis: a Warden does not chase every twitch of the carrier's bearing.
				if (p.target && Math.abs(signedDelta(polarOf(p.target).bearing, want)) < WARDEN_TARGET_HYSTERESIS_DEG && Math.abs(polarOf(p.target).r - ft.r) < 0.2) continue;
				p.target = vecOf({ r: ft.r, bearing: want });
				continue;
			}
			if (slot === "S1" || slot === "S2") {
				const mark = slotPlayer(state, opp, slot);
				if (mark && !(state.ball.kind === "held" && state.ball.by === mark.id)) {
					p.target = goalSideOf(mark.pos, MARK_STANDOFF);
					continue;
				}
			}
			if ((slot === "P1" || slot === "P2") && state.ball.kind === "held") {
				const c = player(state, state.ball.by);
				const cr = radiusOf(c.pos);
				// The nearer pivot closes the carrier inside the Cinder; the other holds the formation.
				if (cr <= state.rs.cinderRadiusM + 1.5) {
					const other = slot === "P1" ? slotPlayer(state, side, "P2") : slotPlayer(state, side, "P1");
					const mine = dist(p.pos, c.pos);
					if (!other || mine <= dist(other.pos, c.pos)) {
						p.target = goalSideOf(c.pos, MARK_STANDOFF);
						continue;
					}
				}
			}
			p.target = targetVec(state, side, ft, team.holdHeading, true);
		}
	}
};

const cinderCount = (state: MatchState, side: Side, except: string): number => {
	let n = 0;
	for (const p of onPitchPlayers(state, side)) if (p.id !== except && radiusOf(p.pos) <= state.rs.cinderRadiusM) n += 1;
	return n;
};

/** Apply the occupancy clamps to a proposed position. Returns the clamped position. */
export const clampPosition = (state: MatchState, p: PlayerLive, next: Vec2, rushed: boolean): Vec2 => {
	let r = radiusOf(next);
	const minR = state.rs.collarRadiusM + COLLAR_CLEARANCE;
	const maxR = state.rs.pitchRadiusM - 0.2;
	const curR = radiusOf(p.pos);
	const suspended = state.t < state.teams[p.side].occupancySuspendedUntilT;
	if (!p.isWarden && r <= state.rs.ringRadiusM) r = state.rs.ringRadiusM + 0.05;
	if (!suspended && r <= state.rs.cinderRadiusM && curR > state.rs.cinderRadiusM) {
		const inside = cinderCount(state, p.side, p.id);
		if (inside >= state.rs.cinderOccupancy && !rushed) r = state.rs.cinderRadiusM + 0.05;
	}
	if (r < minR) r = minR;
	if (r > maxR) r = maxR;
	const nr = radiusOf(next);
	if (nr < 1e-6) return { x: 0, y: r };
	return { x: (next.x / nr) * r, y: (next.y / nr) * r };
};

/** Integrate every on-pitch player over dt; bench players recover. */
export const integrateMovement = (state: MatchState, dt: number): void => {
	const carrierId = state.ball.kind === "held" ? state.ball.by : null;
	for (const p of state.players.values()) {
		if (!p.onPitch) {
			p.fatigue = recoverBench(p.fatigue, dt, p.attrs);
			continue;
		}
		const inRing = radiusOf(p.pos) <= state.rs.ringRadiusM;
		let vmax = vmaxOf(p);
		if (p.isWarden && inRing) vmax = Math.min(vmax, ringCap(p));
		if (carrierId === p.id) vmax *= CARRY_SPEED_MULT;
		if (p.mode === "ball") vmax *= 1 + WORKRATE_CHASE * z50(p.attrs.workRate, centerOf("workRate")) + GROUNDBALL_CHASE * z50(p.attrs.groundBall, centerOf("groundBall"));
		const amax = amaxOf(p);
		let desired: Vec2 = { x: 0, y: 0 };
		if (p.target) {
			const dx = p.target.x - p.pos.x;
			const dy = p.target.y - p.pos.y;
			const d = Math.hypot(dx, dy);
			if (d > ARRIVE_TOL) {
				const sp = Math.min(vmax, d / dt);
				desired = { x: (dx / d) * sp, y: (dy / d) * sp };
			}
		}
		const dvx = desired.x - p.vel.x;
		const dvy = desired.y - p.vel.y;
		const dv = Math.hypot(dvx, dvy);
		const maxDv = amax * dt;
		if (dv > maxDv) {
			p.vel = { x: p.vel.x + (dvx / dv) * maxDv, y: p.vel.y + (dvy / dv) * maxDv };
		} else p.vel = desired;
		const proposed = { x: p.pos.x + p.vel.x * dt, y: p.pos.y + p.vel.y * dt };
		// Only a carrier driving in crosses an over-occupied line (the foul is ruled when the ball is played);
		// chasers wait at the line like everyone else (6.3).
		const rushed = p.mode === "carry";
		const clamped = clampPosition(state, p, proposed, rushed);
		const moved = dist(p.pos, clamped);
		if (moved < dist(p.pos, proposed) - 1e-9) {
			// Clamped: kill the radial component so the player slides along the line.
			const r = radiusOf(clamped) || 1;
			const radial = (p.vel.x * clamped.x + p.vel.y * clamped.y) / r;
			p.vel = { x: p.vel.x - (radial * clamped.x) / r, y: p.vel.y - (radial * clamped.y) / r };
		}
		const speed = moved / dt;
		p.pos = clamped;
		p.line.distanceM += moved;
		p.line.secondsPlayed += dt;
		p.secsPlayedMatch += dt;
		p.line.zoneSec[zoneOf(radiusOf(p.pos), state.rs.zones)] += dt;
		p.fatigue = accrueMovement(p.fatigue, dt, speed, p.attrs);
		if (p.isWarden && radiusOf(p.pos) <= state.rs.ringRadiusM) {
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
	}
};

/** Place every on-pitch player at a bearing/radius directly (restarts). */
export const placeAt = (p: PlayerLive, r: number, bearing: number): void => {
	p.pos = vecOf({ r, bearing: wrapDeg(bearing) });
	p.vel = { x: 0, y: 0 };
	p.target = null;
	p.lastBearing = wrapDeg(bearing);
};

export const slotsOnPitch = (state: MatchState, side: Side): SlotId[] =>
	SLOT_IDS.filter((s) => {
		const id = state.teams[side].slots[s];
		return id !== null && player(state, id).onPitch;
	});

export const disciplineZ = (p: PlayerLive): number => z50(p.attrs.discipline, centerOf("discipline"));
