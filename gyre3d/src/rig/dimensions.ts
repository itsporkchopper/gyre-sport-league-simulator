/** Shared anatomical lengths in metres; geometry and IK must use the same values. */
export const RIG = {
	thigh: .50, shin: .49, upperArm: .34, forearm: .38,
	torso: .58, headOffset: .24, idleHip: 1.0, ankle: .065,
	/** Half-widths of the joint roots, measured on the pelvis and chest frames. */
	hipHalf: .105, shoulderHalf: .188, shoulderDrop: .085,
	/** Ready-stance hip height and half-stance width. Standing tall on locked knees
	 * reads as a mannequin, so the neutral pose keeps a little knee flexion. */
	standHip: .955, standHalf: .175,
} as const;
