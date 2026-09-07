/** A leg or an arm as one continuous surface, joint included.
 *
 * A limb used to be two cylinders and a ball: thigh, shin, and a sphere wedged into the
 * knee to cover the gap the two cylinder ends left between them. That reads as a doll
 * from every angle and for three separate reasons. A ball is not the shape of the
 * outside of a knee. A linear taper is not the shape of a calf, which is a belly high on
 * the shin and a tendon below it, nor of a thigh, which carries its width at the hip.
 * And a cylinder end is a hard circular crease exactly where the eye is looking for the
 * joint to be soft.
 *
 * `LimbCurve` threads one skin over both bones. The rings near the joint interpolate
 * their orientation between the two, which is what makes the surface fold there rather
 * than crease, and the centreline is pushed a little to the outside of the fold so the
 * kneecap and the point of the elbow stay on the outside of the bend where they belong
 * instead of collapsing into it.
 *
 * The roll of the rings is the anatomical one. A cross-section that is not round has to
 * know which way it faces, and a bent limb says so itself: the plane of the fold is the
 * plane the three joints lie in. A limb near full extension has no such plane -- the
 * three points are collinear and the fold could be anywhere -- so it falls back on the
 * reference the body already knows, which for a leg is the way the toe is pointed and
 * for an arm is the way the elbow was solved to.
 */
import { MathUtils as M, Quaternion as Q, Vector3 as V } from "three";
import type { Curve, Profile } from "./skin";

const UP = new V(0, 1, 0);
/** How far either side of the joint the two bones' frames blend into each other, in
 * metres of limb. Much narrower and the fold creases; much wider and the thigh starts to
 * bend, which is a limb made of rubber rather than of bone.
 *
 * In metres and not as a fraction of the limb, because a knee and an elbow are about the
 * same size and an arm is two thirds the length of a leg. Written as a fraction, the
 * band that was right for a knee gave an elbow five centimetres where the leg had eight
 * -- and an elbow folds twice as far as a knee does, so it was the one that needed more.
 * A carried arm creased at a hard V with a point on the outside of it. This is the leg's
 * own band, to the millimetre; only the arm changes. */
const FOLD = .080;
/** How far the surface is carried to the outside of a fully folded joint, as a share of
 * the bone above it: a knee stands proud of the crease by more than an elbow does, and
 * both by more than nothing, which is a hinge pinched shut. */
const JOINT_OUT = .060;
/** How much wider the rings inside the fold get at a fully folded joint. Two rigid tubes
 * meeting at a corner cannot fill it -- the offset that would takes a tenth of a metre at
 * an elbow carried at a hundred and forty degrees -- so a joint that keeps the width it
 * had straight comes to a point on the outside of every hard bend. A real one does not
 * keep it: the tissue bunches, and an elbow and a knee are both visibly thicker shut than
 * open. Zero at full extension, so a straight limb is the limb it always was. */
const JOINT_SWELL = .42;

export class LimbCurve implements Curve {
	private readonly proximal = new V();
	private readonly joint = new V();
	private readonly distal = new V();
	private readonly upper = new V();
	private readonly lower = new V();
	private readonly out = new V();
	private readonly axis = new V();
	private readonly across = new V();
	private readonly front = new V();
	private readonly upperQuat = new Q();
	private readonly lowerQuat = new Q();
	private readonly roll = new Q();
	private split = .5;
	private fold = 0;
	private bunch = 0;
	private proud = 0;
	/** `FOLD` as a fraction of this limb's own parameter. */
	private band = .085;

