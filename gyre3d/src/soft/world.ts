/** The soft pass, once per bind: what every body is pressed by, and what the ball is.
 *
 * Each module under `soft/` answers one question about one thing. This is the frame:
 * it reads the snapshot once, places every athlete's capsules in the world, decides
 * for each athlete which of the others, the ball and the coping are near enough to
 * press on them, builds the flesh's drive off the motion sample, folds the ball's
 * contacts and hands the viewer one squash and one set of colliders per body. It
 * owns the only history in the layer -- a contact ledger per bind pass -- because the
 * viewer binds the same meshes twice a frame, once live and once for the replay
 * inset, at two different times, and neither pass may see the other's ball.
 *
 * Crowding is read before the pose is solved (it is an input to the solve) and off
 * the published positions alone; the dents are pressed after, off the solved pose,
 * so a frame is one pass with no lag in it.
 */
import { Quaternion, Vector3 } from "three";
import { PITCH_RADIUS_M } from "../../../src/geometry/constants";
import type { MatchSnapshot } from "../match";
import { gaitProfile } from "../rig/gait";
import type { MotionSample } from "../rig/motion";
import type { Pose } from "../rig/pose";
import { capsulesOf, emptyBody, toWorldCapsules } from "./bodies";
import type { BodyCapsule } from "./bodies";
import type { Collider } from "./collide";
import { BALL_RADIUS, GRIP_FORCE_N } from "./constants";
import { ContactLedger } from "./contacts";
import type { Grip } from "./contacts";
import { crowdOf, emptyCrowd } from "./crowd";
import type { CrowdInput } from "./crowd";
import { squashAt } from "./pneumatic";
import type { Squash } from "./pneumatic";
import type { TissueDrive } from "./tissue";

export type BindPass = "live" | "inset";

/** What the world needs of an athlete, and what it hands back. `athlete.ts` is one;
 * a test can be another without a renderer. */
export interface SoftBody {
	id: string;
	visible: boolean;
	/** The root's world position and its yaw about +y, radians, as `athlete.ts` places it. */
	position: Vector3;
	yaw: number;
	pose: Pose;
	deform(soft: SoftFrame): void;
}
export interface SoftFrame { colliders: Collider[]; tissue: TissueDrive | null }

/** How near another body has to be to be worth pressing against this one, root to
 * root, m: two arms' reach and a shoulder. */
const NEAR = 2.2;
/** The coping's crowding band is in `crowd.ts`; this is how near the wall a body has to
 * be for its skin to be pressed by it, m. */
const WALL_NEAR = 1.2;
/** How hard a foot lands, m/s, per m/s the athlete is doing, plus whatever the hips
 * are dropping at: a sprinter lands harder than a walker, and a leap harder than
 * both. Capped where the flesh model is. */
const LANDING = .5;
/** How closed a hand has to be before it is gripping the ball rather than resting on it. */
const GRIPPING = .5;

const q = new Quaternion(), v = new Vector3(), w = new Vector3();

export class SoftWorld {
	private ledgers: Record<BindPass, ContactLedger> = { live: new ContactLedger(), inset: new ContactLedger() };
	private crowds = new Map<string, CrowdInput>();
	private bodies = new Map<string, { local: BodyCapsule[]; world: BodyCapsule[] }>();
	private frames = new Map<string, SoftFrame>();
	private squash: Squash = { axis: new Vector3(0, 1, 0), depth: 0 };
	private ballColliders: Collider[] = [];
	private placed: { body: SoftBody; world: BodyCapsule[] }[] = [];

	reset(pass: BindPass): void { this.ledgers[pass].reset(); }

	/** Before the pose solve: crowding for every athlete, off the published positions. */
	crowd(snapshot: MatchSnapshot): ReadonlyMap<string, CrowdInput> {
		const flightTime = snapshot.ball.flight?.timeBase === "elapsed" ? snapshot.elapsedSec : snapshot.t;
		for (const p of snapshot.players) {
			let out = this.crowds.get(p.id);
			if (!out) { out = emptyCrowd(); this.crowds.set(p.id, out); }
			crowdOf(p, snapshot.players, snapshot.ball, flightTime, out);
		}
		return this.crowds;
	}

