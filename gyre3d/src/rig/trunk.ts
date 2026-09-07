/** The kit, as profiles on the spine.
 *
 * The jersey used to be a lathe oriented by the chest and the shorts two cylinders
 * oriented by the pelvis, all three hung off the same point. So the trunk could not
 * bend -- a thrower folding at the waist tipped the hips with the ribs, because there
 * was nothing between them -- and the waist sheared: at a sprint's thirteen degrees of
 * counter-rotation the jersey's bottom ring and the shorts' top ring are the same circle
 * rotated against each other about three axes, so the seam opened on one side and the
 * two solids interpenetrated on the other.
 *
 * All four of these are rings of one curve (`SpineCurve`, in `pose.ts`) rather than
 * solids that happen to meet, and the jersey hem hangs over the waistband: a seam that
 * is covered cannot open, whatever the trunk does.
 */
import type { Profile, SkinOptions } from "./skin";

export const JERSEY: Profile = [
	[.020, .2050], [.062, .1930], [.130, .1790], [.210, .1806], [.288, .1962], [.358, .2082],
	[.418, .2158], [.462, .2152], [.502, .2062], [.532, .1862], [.556, .1400], [.578, .0820],
];
/** Wide and flat through the hip, and stopping just below the seat: the legs of a pair
 * of shorts hang on the thighs, and this is only the part that goes round both of them.
 * It has to be wider here than a waist looks, because at hip height the body is not the
 * pelvis -- it is the pelvis with a thigh either side of it, and the old profile was
 * three centimetres narrower than that, so the top of each thigh came through the kit. */
export const SHORTS: Profile = [
	[-.148, .2152, .600], [-.120, .2158, .620], [-.062, .2140, .648],
	[-.014, .2078, .664], [.028, .1810, .664], [.062, .1690, .660], [.084, .1620, .656],
];
/** The panel a number is printed on, front and back. A flat plane floating a centimetre
 * off a curved chest is the oldest tell in the book; the print is a strip of the trunk
 * itself, four millimetres proud of the jersey it is printed on, so it wraps the ribs
 * and bends with them. */
export const numberPanel = (back: boolean): SkinOptions => back
	? { profile: [[.284, .1997], [.314, .2043], [.344, .2098], [.374, .2142], [.404, .2185]], radial: 14, flatten: .66, from: -.56, to: .56, flipU: true }
	: { profile: [[.312, .2043], [.348, .2105], [.384, .2154]], radial: 12, flatten: .66, from: Math.PI - .40, to: Math.PI + .40 };
