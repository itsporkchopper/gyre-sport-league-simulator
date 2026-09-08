/** Flesh with inertia, in closed form.
 *
 * The skin is rings of a rigid profile rotated per frame (`rig/skin.ts`), so nothing on
 * an athlete had any mass of its own: a sprinter's thigh, belly and upper arm arrived
 * exactly when the bone did, and a footfall the gait curves carry all the way to the
 * hips never reached the flesh on them. The body read as a shell.
 *
 * Flesh is a mass on a spring hung off the bone. Under a steady acceleration it hangs
 * back by `m a / k`; when the bone stops dead at a footfall it carries on at the speed
 * the foot landed with and rings back on the spring. Both are written out here as
 * functions of the athlete's measured acceleration (`rig/motion.ts`, already settled)
 * and the time since each footfall (the planner's own phase), so nothing is integrated
 * and a frame scrubbed to any instant, live or in the replay inset, reads the same.
 */
import { Vector3 } from "three";
import { MAX_TISSUE, TISSUE } from "./constants";
import type { TissueClass } from "./constants";

export interface TissueDrive {
	/** Ground acceleration in athlete space, m/s^2, as the pose solver leans against it. */
	accel: Vector3;
	feet: {
		/** Seconds since this foot's footfall. */
		since: number;
		/** How fast the foot arrived, m/s: the kick the flesh takes when the bone stops. */
		impulse: number;
		contact: boolean;
		/** How long this stance lasts, s; the ring has to have gone by the end of it. */
		stanceSec: number;
	}[];
}

/** How much of the foot's landing speed the flesh is left carrying once the bone has
 * stopped. The rest goes into the floor through the leg's own absorption. */
const KICK = .25;
const scratch = new Vector3();

/** Displacement of one band of class `cls`, taking `weight` of the footfall, in
 * athlete space. Zero on a body that is doing nothing. */
export const tissueAt = (cls: TissueClass, weight: number, drive: TissueDrive, out: Vector3): Vector3 => {
	const { mass, stiffness, damping } = TISSUE[cls];
	const w0 = Math.sqrt(stiffness / mass), wd = w0 * Math.sqrt(1 - damping * damping);
	// Steady lag under the acceleration: the flesh hangs back from where the bone is going.
	out.copy(drive.accel).multiplyScalar(-mass / stiffness);
	if (!Number.isFinite(out.x) || !Number.isFinite(out.y) || !Number.isFinite(out.z)) out.set(0, 0, 0);
	// Each footfall's ring: the flesh keeps falling when the bone has stopped, and the
	// spring brings it back. Down first, because that is the way it was going.
	let kick = 0;
	for (const foot of drive.feet) {
		if (!foot.contact || !(foot.since >= 0) || !(foot.impulse > 0) || !Number.isFinite(foot.impulse)) continue;
		const v = Math.min(12, foot.impulse) * KICK * weight;
		kick += -(v / wd) * Math.exp(-damping * w0 * foot.since) * Math.sin(wd * foot.since);
	}
	out.y += kick;
	const len = out.length();
	if (!Number.isFinite(len)) return out.set(0, 0, 0);
	if (len > MAX_TISSUE) out.multiplyScalar(MAX_TISSUE / len);
	return scratch.copy(out), out;
};
