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

/** The jersey, hem to collar. The shoulder is a yoke rather than a shelf: wide across
 * and shallow front to back, which is the shape a shoulder actually is and which lets
 * the deltoid sit on the end of it instead of hanging off a cliff. */
export const JERSEY: Profile = [
	[.020, .2050, .660], [.062, .1930, .660], [.130, .1790, .660], [.210, .1806, .662],
	[.288, .1962, .664], [.358, .2082, .662], [.418, .2160, .650], [.462, .2196, .622],
	[.500, .2148, .588], [.529, .2000, .552], [.554, .1810, .520], [.575, .1520, .534],
	[.591, .1120, .576], [.604, .0800, .630],
];
/** Wide and flat through the hip, and stopping just below the seat: the legs of a pair
 * of shorts hang on the thighs, and this is only the part that goes round both of them.
 * It has to be wider here than a waist looks, because at hip height the body is not the
 * pelvis -- it is the pelvis with a thigh either side of it, and the old profile was
 * three centimetres narrower than that, so the top of each thigh came through the kit.
 *
 * The last two rings tuck back inside the legs. A tube that ends wider than the tube
 * below it ends in a shelf, and this one ended seven millimetres proud of the front of
 * both thighs: a hard horizontal lip cutting across them, which read as a skirt worn
 * over a separate pair of shorts. Whichever piece is outside is the one the eye sees,
 * so the legs hang over the body here for the same reason the jersey hem hangs over the
 * waistband above it. */
export const SHORTS: Profile = [
	[-.148, .2152, .600], [-.120, .2158, .620], [-.062, .2148, .648],
	[-.014, .2094, .664], [.022, .1830, .666], [.046, .1600, .652], [.058, .1330, .626],
];
/** The collar band: four millimetres proud of the jersey's own collar, in the colour of
 * the shorts. A kit in one flat colour with a number on it is a training bib; the trim
 * is what says it was made for the team wearing it, and it costs one ring apiece. */
export const COLLAR: Profile = [
	[.583, .1360, .555], [.591, .1160, .576], [.598, .0988, .605], [.6045, .0840, .632],
];
/** The panel a number is printed on, front and back. A flat plane floating a centimetre
 * off a curved chest is the oldest tell in the book; the print is a strip of the trunk
 * itself, four millimetres proud of the jersey it is printed on, so it wraps the ribs
 * and bends with them. */
export const numberPanel = (back: boolean): SkinOptions => back
	? { profile: [[.270, .1966], [.315, .2048], [.360, .2125], [.405, .2181], [.450, .2226]], radial: 14, flatten: .66, from: -.62, to: .62 }
	: { profile: [[.330, .2074], [.366, .2124], [.404, .2168], [.436, .2200]], radial: 12, flatten: .66, from: Math.PI - .44, to: Math.PI + .44 };
