/** An athlete as capsules, read off the solved pose.
 *
 * The engine's body is a disc in plan (`movement.ts` BODY_DIAMETER_M) and a reach
 * cylinder around it (`physics/reach.ts`); the rig's is rings on curves with no volume
 * anything else can ask about. Between the two, nothing in the picture knew where an
 * athlete's shoulder was in a way another athlete's elbow could test. These are the
 * fourteen capsules that stand in for the body wherever a distance to it is needed:
 * crowding, the ball's line through a trunk, and the dents one body presses into
 * another. They are read off the pose's own joints every frame, so they are exactly
 * where the skin is, and their radii are read off the profiles the skin is threaded
 * with, so a capsule is the size of the surface it stands for.
 */
import { Vector3 } from "three";
import { RIG } from "../rig/dimensions";
import type { Pose } from "../rig/pose";
import type { Capsule } from "./collide";

export type BodyPart = "trunkLower" | "trunkUpper" | "neck" | "head"
	| "upperArmL" | "upperArmR" | "forearmL" | "forearmR" | "handL" | "handR"
	| "thighL" | "thighR" | "shinL" | "shinR";
export interface BodyCapsule extends Capsule { part: BodyPart }
export const BODY_PARTS: readonly BodyPart[] = ["trunkLower", "trunkUpper", "neck", "head",
	"upperArmL", "upperArmR", "forearmL", "forearmR", "handL", "handR", "thighL", "thighR", "shinL", "shinR"];

/** Radii, m, each read off the profile ring the surface is widest at, as the mean of
 * its width and its depth (a trunk is two thirds as deep as it is wide). */
const RADIUS: Record<BodyPart, number> = {
	/** SHORTS at the hip: .2152 wide, .600 deep. */ trunkLower: .175,
	/** JERSEY at the ribs: .2082 wide, .662 deep. */ trunkUpper: .172,
	/** NECK. */ neck: .058,
	/** SKULL widest ring: .0935 wide, 1.09 deep. */ head: .098,
	/** ARM bicep belly .0622; forearm belly .0498; PALM .0396 across a flat hand. */
	upperArmL: .058, upperArmR: .058, forearmL: .046, forearmR: .046, handL: .040, handR: .040,
	/** LEG thigh .0888; calf .0714. */ thighL: .084, thighR: .084, shinL: .066, shinR: .066,
};

export const emptyBody = (): BodyCapsule[] => BODY_PARTS.map(part => ({ part, a: new Vector3(), b: new Vector3(), r: RADIUS[part] }));

const up = new Vector3();
/** Fourteen capsules in athlete space, written into `out` (from `emptyBody`). */
export const capsulesOf = (pose: Pose, out: BodyCapsule[]): BodyCapsule[] => {
	const at = (part: BodyPart) => out[BODY_PARTS.indexOf(part)]!;
	const waist = pose.pelvis.clone().lerp(pose.chest, .45);
	at("trunkLower").a.copy(pose.pelvis); at("trunkLower").b.copy(waist);
	at("trunkUpper").a.copy(waist); at("trunkUpper").b.copy(pose.chest);
	up.set(0, 1, 0).applyQuaternion(pose.headQuat);
	// The head's own point is the base of the skull; the capsule runs up its centreline.
	at("neck").a.copy(pose.chest); at("neck").b.copy(pose.head).addScaledVector(up, -.03);
	at("head").a.copy(pose.head).addScaledVector(up, .02); at("head").b.copy(pose.head).addScaledVector(up, .10);
	for (const [i, side] of (["L", "R"] as const).entries()) {
		at(`upperArm${side}`).a.copy(pose.shoulders[i]!); at(`upperArm${side}`).b.copy(pose.elbows[i]!);
		at(`forearm${side}`).a.copy(pose.elbows[i]!); at(`forearm${side}`).b.copy(pose.hands[i]!);
		at(`hand${side}`).a.copy(pose.hands[i]!); at(`hand${side}`).b.copy(pose.hands[i]!);
		at(`thigh${side}`).a.copy(pose.hips[i]!); at(`thigh${side}`).b.copy(pose.knees[i]!);
		at(`shin${side}`).a.copy(pose.knees[i]!); at(`shin${side}`).b.copy(pose.ankles[i]!);
	}
	return out;
};

/** The same capsules placed in the world: the athlete's root position and its yaw,
 * radians about +y, exactly as `athlete.ts` places the root. */
export const toWorldCapsules = (local: readonly BodyCapsule[], position: Vector3, yaw: number, out: BodyCapsule[]): BodyCapsule[] => {
	const c = Math.cos(yaw), s = Math.sin(yaw);
	for (let i = 0; i < local.length; i++) {
		const from = local[i]!, to = out[i]!;
		to.part = from.part; to.r = from.r;
		for (const [p, q] of [[from.a, to.a], [from.b, to.b]] as const)
			q.set(position.x + p.x * c + p.z * s, position.y + p.y, position.z - p.x * s + p.z * c);
	}
	return out;
};

/** The shoulder half-width, for anyone sizing a wall's crowding band. */
export const SHOULDER_HALF = RIG.shoulderHalf;
