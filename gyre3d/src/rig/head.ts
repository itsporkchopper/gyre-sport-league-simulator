/** The head, the neck and the hair.
 *
 * A head used to be a sphere scaled a little taller than wide, with a hemisphere of
 * hair pulled over the top of it and a hard rim where the two met. A sphere has no jaw,
 * no chin, no brow and no occiput, so what it reads as is an egg -- and the hairline,
 * being a circle at one height, ran level round the skull, which no hairline does.
 *
 * These are rings on a centreline, like the trunk and the limbs, and the centreline is
 * not straight: the mass of a skull sits behind the ear and the chin comes forward and
 * down off it, so the rings shift through the profile rather than stacking on one axis.
 * Every ring carries its own front-to-back scale as well, because a head is deeper than
 * it is wide everywhere and the ratio is not the same at the crown as at the jaw.
 *
 * The hair is two pieces for one reason: a hairline is high at the front and low at the
 * nape, and a single stack of rings can only cut it level. The cap covers the crown to
 * a high front hairline; the fall is an arc over the back two thirds only, and reaches
 * down past the ears to the neck.
 */
import { Quaternion as Q, Vector3 as V } from "three";
import type { Curve, Profile } from "./skin";

/** A fixed line through a rigid part, sampled along it: `[distance, how far off-axis]`.
 * `turn` lays the whole line down, for a part -- a shoe -- whose rings stack along
 * something other than the body's up. */
export class Centreline implements Curve {
	constructor(private readonly line: readonly (readonly [t: number, offset: number])[],
		private readonly turn = new Q()) {}
	at(t: number, point: V, quat: Q): void {
		const line = this.line;
		let k = 1;
		while (k < line.length - 1 && line[k]![0] < t) k++;
		const below = line[k - 1]!, above = line[k]!;
		const span = above[0] - below[0];
		const u = span > 1e-9 ? Math.max(0, Math.min(1, (t - below[0]) / span)) : 0;
		point.set(0, t, below[1] + (above[1] - below[1]) * u).applyQuaternion(this.turn);
		quat.copy(this.turn);
	}
}

/** Where the skull's rings sit front to back. The crown and the occiput are carried
 * back off the ear; the jaw and the chin come forward of it. */
export const SKULL_LINE = new Centreline([
	[-.1184, -.0226], [-.0944, -.0181], [-.0688, -.0106], [-.0336, -.0015],
	[.0032, .006], [.0416, .0098], [.0848, .0091], [.1216, .003],
]);
/** Crown to chin: .237 m tall, .187 m across and .205 m deep. The head this replaced
 * was a quarter of a metre wide, which on a body 1.9 m tall is a mascot -- and an odd
 * thing to carry in a rig whose leg lengths are argued from the stride they have to
 * span. Widest just above the ear, and deeper than wide the whole way. */
export const SKULL: Profile = [
	[-.1168, .0136, .96], [-.1056, .0273, .92], [-.0912, .0423, .96], [-.0736, .0575, 1.02],
	[-.0512, .0714, 1.06], [-.0256, .0837, 1.08], [.0032, .0911, 1.10], [.0336, .0935, 1.09],
	[.0624, .0897, 1.07], [.0864, .0799, 1.04], [.104, .0612, 1.00], [.1184, .0302, .96],
];
/** The cap: the crown down to a front hairline above the brow. */
export const HAIR_CAP: Profile = [
	[.0544, .0957, 1.08], [.072, .0953, 1.07], [.0928, .0855, 1.03], [.1088, .0658, 1.00],
	[.1216, .0317, .96],
];
/** The fall: the back two thirds only, from the same hairline down past the ears to the
 * nape, which is where a hairline actually is once it has left the forehead. */
export const HAIR_BACK: Profile = [
	[-.0416, .0818, 1.07], [-.0224, .0911, 1.09], [.0032, .0956, 1.10], [.0288, .0972, 1.09],
	[.0496, .0942, 1.08], [.0640, .0898, 1.07], [.0760, .0836, 1.06],
];
/** The neck, collar to skull base. Wide where it leaves the shoulders and turning back
 * out under the jaw, which is the shape that makes a neck a neck rather than a dowel. */
export const NECK: Profile = [
	[-.20, .0880, .86], [.00, .0800, .88], [.24, .0680, .90],
	[.52, .0618, .93], [.78, .0596, .96], [1.00, .0620, .98],
];
