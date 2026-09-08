/** The ball as a spring: compression and ringing, in closed form.
 *
 * The engine resolves a contact as an instant -- a flight is truncated at the surface
 * and a new segment launched from the point (`flight.ts` relaunch) -- which is the
 * right thing for a resolver and leaves the picture with a billiard ball. A 0.40 bar
 * bladder is not one: it goes flat against the coping by a couple of centimetres and
 * comes off it wobbling. Both are one damped oscillator, and both are written out here
 * as functions of the time since the contact, so nothing is integrated and a frame at
 * any playback speed, scrubbed to any instant, reads the same shape.
 *
 * Inside the contact the ball is a half-sine of compression over `BALL_CONTACT_SEC`;
 * after it the same spring rings free, signed, so the ball overshoots into a prolate
 * shape between the oblate swings and decays with the restitution's own damping. A
 * sustained contact -- the ball at rest on the floor, gripped in a hand -- is the static
 * deflection of the spring under the force, with no ringing at all.
 */
import { Vector3 } from "three";
import { BALL_CONTACT_SEC, BALL_DAMPING, BALL_RADIUS, BALL_RING_SEC, BALL_STIFFNESS, BALL_TIME_SCALE } from "./constants";

export interface BallContact {
	/** When, in the ledger's own time base. */
	t: number;
	/** Direction the surface pushes the ball, unit, in viewer axes. */
	normal: [number, number, number];
	/** Speed into the surface along the normal, m/s. Zero for a sustained contact. */
	speed: number;
	/** A sustained load, N: the ball's own weight on the floor, a grip. Static, no ringing. */
	force?: number;
}

export interface Squash {
	/** Unit direction of the compression. */
	axis: Vector3;
	/** Metres along the axis; positive is oblate along it, negative the prolate overshoot. */
	depth: number;
}

/** How deep the ball is beyond a plane this far from its centre, so no squash can ever
 * turn it inside out. */
const MAX_DEPTH = BALL_RADIUS * .6;
const RING_RATE = Math.sqrt(1 - BALL_DAMPING ** 2) / BALL_TIME_SCALE;

/** One contact's signed depth at `t`; zero before it and once it has rung out. */
export const depthOf = (contact: BallContact, t: number): number => {
	const u = t - contact.t;
	if (!(u >= 0)) return 0;
	if (contact.force !== undefined) return Number.isFinite(contact.force) ? Math.max(0, contact.force) / BALL_STIFFNESS : 0;
	const peak = contact.speed * BALL_TIME_SCALE;
	if (!Number.isFinite(peak) || peak <= 0) return 0;
	if (u < BALL_CONTACT_SEC) return peak * Math.sin(Math.PI * u / BALL_CONTACT_SEC);
	if (u > BALL_RING_SEC) return 0;
	// The free ring picks up where the contact let go: the surface left at the end of the
	// half-sine, and the spring carries on from zero displacement at full speed outward.
	const since = u - BALL_CONTACT_SEC;
	return -peak * Math.exp(-BALL_DAMPING * since / BALL_TIME_SCALE) * Math.sin(RING_RATE * since);
};

/** The sum of every contact still acting at `t`, as one squash. The axis is the
 * depth-weighted mean of the normals, and with nothing acting it is up, so a ball with
 * no contact is a sphere squashed by nothing along a direction that does not matter. */
export const squashAt = (contacts: readonly BallContact[], t: number, out: Squash = { axis: new Vector3(0, 1, 0), depth: 0 }): Squash => {
	let x = 0, y = 0, z = 0, depth = 0;
	for (const contact of contacts) {
		const d = depthOf(contact, t);
		if (d === 0) continue;
		const [nx, ny, nz] = contact.normal;
		const w = Math.abs(d);
		x += nx * w; y += ny * w; z += nz * w; depth += d;
	}
	out.axis.set(x, y, z);
	if (!(out.axis.lengthSq() > 1e-18)) out.axis.set(0, 1, 0); else out.axis.normalize();
	out.depth = Number.isFinite(depth) ? Math.max(-MAX_DEPTH, Math.min(MAX_DEPTH, depth)) : 0;
	return out;
};
