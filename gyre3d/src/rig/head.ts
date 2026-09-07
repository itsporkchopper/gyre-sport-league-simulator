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
/** Where a fall of hair is held and where it is loose, for `Skin`'s drape. The roots
 * are on the skull and the ends are not: hair that is rigid on the head is a helmet,
 * and so is one whose sideburn is the same straight vertical line whatever the cut: the
 * arc each cut carries is how far forward of the ear it comes, which is most of what
 * separates a crop from a full head of hair at any distance a face is a face. The arc
 * and the moment an athlete cuts is the moment it shows. */
export const HAIR_DRAPE = [.055, -.045, 1] as const;
/** Three heads of hair, because one is a squad of clones.
 *
 * Complexion already varies per athlete and hair did not, so fourteen bodies with
 * fourteen skin tones still wore one haircut -- and at courtside range the haircut is
 * the larger of the two signals. Each style is a cap over the crown to a front hairline
 * and a fall over the back two thirds down to the nape, because a hairline is high at
 * the brow and low behind and one stack of level rings can only cut it flat.
 *
 * In every style the fall's top rings sit inside the cap over them by a few
 * millimetres. They are the same surface twice at that height, and two surfaces that
 * agree to a fraction of a millimetre fight along the crown. */
export const HAIRCUTS: readonly { cap: Profile; back: Profile; arc: number }[] = [
	{
		// A crop: the hairline sits well up the forehead and the nape is cut short, and the
		// sideburn stops at the front of the ear.
		arc: 1.70,
		cap: [[.0544, .0957, 1.08], [.0720, .0953, 1.07], [.0928, .0855, 1.03], [.1088, .0658, 1.00], [.1216, .0317, .96]],
		back: [[-.0416, .0818, 1.07], [-.0224, .0911, 1.09], [.0032, .0956, 1.10], [.0288, .0972, 1.09],
			[.0496, .0942, 1.08], [.0640, .0898, 1.07], [.0760, .0836, 1.06]],
	},
	{
		// Fuller, worn low at the brow and over the ears to the collar.
		arc: 2.00,
		cap: [[.0400, .0975, 1.08], [.0620, .0980, 1.08], [.0850, .0900, 1.05], [.1050, .0700, 1.01], [.1220, .0340, .96]],
		back: [[-.0620, .0700, 1.05], [-.0400, .0850, 1.07], [-.0150, .0950, 1.09], [.0120, .0985, 1.10],
			[.0380, .0985, 1.09], [.0560, .0950, 1.08], [.0700, .0880, 1.07]],
	},
	{
		// Shaved close: barely off the skull, and cut back behind the ear.
		arc: 1.52,
		cap: [[.0640, .0940, 1.08], [.0800, .0930, 1.07], [.0990, .0830, 1.03], [.1120, .0630, 1.00], [.1216, .0300, .96]],
		back: [[-.0250, .0895, 1.09], [-.0060, .0938, 1.10], [.0160, .0952, 1.10], [.0360, .0948, 1.09],
			[.0530, .0918, 1.08], [.0660, .0862, 1.06]],
	},
];
/** The neck, collar to skull base. Wide where it leaves the shoulders and turning back
 * out under the jaw, which is the shape that makes a neck a neck rather than a dowel. */
export const NECK: Profile = [
	[-.20, .0880, .86], [.00, .0800, .88], [.24, .0680, .90],
	[.52, .0618, .93], [.78, .0596, .96], [1.00, .0620, .98],
];

/** A beard, on the same rings as the skull and two and a half millimetres proud of it.
 * The jaw and the chin only. A ring is level, so a beard built out of rings has a flat
 * cheek line however far up it is taken -- and a flat line across the cheekbones is a
 * balaclava. It thins as it goes: two and a half millimetres proud at the chin, where a
 * beard really is thick, and four tenths of one at the top, so the last ring converges on
 * the face rather than standing off it. A ring at a fixed offset ends in a ledge with a
 * shadow under it, and a ledge across both cheeks is the balaclava again whatever height
 * it is cut at. Kept to the jaw, where the line really is roughly level, and stopping
 * short of the ears, where the hair's own fall comes down to meet it. */
export const BEARD: Profile = [
	[-.1130, .0207, .96], [-.1040, .0315, .93], [-.0900, .0458, .97],
	[-.0730, .0600, 1.02], [-.0560, .0700, 1.05], [-.0470, .0741, 1.06],
	[-.0400, .0772, 1.07],
];
export const BEARD_ARC = { from: Math.PI - 1.15, to: Math.PI + 1.15 };