	/** After the pose solve. `ball` is where the ball is drawn (with the carry shift), or
	 * null when it is not drawn; `holder` is the athlete whose hands it is in. */
	frame(snapshot: MatchSnapshot & { motion?: MotionSample }, pass: BindPass, bodies: Iterable<SoftBody>, ball: Vector3 | null, holder: string | null):
		{ frames: ReadonlyMap<string, SoftFrame>; squash: Squash; ballColliders: readonly Collider[] } {
		// Every body's capsules, in the world.
		this.placed.length = 0;
		for (const body of bodies) {
			if (!body.visible) continue;
			let cached = this.bodies.get(body.id);
			if (!cached) { cached = { local: emptyBody(), world: emptyBody() }; this.bodies.set(body.id, cached); }
			capsulesOf(body.pose, cached.local);
			toWorldCapsules(cached.local, body.position, body.yaw, cached.world);
			this.placed.push({ body, world: cached.world });
		}
		// The ball's own contacts, and the hand on it.
		const ledger = this.ledgers[pass];
		ledger.fold(snapshot, ball && holder ? this.grip(holder, ball) : null);
		squashAt(ledger.at(snapshot.elapsedSec), snapshot.elapsedSec, this.squash);
		// What presses on each body, in that body's own frame.
		for (const { body, world } of this.placed) {
			let frame = this.frames.get(body.id);
			if (!frame) { frame = { colliders: [], tissue: null }; this.frames.set(body.id, frame); }
			frame.colliders.length = 0;
			for (const other of this.placed) {
				if (other.body === body || other.body.position.distanceTo(body.position) > NEAR) continue;
				for (const capsule of other.world) frame.colliders.push(this.toLocalCapsule(capsule, body));
			}
			if (ball) frame.colliders.push({ kind: "sphere", sphere: { c: this.toLocalPoint(ball, body, new Vector3()), r: BALL_RADIUS } });
			const r = Math.hypot(body.position.x, body.position.z);
			if (PITCH_RADIUS_M - r < WALL_NEAR && r > 1e-6) {
				// The wall, as the plane tangent to it at the nearest point, facing the pitch.
				const nx = -body.position.x / r, nz = -body.position.z / r;
				const point = this.toLocalPoint(v.set(-nx * PITCH_RADIUS_M, 0, -nz * PITCH_RADIUS_M), body, new Vector3());
				const normal = w.set(nx, 0, nz).applyQuaternion(q.setFromAxisAngle(UP, -body.yaw)).clone();
				frame.colliders.push({ kind: "plane", plane: { point, normal } });
			}
			frame.tissue = this.drive(snapshot.motion?.[body.id], body, frame.tissue);
		}
		// What presses on the ball: the hands of whoever holds it, and any body it is in.
		this.ballColliders.length = 0;
		if (ball) for (const { world } of this.placed) for (const capsule of world) {
			if (v.copy(capsule.a).lerp(capsule.b, .5).distanceTo(ball) > capsule.r + BALL_RADIUS + capsule.a.distanceTo(capsule.b) / 2) continue;
			this.ballColliders.push({ kind: "capsule", capsule: { a: capsule.a.clone().sub(ball), b: capsule.b.clone().sub(ball), r: capsule.r } });
		}
		return { frames: this.frames, squash: this.squash, ballColliders: this.ballColliders };
	}

	private grip(holder: string, ball: Vector3): Grip | null {
		const placed = this.placed.find(p => p.body.id === holder);
		if (!placed) return null;
		const pose = placed.body.pose;
		let nearest: Vector3 | null = null, best = Number.POSITIVE_INFINITY;
		for (const [i, hand] of pose.hands.entries()) {
			if ((pose.handCurl[i] ?? 0) < GRIPPING) continue;
			const world = v.copy(hand).applyQuaternion(q.setFromAxisAngle(UP, placed.body.yaw)).add(placed.body.position);
			const d = world.distanceTo(ball);
			if (d < best) { best = d; nearest = world.clone(); }
		}
		if (!nearest || !(best < BALL_RADIUS + .12)) return null;
		const axis = ball.clone().sub(nearest);
		if (!(axis.lengthSq() > 1e-9)) return null;
		axis.normalize();
		return { axis: [axis.x, axis.y, axis.z], force: GRIP_FORCE_N };
	}

	private toLocalPoint(point: Vector3, body: SoftBody, out: Vector3): Vector3 {
		return out.copy(point).sub(body.position).applyQuaternion(q.setFromAxisAngle(UP, -body.yaw));
	}
	private toLocalCapsule(capsule: BodyCapsule, body: SoftBody): Collider {
		return { kind: "capsule", capsule: { a: this.toLocalPoint(capsule.a, body, new Vector3()), b: this.toLocalPoint(capsule.b, body, new Vector3()), r: capsule.r } };
	}
	/** The flesh's drive off the motion sample: acceleration in the athlete's frame and
	 * the time since each footfall, from the planner's own phase. */
	private drive(motion: MotionSample[string] | undefined, body: SoftBody, reuse: TissueDrive | null): TissueDrive | null {
		if (!motion) return null;
		const drive = reuse ?? { accel: new Vector3(), feet: [] };
		drive.accel.set(motion.accel[0], motion.accel[1], motion.accel[2]).applyQuaternion(q.setFromAxisAngle(UP, -body.yaw));
		const profile = gaitProfile(motion.speed, motion.posture);
		const cycleSec = motion.speed > .05 ? profile.stride / motion.speed : 1;
		const impulse = Math.min(12, LANDING * motion.speed + Math.max(0, -motion.liftRate));
		drive.feet.length = 0;
		for (const foot of motion.feet) drive.feet.push({ since: foot.phase * cycleSec, impulse, contact: foot.contact, stanceSec: profile.duty * cycleSec });
		return drive;
	}
}
const UP = new Vector3(0, 1, 0);
