/**
 * Contests: strips, ground balls, and the continuous hazards a tick carries.
 *
 * A defender within reach of the carrier attempts strips at a rate (7.1:
 * touching the ball only), each attempt priced for a holding or pushing
 * foul (7.2). Ground balls resolve by who is within pickup range; two
 * arrivals within a beat contest on ground-ball skill and strength (7.2
 * shoulder-to-shoulder). These functions draw from the main stream in a
 * fixed order so the draw count per tick is deterministic.
 */

import { centerOf } from "../../attributes/centers";
import { sigmoid, z50 } from "../../attributes/scale";
import type { Rng } from "../../rng/Rng";
import { fatigueEffects } from "../../tactics/fatigue";
import { BALL_STANDOFF, BLOCK_OTHER_RANGE, CONTEST_CLOSE_MPS, CONTEST_CLOSE_REACT_SEC, CONTEST_COMPOSURE_SWING, CONTEST_FULL_M, CONTEST_RANGE_M, CONTEST_REACH_SWING, FOUL_AGGRESSION_GAIN, FOUL_DISCIPLINE_SWING, FOUL_TROUBLE_DAMP, HIGH_CONTACT_P, PICKUP_BEAT_SEC, PICKUP_RADIUS, PICKUP_RADIUS_SWING, STRIP_FOUL_P, STRIP_RANGE, STRIP_RATE, STRIP_SKILL, STRIP_SUCCESS } from "./constants";
import { offsetFromHeading } from "../../geometry/angles";
import { dist, onPitchPlayers, otherSide, polarOf, radiusOf, type MatchState, type PlayerLive } from "./state";

export type StripResult = { kind: "none" } | { kind: "foul"; defender: PlayerLive; type: "holding" | "pushing" | "highContact" } | { kind: "strip"; defender: PlayerLive };

/** Foul probability per contest at this defender's discipline and aggression. */
export const contestFoulP = (base: number, d: PlayerLive): number =>
	Math.max(0, Math.min(0.95, base * (1 - FOUL_DISCIPLINE_SWING * z50(d.attrs.discipline, centerOf("discipline"))) * (1 + FOUL_AGGRESSION_GAIN * (d.attrs.aggression / 100))));

/** A defender on one major pulls his hands back; a disciplined bench insists on it. 1 with no majors. */
export const contestDamp = (d: Pick<PlayerLive, "foulsMajor">, foulDiscipline: number): number =>
	d.foulsMajor >= 1 ? 1 - FOUL_TROUBLE_DAMP * foulDiscipline : 1;

/**
 * The defender pressing the carrier: the nearest opponent within `range` of him, or null.
 * This is who the strip hazard is charged to, and it is also who the presentation draws
 * with his hands at the ball -- the one reads it at STRIP_RANGE, the other a little
 * beyond it so the hands arrive before the hazard does. Draws nothing.
 */
export const pressingDefender = (state: MatchState, c: PlayerLive, range = STRIP_RANGE): PlayerLive | null => {
	let nearest: PlayerLive | null = null;
	let nd = range;
	for (const d of onPitchPlayers(state, otherSide(c.side))) {
		const x = dist(d.pos, c.pos);
		if (x <= nd) {
			nd = x;
			nearest = d;
		}
	}
	return nearest;
};

/** One tick of strip pressure on the carrier from the nearest defender in range.
 * `exposure` scales the rate: a carrier still bobbling the ball is more of a target than one who has it. */
export const stripHazard = (state: MatchState, c: PlayerLive, dt: number, rng: Rng, foulDiscipline: number, exposure = 1): StripResult => {
	const nearest = pressingDefender(state, c);
	if (!nearest) return { kind: "none" };
	const fx = fatigueEffects(c.fatigue);
	const inCone = Math.abs(offsetFromHeading(polarOf(c.pos).bearing, state.heading, state.dir)) <= state.rs.practicalHalfAngleDeg && radiusOf(c.pos) <= state.rs.cinderRadiusM;
	// Don't foul in the cone (10.4): defenders pull their hands back where a foul is a major.
	const coneDamp = inCone ? 0.15 * (1 - 0.5 * foulDiscipline) : 1;
	const rate =
		STRIP_RATE * exposure * sigmoid(STRIP_SKILL * (nearest.attrs.stripping - c.attrs.security)) * (0.3 + 1.4 * (nearest.attrs.aggression / 100)) * fx.mistakeGain * (1 - 0.5 * foulDiscipline) * coneDamp * contestDamp(nearest, foulDiscipline);
	if (!rng.chance(Math.min(0.95, rate * dt))) return { kind: "none" };
	if (rng.chance(HIGH_CONTACT_P)) return { kind: "foul", defender: nearest, type: "highContact" };
	if (rng.chance(contestFoulP(STRIP_FOUL_P, nearest) * (inCone ? 0.5 : 1))) return { kind: "foul", defender: nearest, type: rng.chance(0.6) ? "holding" : "pushing" };
	if (rng.chance(STRIP_SUCCESS)) return { kind: "strip", defender: nearest };
	return { kind: "none" };
};

