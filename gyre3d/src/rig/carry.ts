/** Where a carried ball is actually held, and which hand holds it.
 *
 * The engine parks a held ball on the carrier's own vertical axis at
 * `BALL_HAND_HEIGHT`, which is exactly where a standing head is. That point is a
 * possession record, not a hand position, and posing it literally is what made
 * every carry wrong: both hands welded beside the athlete's ear at every speed,
 * no arm swing at all, and a trunk permanently twisted and a head permanently
 * shoved aside to make room for a ball that was inside them.
 *
 * The offset below is presentation only. The engine's point is untouched, and
 * the displacement in plan stays under a quarter of a metre -- well inside the
 * .55 m the engine itself treats as "at the player" for a contact. The rig and
 * the ball mesh both read it, so the ball is always drawn in the hands holding
 * it and never anywhere else.
 */
import { MathUtils as M, Vector3 as V } from "three";
import { BALL_HAND_HEIGHT } from "../../../src/engine/positional/constants";
import { phaseOffset } from "./gait";
import { RIG } from "./dimensions";

const HOLD = new V(0, BALL_HAND_HEIGHT, 0);
/** The skull's own centre, and how far a drawn ball has to stay off it.
 *
 * A high catch arrives on the athlete's vertical axis above the head and the hold point
 * is on that same axis below it, so the straight line between them runs through the
 * skull: for a tenth of a second the ball was inside the head, and the neck spent that
 * tenth trying to duck out from under a ball it could not get out from under, at a
 * thousand degrees a second. A catch comes down in FRONT of the face, which is the one
 * direction a pair of hands can bring it, and this is the only place that can say so --
 * the ball mesh and the rig both read the offset, so correcting it here corrects both. */
const SKULL = new V(0, RIG.standHip + RIG.torso + RIG.headOffset, 0), SKULL_ROOM = .30;
/** Two hands at the chest, and one hand at the ribs once the athlete is running. */
const CRADLE = { lateral: 0, rise: -.34, ahead: -.26 }, TUCKED = { lateral: .19, rise: -.50, ahead: -.12 };

/** -1 carries on the left, +1 on the right. Deterministic per athlete, like the gait phase. */
export const carrySide = (id: string) => (phaseOffset(id) < .5 ? -1 : 1);

export interface CarryFrame {
	/** Offset from the engine's held-ball point to the point the rig holds it at. */
	offset: V;
	/** How much of that offset applies. A ball still travelling to the hand is where
	 * the engine's gather says it is -- moving that would be a lie about a position
	 * the engine is authoritative over -- so the offset arrives with the gather, and
	 * a ball nowhere near the hold point never takes one at all. */
	settle: number;
	/** How far the carry has left the two-handed cradle for a one-armed tuck. A walk
	 * still needs both hands; a runner needs the free arm back for the gait. */
	tuck: number;
	side: number;
}

/** `gather` is the engine's gather progress: 0 at the catch, 1 once the ball has
 * arrived in the hand. A ball that is simply held has no gather and passes 1. */
export function carryFrame(id: string, ball: V, speed: number, gather = 1): CarryFrame {
	const settle = (1 - M.smoothstep(ball.distanceTo(HOLD), .10, .90)) * M.clamp(gather, 0, 1);
	const tuck = M.smoothstep(speed, 1.2, 3.0), side = carrySide(id);
	const offset = new V(side * TUCKED.lateral * tuck,
		M.lerp(CRADLE.rise, TUCKED.rise, tuck),
		M.lerp(CRADLE.ahead, TUCKED.ahead, tuck)).multiplyScalar(settle);
	const off = ball.clone().add(offset).sub(SKULL), room = off.length();
	if (room < SKULL_ROOM) {
		// Out of the skull along the line it is already off it, biased hard forward: a ball
		// exactly on the axis has no such line, and forward is where the hands are.
		const out = room > 1e-4 ? off.divideScalar(room) : new V(0, 0, -1);
		offset.addScaledVector(out.setZ(out.z - .9).normalize(), SKULL_ROOM - room);
	}
	return { offset, settle, tuck: tuck * settle, side };
}