	/** `reference` points the way the joint does when the limb is straight and the fold
	 * plane is undefined; it need not be perpendicular to the bones. */
	set(proximal: V, joint: V, distal: V, reference: V, split: number): this {
		this.proximal.copy(proximal); this.joint.copy(joint); this.distal.copy(distal);
		this.split = split;
		// Both bones point the way the limb runs, proximal to distal.
		this.upper.copy(joint).sub(proximal); this.lower.copy(distal).sub(joint);
		this.proud = this.upper.length() * JOINT_OUT;
		this.band = Math.min(.30, FOLD / Math.max(.02, this.upper.length() + this.lower.length()));
		this.upper.normalize(); this.lower.normalize();
		// The fold opens toward the outside of the bend, which is the difference of the
		// two bones. It vanishes as the limb straightens -- three collinear joints lie in
		// every plane and so pick out none -- so it gives way to the reference there.
		this.out.copy(this.upper).sub(this.lower);
		this.fold = M.smoothstep(this.out.length(), .04, .70);
		// How far the joint is folded, on its own curve. `fold` is the plane the bend picks
		// out and it is certain of that plane by forty degrees, which is the right answer
		// for carrying the corner out and the wrong one for swelling: a lightly bent arm
		// would get most of a shut elbow's tissue. This starts at twenty degrees of bend
		// and is full at a hundred and twenty, which is where a joint really is packed.
		this.bunch = M.smoothstep(this.out.length(), .35, 1.70);
		this.out.lengthSq() > 1e-8 ? this.out.normalize() : this.out.copy(reference);
		this.out.lerp(reference, 1 - this.fold);
		if (this.out.lengthSq() < 1e-8) this.out.copy(UP);
		this.out.normalize();
		this.frame(this.upper, this.upperQuat); this.frame(this.lower, this.lowerQuat);
		return this;
	}
	/** Local +y runs down the bone and local +z faces the way the joint opens, so a
	 * profile that is deeper than it is wide stays that way through a whole stride
	 * instead of rolling with whatever axis the shortest-arc rotation happened to pick. */
	private frame(bone: V, into: Q) {
		this.axis.copy(this.out).addScaledVector(bone, -this.out.dot(bone));
		if (this.axis.lengthSq() < 1e-10) this.axis.set(bone.z, 0, -bone.x);
		if (this.axis.lengthSq() < 1e-10) this.axis.set(1, 0, 0);
		this.axis.normalize();
		into.setFromUnitVectors(UP, bone);
		this.front.set(0, 0, 1).applyQuaternion(into);
		this.across.set(1, 0, 0).applyQuaternion(into);
		into.multiply(this.roll.setFromAxisAngle(UP, Math.atan2(this.axis.dot(this.across), this.axis.dot(this.front))));
	}

	/** See `Curve.swell`. Shaped like the fold itself, so the widening and the carrying-out
	 * of the corner are the same bump and cannot disagree at its edges. */
	swell(t: number): number {
		const near = 1 - M.clamp(Math.abs(t - this.split) / this.band, 0, 1);
		return 1 + JOINT_SWELL * this.bunch * near * near * (3 - 2 * near);
	}

	at(t: number, point: V, quat: Q): void {
		const along = M.clamp((t - this.split) / this.band * .5 + .5, 0, 1);
		quat.copy(this.upperQuat).slerp(this.lowerQuat, along * along * (3 - 2 * along));
		if (t < this.split) point.copy(this.proximal).lerp(this.joint, t / this.split);
		else point.copy(this.joint).lerp(this.distal, (t - this.split) / (1 - this.split));
		// Outside the fold the two bones are straight, so nothing here moves them; inside
		// it the corner is carried out to where the kneecap is.
		const near = 1 - M.clamp(Math.abs(t - this.split) / this.band, 0, 1);
		if (near > 0) point.addScaledVector(this.out, this.proud * this.fold * near * near * (3 - 2 * near));
	}
}

/** Where the knee and the elbow sit along their own limb: a bone's share of the pair.
 * A ring is spaced by its parameter, so getting this wrong bunches the rings on one
 * bone and stretches them on the other. */
export const splitOf = (upper: number, lower: number) => upper / (upper + lower);

/** The leg, hip to ankle. The thigh carries its width high and gives it up over the
 * knee; the calf is a belly on the shin over a tendon barely wider than the bone. Both
 * are deeper than they are wide, which is the difference between a leg and a table leg.
 *
 * The first tenth of it is inside the shorts and never seen, and is drawn well under
 * size on purpose. A ring is perpendicular to the femur, so a thigh swung out of
 * vertical carries the far side of a ring several centimetres above the ring's own
 * centre -- up into the band where the waist has already narrowed -- and a thigh sized
 * for the hip comes through the kit there on every stride. */