/**
 * How contested a release from `pos` is, 0 to about 1: the nearest defender who is not behind the shooter (at the
 * Ring that is the Warden himself), by distance, by how squarely he stands between the ball and the Keep, by his reach and by the shooter's
 * composure. `delaySec` ahead the man has closed for that long, which is why a pass has to arrive before he does; `closing`
 * gives a defender his own time, for a runner whose own man goes with him while the rest are still on the ball.
 * The release and the price both read this and nothing else. Draws nothing.
 */
export const releaseContest = (state: MatchState, shooter: PlayerLive, pos: { x: number; y: number }, delaySec = 0, closing: ((d: PlayerLive) => number) | null = null): number => {
	const r = Math.max(1e-6, Math.hypot(pos.x, pos.y));
	let most = 0;
	for (const d of onPitchPlayers(state, otherSide(shooter.side))) {
		const closed = CONTEST_CLOSE_MPS * Math.max(0, (closing ? closing(d) : delaySec) - CONTEST_CLOSE_REACT_SEC);
		const gap = dist(d.pos, pos);
		const near = closed > 0 ? Math.max(Math.min(gap, BALL_STANDOFF), gap - closed) : gap;
		if (near >= CONTEST_RANGE_M) continue;
		const front = gap < 1e-6 ? 1 : -((d.pos.x - pos.x) * pos.x + (d.pos.y - pos.y) * pos.y) / (gap * r);
		// Square in front is a full contest, level with him is half of one, behind him is none.
		const square = Math.max(0, Math.min(1, 0.5 + 0.5 * front + (front > 0.7 ? 0.15 : 0)));
		const close = Math.min(1, (CONTEST_RANGE_M - near) / (CONTEST_RANGE_M - CONTEST_FULL_M));
		most = Math.max(most, close * square * (1 + CONTEST_REACH_SWING * z50(d.attrs.reach, centerOf("reach"))));
	}
	return most * Math.max(0, 1 - CONTEST_COMPOSURE_SWING * z50(shooter.attrs.composure, centerOf("composure")));
};

/**
 * The defender other than the Warden nearest the shot line and close enough in front of the shooter to get a palm to it.
 * `delaySec` ahead, each has closed toward the point goal-side of the shooter for that long. The price used to leave him
 * out of any shot but the one in hand, so a Warden's look with a Pivot standing in it was promised at 0.34 points and came to 0.23.
 */
export const laneBlocker = (state: MatchState, shooter: PlayerLive, pos: { x: number; y: number }, delaySec = 0, closing: ((d: PlayerLive) => number) | null = null): { attrs: PlayerLive["attrs"]; perpM: number; id: string } | null => {
	const r = Math.max(1e-6, Math.hypot(pos.x, pos.y));
	const ux = -pos.x / r;
	const uy = -pos.y / r;
	let best: { attrs: PlayerLive["attrs"]; perpM: number; id: string } | null = null;
	for (const d of onPitchPlayers(state, otherSide(shooter.side))) {
		if (d.isWarden) continue;
		let px = d.pos.x - pos.x;
		let py = d.pos.y - pos.y;
		const closed = CONTEST_CLOSE_MPS * Math.max(0, (closing ? closing(d) : delaySec) - CONTEST_CLOSE_REACT_SEC);
		if (closed > 0) {
			const gx = ux * BALL_STANDOFF - px;
			const gy = uy * BALL_STANDOFF - py;
			const gap = Math.max(1e-6, Math.hypot(gx, gy));
			if (gap > CONTEST_RANGE_M + closed) continue;
			px += gx * Math.min(1, closed / gap);
			py += gy * Math.min(1, closed / gap);
		}
		const along = px * ux + py * uy;
		if (along < 0 || along > 2.5) continue;
		const perp = Math.abs(px * uy - py * ux);
		if (perp <= BLOCK_OTHER_RANGE && (!best || perp < best.perpM)) best = { attrs: d.attrs, perpM: perp, id: d.id };
	}
	return best;
};

export interface GroundResult {
	picker: PlayerLive;
	contested: boolean;
	contestants: PlayerLive[];
}

/**
 * Who picks up a ground ball at `pos`, if anyone is within reach. Nobody
 * picks up until someone is in range now; once one is, everyone who reaches
 * range within the beat at his current velocity contests it.
 */
export const groundContest = (state: MatchState, pos: { x: number; y: number }, rng: Rng, blocked: string | null): GroundResult | null => {
	const near: PlayerLive[] = [];
	let inRangeNow = false;
	for (const p of state.players.values()) {
		if (!p.onPitch || p.id === blocked) continue;
		if (p.mode === "gate") continue;
		const reach = PICKUP_RADIUS + PICKUP_RADIUS_SWING * z50(p.attrs.groundBall, centerOf("groundBall"));
		const now = dist(p.pos, pos) <= reach;
		const withinBeat = now || dist({ x: p.pos.x + p.vel.x * PICKUP_BEAT_SEC, y: p.pos.y + p.vel.y * PICKUP_BEAT_SEC }, pos) <= reach;
		if (now) inRangeNow = true;
		if (withinBeat) near.push(p);
	}
	if (!inRangeNow) return null;
	if (near.length === 1) return { picker: near[0]!, contested: false, contestants: near };
	const weights = near.map((p) => Math.exp(0.06 * (p.attrs.groundBall + p.attrs.strength - 100)));
	const picker = rng.weightedPick(near, weights);
	const contested = near.some((p) => p.side !== picker.side);
	return { picker, contested, contestants: near };
};
