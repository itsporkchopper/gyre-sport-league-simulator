/**
 * The carrier's play at an instant, as the presentation names it: how far he is set to
 * throw, and how far he is shielding the ball from a presser.
 *
 * Until this existed the snapshot computed both, and the loop knew neither, so a throw
 * left from nowhere in particular: the rig drew a shooter cocked at the shoulder for
 * half a second of hold and then, on the release frame, drew the throw starting from
 * the chest cradle, because the flight state said nothing about the pose the carry was
 * in when it ended. The loop now stamps this on every release it makes and on every
 * carry it starts, and the snapshot reads it back on the way in as well as the way
 * out. Nothing here draws or decides: it is arithmetic over resolved state, and the
 * only reason it lives beside the loop rather than in `live.ts` is that both need it
 * and the presentation must not be the one the loop imports.
 */
import { pressingDefender } from "./contest";
import { STRIP_RANGE } from "./constants";
import { dist, type MatchState, type PlayerLive } from "./state";
import { hypot } from "../../geometry/angles";

/** A smoothstep over [lo, hi]: 0 below, 1 above. The fade every presentation weight uses. */
export const ramp = (x: number, lo: number, hi: number): number => {
	const u = Math.min(1, Math.max(0, (x - lo) / (hi - lo)));
	return u * u * (3 - 2 * u);
};

/** A press engages a little outside the range the hazard is charged at, so the hands are at the ball before it is. */
export const PRESS_FADE_M = 0.5;
/** How long a carrier takes to get set once the loop has decided he is holding, s. */
export const SET_RISE_SEC = 0.5;
/** A set is a standing thing: over this band of carrier speed it gives way to the carry. */
export const SET_STILL_MPS = 0.3, SET_MOVING_MPS = 1.2;
/** How long a set takes to give way to the carry that was decided out of it, s: the ball
 * comes down from the shoulder to the cradle over the first steps rather than in a tick. */
export const SET_FADE_SEC = 0.3;
/** How long after a catch the carrier takes to answer a presser already on him, s. */
export const SHIELD_RISE_SEC = 0.25;

export interface CarrierPlay {
	/** How far the carrier is set to throw, 0 to 1. */
	set: number;
	/** How far the carrier is shielding the ball, 0 to 1, and from whom. */
	shield: number;
	presser: string | null;
}

export const NO_PLAY: CarrierPlay = { set: 0, shield: 0, presser: null };

/** The play the carrier of a held ball is in. `NO_PLAY` when the ball is not held by `c`. */
export const carrierPlay = (s: MatchState, c: PlayerLive): CarrierPlay => {
	const b = s.ball;
	if (b.kind !== "held" || b.by !== c.id) return NO_PLAY;
	// The presser is whoever is inside the press's own fade of the carrier, whether or
	// not the carrier has answered him yet; the shield is the answer, and it rises.
	const near = pressingDefender(s, c, STRIP_RANGE + PRESS_FADE_M);
	const pressing = near ? 1 - ramp(dist(c.pos, near.pos), STRIP_RANGE, STRIP_RANGE + PRESS_FADE_M) : 0;
	const presser = near && pressing > 1e-6 ? near.id : null;
	const shield = pressing * ramp(s.t - b.heldSinceT, 0, SHIELD_RISE_SEC);
	const speed = hypot(c.vel.x, c.vel.y);
	// A hold the loop decided is a carrier waiting for the Window, set to throw; the
	// weight rises over the first half second, because the decision takes one tick and
	// the body does not, and fades with his own speed. A carry decided out of a set keeps
	// what was left of it for a few tenths, so the ball comes down from the shoulder.
	const set = b.action?.kind === "hold"
		? ramp(s.t - b.action.sinceT, 0, SET_RISE_SEC) * (1 - ramp(speed, SET_STILL_MPS, SET_MOVING_MPS))
		: b.action?.kind === "carry" ? b.action.fromSet * (1 - ramp(s.t - b.action.sinceT, 0, SET_FADE_SEC)) : 0;
	return { set, shield, presser };
};