export const LEG: Profile = [
	[.000, .0430, .96], [.045, .0660, .96], [.100, .0812, .96], [.170, .0888, .95],
	[.260, .0876, .94], [.350, .0806, .93], [.430, .0722, .95], [.478, .0674, .99], [.503, .0682, 1.02],
	[.532, .0648, 1.02], [.572, .0672, 1.06], [.622, .0714, 1.10], [.672, .0688, 1.08],
	[.730, .0596, 1.02], [.800, .0500, .98], [.870, .0424, .95], [.935, .0378, .92],
	[1.000, .0352, .90],
];
/** The arm, shoulder to wrist. The bicep belly sits high on the humerus and the forearm
 * belly just below the elbow; both run out to a wrist that is flat rather than round.
 *
 * The rings crowd at the elbow. A ring can only turn the corner in the steps it is given,
 * and a sprinter carries the arm behind the hip at a hundred and forty degrees: over that
 * fold the two frames face nearly opposite ways, and one gap of five centimetres across
 * it drew a cone with a point on the end instead of an elbow. The leg was already twice
 * as dense at the knee, which bends half as far. */
export const ARM: Profile = [
	[.000, .0620, 1.00], [.090, .0622, 1.00], [.200, .0592, .99], [.310, .0546, .98],
	[.400, .0500, .97], [.448, .0474, .99], [.472, .0478, 1.02], [.502, .0466, 1.02],
	[.522, .0478, 1.03], [.544, .0492, 1.035], [.552, .0498, 1.04], [.580, .0496, 1.03],
	[.610, .0492, 1.02], [.690, .0442, .96], [.780, .0378, .88],
	[.870, .0322, .80], [.940, .0288, .74], [1.000, .0272, .70],
];
/** The sleeve, and the deltoid it is stretched over. The cap closes over the top of the
 * arm within three centimetres of the joint rather than rising clear of the jersey and
 * stopping: a cap still wider than the yoke where it ends leaves a step there, and that
 * step is what made the shoulders read as pads sewn into the shirt. */
export const SLEEVE: Profile = [
	[-.104, .0070], [-.092, .0262], [-.076, .0412], [-.055, .0550],
	[-.028, .0682], [.010, .0780], [.075, .0798], [.150, .0762],
	[.235, .0720], [.300, .0700], [.336, .0716], [.352, .0700],
];
/** The leg of a pair of shorts: a loose tube that leaves the thigh well before the knee
 * and flares as it goes, so the hem stands off the leg rather than gripping it.
 *
 * It starts well below the hip and narrow, and the reason is the tilt. A ring is
 * perpendicular to the femur, so a thigh swung thirty degrees out of vertical carries
 * the far side of its widest ring five centimetres higher than the ring's own centre --
 * up into the band where the waist has already begun to narrow. Sized to clear the
 * shorts at the hip the tube fitted; sized to clear them where the tilt actually puts
 * it, it has to leave that band alone, or the two surfaces meet and fight, and a
 * shorts-coloured quad with the wrong normals appears on the hip on every stride. */
export const SHORT_LEG: Profile = [
	[.030, .0620], [.075, .0880], [.130, .1030], [.200, .1075], [.300, .1070],
	[.380, .1060], [.424, .1092], [.438, .1062],
];
/** The cuff band, on the same curve as the sleeve and four millimetres proud of it. */
export const CUFF: Profile = [
	[.298, .0742], [.320, .0754], [.340, .0756], [.352, .0736],
];
/** The palm, wrist to knuckles. A hand used to be a ball five centimetres across parked
 * at the IK target, which is neither the size nor the shape of one and is the first
 * thing the eye goes to on a carry or a block. */
export const PALM: Profile = [
	[.000, .0268, .76], [.220, .0316, .68], [.520, .0356, .60], [.790, .0384, .56], [1.000, .0396, .54],
];
/** Two fingers, off the knuckles. A hand closes at two joints, not one, and it closes in
 * two halves: the little finger travels furthest and the index least, which is why a
 * relaxed fist is a wedge rather than a cylinder. They are blunt and close to round in
 * section: a finger tapering to a point on a section six tenths as deep as it is wide is
 * a blade, and four blades on the end of an arm is a claw at any distance the eye reads
 * the hand as a shape rather than as fingers. One tube for four fingers is a mitten,
 * and at courtside range a mitten on a ball is the thing the eye goes to instead. */
export const FINGERS: Profile = [
	[.000, .0210, .72], [.260, .0206, .70], [.520, .0194, .68], [.800, .0174, .68], [1.000, .0132, .72],
];
/** The thumb, on its own short curve off the side of the palm. */
export const THUMB: Profile = [
	[.000, .0184, .84], [.320, .0178, .86], [.680, .0166, .88], [1.000, .0138, .92],
];
