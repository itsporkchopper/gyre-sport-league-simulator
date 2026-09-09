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
import { FOUL_AGGRESSION_GAIN, FOUL_DISCIPLINE_SWING, FOUL_TROUBLE_DAMP, HIGH_CONTACT_P, PICKUP_BEAT_SEC, PICKUP_RADIUS, PICKUP_RADIUS_SWING, STRIP_FOUL_P, STRIP_RANGE, STRIP_RATE, STRIP_SKILL, STRIP_SUCCESS } from "./constants";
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
