/** Shared anatomical lengths in metres; geometry and IK must use the same values. */
export const RIG = {
	thigh: .47, shin: .465, upperArm: .34, forearm: .285,
	torso: .58, headOffset: .193, idleHip: 1.0, ankle: .065,
	/** The shoe, as the pose solver and the mesh both have to see it. `soleDrop` is how
	 * far the shoe's own origin sits above the sole it stands on, `soleHalf` is half the
	 * sole's length -- the lever the foot pitches over, which is what lifts the origin
	 * when the heel or the toe comes up -- and the ankle sits `ankleUp` above that origin
	 * and `ankleBack` behind it. The solver used to place the ankle with a formula of its
	 * own that dropped the `ankleBack` lever entirely, so a foot up on its toe put the
	 * ankle two centimetres below and two behind the shoe it is welded to: the shin
	 * entered the heel, and the leg was asked to span four centimetres it should never
	 * have been asked for. `ankle` is the two heights added, which is the standing
	 * ankle height, and every term here is exact at pitch zero. */
	soleDrop: .037, soleHalf: .12, soleHalfWidth: .046, ankleUp: .028, ankleBack: .035,
	/** Half-widths of the joint roots, measured on the pelvis and chest frames. */
	hipHalf: .105, shoulderHalf: .170, shoulderDrop: .085,
	/** Ready-stance hip height and half-stance width.
	 *
	 * These two and the leg above are one measurement, not three: the knee angle the
	 * athlete stands in is whatever is left over once the hip is put at `standHip` and
	 * the foot at `standHalf`. The legs used to be .50/.49, a straight-leg hip height
	 * of 1.055 -- ten centimetres above where the athlete was actually being stood --
	 * so the ready stance came out at fifty-two degrees of knee flexion and every gait
	 * curve above it inherited the crouch. A ready stance is eighteen to twenty-five
	 * degrees; fifty is a squat, and an athlete who never leaves it reads as a puppet
	 * hung a little too low on its strings. The legs are now sized so that this hip
	 * height IS the ready stance: `standHip - ankle` against `thigh + shin` gives
	 * nineteen degrees, and the walk and run curves have room to extend above it.
	 *
	 * The leg is sized by the stride as well as by the stance. A walk's ankle sweeps
	 * `stride * duty` against the hips -- nine tenths of a metre at a walking pace --
	 * and the leg has to span that from a footfall in front to a toe-off behind without
	 * the hips having to sit down for either end. Cut shorter than this, the step
	 * planner has to end each stance early to keep the trailing foot inside the leg,
	 * and a walk acquires a flight phase, which is the one thing a walk is defined by
	 * not having.
	 * Standing tall on locked knees reads as a mannequin, so the flexion is real. */
	standHip: .985, standHalf: .175,
} as const;

/** How far the shoe's own origin sits above the plane it is standing on, given how the
 * foot is pitched and rolled. The shoe levers over the half-length of its sole when it
 * pitches and over the half-width when it rolls, so a foot on its outside edge is a
 * shoe held higher than a flat one -- and the pose solver and the mesh have to agree
 * about that to the millimetre, or the ankle leaves the shoe it is welded to. One
 * function, read by both.
 *
 * `soleHalfWidth` is the flat of the outsole rather than the widest the shoe gets:
 * the sole's own section is a lens, so its edge is above the ground and the lever a
 * roll actually turns over is the patch that was touching. */
export const soleLift = (pitch: number, roll: number) =>
	RIG.soleDrop * Math.abs(Math.cos(pitch) * Math.cos(roll))
	+ RIG.soleHalf * Math.abs(Math.sin(pitch)) + RIG.soleHalfWidth * Math.abs(Math.sin(roll));
