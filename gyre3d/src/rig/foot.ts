/** The shoe.
 *
 * A shoe used to be a capsule with a box under it: an ellipsoid the same width at the
 * heel as at the ball, and a flat slab of sole with square ends that stuck out past it
 * at the toe. A foot is none of those things. It is narrow and tall at the heel, narrow
 * again at the waist, wide and low at the ball, and it tapers to a toe that is lifted
 * off the floor -- and the sole under all of that follows the same outline rather than
 * being a rectangle the foot happens to sit on.
 *
 * The rings stack along the foot rather than up the body, so the centreline is laid
 * down: `t` runs from the toe to the heel, the ring's own plane is the cross-section of
 * the shoe, and the offset in the line is how high that cross-section rides -- which is
 * what gives the shoe its arch and its toe spring.
 */
import { Quaternion as Q, Vector3 as V } from "three";
import { Centreline } from "./head";
import type { Profile } from "./skin";

/** Lay the rings across the foot: the curve runs along the athlete's own forward axis. */
const LAID = new Q().setFromAxisAngle(new V(1, 0, 0), Math.PI / 2);
/** How high each cross-section rides, as the distance the ring is carried off the
 * shoe's own origin. The sole plane is `RIG.soleDrop` below that origin, so the numbers
 * here are what give the shoe its arch under the instep and its spring at the toe. */
export const SHOE_LINE = new Centreline([
	[-.130, .0030], [-.112, .0060], [-.086, .0075], [-.052, .0035], [-.018, .0000],
	[.012, -.0045], [.042, -.0125], [.072, -.0205], [.098, -.0225], [.114, -.0210],
], LAID);
/** Toe to heel: `[distance along the foot, half-width, how tall against that width]`.
 * Narrow and tall at the heel, narrow again at the waist, wide and low at the ball, and
 * tapering to a toe held clear of the floor. The underside is flat from the heel to the
 * ball, because that is the plane the athlete is standing on. */
export const SHOE: Profile = [
	[-.130, .0190, .579], [-.112, .0360, .500], [-.086, .0500, .470], [-.052, .0580, .509],
	[-.018, .0604, .546], [.012, .0574, .653], [.042, .0514, .885], [.072, .0474, 1.129],
	[.098, .0430, 1.244], [.114, .0368, 1.277],
];
/** The outsole is a shell on the shoe rather than a slab under it: the same rings, four
 * millimetres proud, over the bottom hundred and forty degrees only. A sole modelled as
 * its own solid leaves a slot between the two wherever the upper is the narrower of the
 * pair, which is everywhere the eye actually looks at a shoe. */
export const SOLE: Profile = [
	[-.130, .0235, .638], [-.112, .0405, .543], [-.086, .0545, .505], [-.052, .0625, .536],
	[-.018, .0649, .570], [.012, .0619, .670], [.042, .0559, .885], [.072, .0519, 1.108],
	[.098, .0475, 1.211], [.114, .0413, 1.235],
];
/** Straight down is the ring's own zero, so the shell is an arc about it. */
export const SOLE_ARC = { from: -1.26, to: 1.26 };
