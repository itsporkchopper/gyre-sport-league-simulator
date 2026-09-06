import { RIG } from "./dimensions";
import { Euler, MathUtils as M, Quaternion as Q, Vector3 as V } from "three";
import { gaitProfile, phaseOffset, sampleFoot } from "./gait";
import { carryFrame } from "./carry";
export { phaseOffset } from "./gait";
import type { PlayerAction } from "../../../src/engine/live";

/** The skeletal solve for one athlete, in athlete-local space.
 *
 * The earlier solver posed the body as bare points. The trunk had no orientation of
 * its own, so the hips and shoulders stayed square to the heading through every
 * phase of a stride, and each arm was IK'd at a point hanging below its shoulder,
 * which straightened the lead arm out in front on the forward swing. Those two
 * omissions are what read as "stiff" no matter how good the foot cycle was.
 *
 * This solver carries an explicit pelvis, chest and head orientation, so the trunk
 * counter-rotates against the legs and the head stays level while the trunk leans.
 * Arms are built by forward kinematics -- shoulder flexion, abduction, humeral
 * rotation and a real elbow angle -- and only then converted into an IK target, so
 * a reach and a stride share one arm model and every segment keeps its length.
 * Reaches place the trunk by relaxing a hip hinge until the shoulders sit a
 * comfortable arm's length from the ball, rather than by a table of special cases.
 */

export interface PoseInput {
	id: string; time: number; speed: number; distance: number; action: PlayerAction;
	/** Ball centre in the athlete's local space: the engine's possession point, which
	 * is not a hand position. `Pose.carry` is where the rig actually holds it. */
	ball?: V;
	/** Engine gather progress, 0 at the catch and 1 once the ball is in the hand.
	 * Absent means the ball is simply held. */
	gather?: number;
	cycle?: number;
	/** Seconds since authoritative release/contact. */
	actionTime?: number;
	releaseOrigin?: V;
	releaseDirection?: V;
	moveDirection?: V;
	/** The ball being contested, in athlete space, for a block. Absent means the
	 * engine gave no touch to reach for and the athlete plays a generic guard. */
	contact?: V;
	/** Recorded foot targets, in athlete space. */
	footTargets?: { point: V; pitch: number; yaw: number; contact: boolean }[];
}
export interface Pose {
	pelvis: V; chest: V; head: V; hips: V[]; knees: V[]; ankles: V[]; feet: V[];
	shoulders: V[]; elbows: V[]; hands: V[]; handTargets: V[];
	contacts: boolean[]; footPitch: number[]; footYaw: number[]; phase: number;
	/** Segment orientations. The mesh needs the trunk twist that points alone cannot carry. */
	pelvisQuat: Q; chestQuat: Q; headQuat: Q;
	/** Where the athlete's hands have the ball, in athlete space, or null when they
	 * have none. Through a release this is where the ball still was at the release
	 * frame, which is what keeps the throw continuous with the carry it left.
	 * See `carry.ts` for why this is not the engine's own point. */
	carry: V | null;
	/** What to add to the engine's ball position to draw the ball in those hands. It
	 * is the offset rather than the point because a ball in flight has left them: it
	 * follows its own trajectory, shifted, until the shift has faded to nothing. */
	ballShift: V | null;
}
const mix = M.lerp;
const smooth = (x: number) => x * x * (3 - 2 * x);
const UP = new V(0, 1, 0), FORWARD = new V(0, 0, -1);
/** Skull radius plus the ball's, with a little air. Anything closer is a collision. */
const HEAD_CLEARANCE = .275;
/** Pitch leans the segment forward, yaw carries the right side forward, roll lifts
 * the right side. Applied in that order so a yawed trunk still leans along its own
 * forward axis rather than along the athlete's heading. */
const orient = (pitch: number, yaw: number, roll: number) => new Q().setFromEuler(new Euler(-pitch, yaw, roll, "YXZ"));
const axisOf = (q: Q, local: V) => local.clone().applyQuaternion(q);

/** A pole controls the anatomical bend; both segment lengths remain fixed. */
export function twoBone(start: V, target: V, a: number, b: number, pole: V): [V, V] {
	const delta = target.clone().sub(start), length = delta.length();
	const direction = length > 1e-8 ? delta.divideScalar(length) : new V(0, -1, 0);
	const d = M.clamp(length, Math.abs(a - b) + .00001, a + b - .00001);
	const along = (a * a - b * b + d * d) / (2 * d);
	const bend = pole.clone().addScaledVector(direction, -pole.dot(direction));
	if (bend.lengthSq() < 1e-8) bend.set(1, 0, 0).addScaledVector(direction, -direction.x);
	bend.normalize();
	return [start.clone().addScaledVector(direction, along).addScaledVector(bend, Math.sqrt(Math.max(0, a * a - along * along))), start.clone().addScaledVector(direction, d)];
}

/** Forward kinematics for one arm, in the chest's frame.
 * `flex` swings the humerus forward, `abduct` lifts it away from the ribs, `rotate`
 * turns the elbow's hinge so the hand travels inboard, and `bend` is the elbow. */
function armSwing(sign: number, chest: Q, shoulder: V, flex: number, abduct: number, rotate: number, bend: number): { elbow: V; hand: V } {
	const local = new Q().setFromAxisAngle(new V(0, 0, 1), sign * abduct).premultiply(new Q().setFromAxisAngle(new V(1, 0, 0), flex));
	const humerus = new V(0, -1, 0).applyQuaternion(local);
	const hinge = new V(1, 0, 0).applyQuaternion(local).applyAxisAngle(humerus, sign * rotate);
	const forearm = humerus.clone().applyAxisAngle(hinge, bend);
	humerus.applyQuaternion(chest); forearm.applyQuaternion(chest);
	const elbow = shoulder.clone().addScaledVector(humerus, RIG.upperArm);
	return { elbow, hand: elbow.clone().addScaledVector(forearm, RIG.forearm) };
}

/** Stateless posing makes pause, rewind and different render rates identical. */
export function solvePose(input: PoseInput): Pose {
	const moving = M.smoothstep(input.speed, 0, .3);
	const { stride, run, sprint, duty } = gaitProfile(input.speed);
	const fullCycle = (input.cycle ?? input.distance / stride) + phaseOffset(input.id);
	const phase = ((fullCycle % 1) + 1) % 1;
	const direction = input.moveDirection?.clone().setY(0) ?? FORWARD.clone();
	direction.lengthSq() > 1e-6 ? direction.normalize() : direction.copy(FORWARD);

	const release = !input.ball && ["pass", "wallPass", "shot", "releaseRecover"].includes(input.action);
	const age = M.clamp(input.actionTime ?? .12, 0, .35);
	// Release, whip, unwind. A throw with no wind-up has to do all of its rotation
	// after the ball has gone, so the windows are spread over the action the engine
	// gives (.35 s) rather than crammed into its first tenth: a trunk that covers a
	// third of a metre in three frames reads as a glitch, not as effort.
	const recovery = M.smoothstep(age, .20, .35);
	const releaseOrigin = input.releaseOrigin ?? new V(0, 1.7, 0);
	// The engine's possession point, which is not where a hand can be; see `carry.ts`.
	const held = input.ball ?? (release ? releaseOrigin : undefined);

	// The throw's own frame. A release is built against the direction the ball
	// actually left in, never against the athlete's heading, so a throw across the
	// body is posed the same way as one straight ahead. `open` is the instant of
	// release, with the shoulders still closed on the ball; `through` is the whip
	// that follows it. A recovery release is a drop and a re-gather, not a throw.
	const aimVec = input.releaseDirection?.clone().normalize() ?? new V(0, input.action === "shot" ? .55 : .1, -1).normalize();
	const aimGround = new V(aimVec.x, 0, aimVec.z);
	aimGround.lengthSq() > 1e-6 ? aimGround.normalize() : aimGround.copy(FORWARD);
	const aimSide = new V(-aimGround.z, 0, aimGround.x);
	const aimYaw = Math.atan2(-aimGround.x, -aimGround.z);
	const effort = input.action === "releaseRecover" ? .45 : 1;
	const open = release ? (1 - M.smoothstep(age, 0, .16)) * effort : 0;
	const through = release ? M.smoothstep(age, .04, .22) * (1 - recovery) * effort : 0;
	// The release instant has to leave the carry it came out of, not replace it. Every
	// throw-specific quantity is ramped in over `launch` from whatever the athlete was
	// already doing with the ball, and every ball-specific quantity -- the widened
	// base, the stagger, the head's deference to the ball -- is faded out by `carrying`,
	// so the last frame of the throw and the first frame of the free pose agree.
	const launch = release ? M.smoothstep(age, 0, .13) : 0;
	const carrying = input.ball ? 1 : release ? 1 - recovery : 0;
	// The base a throw is taken from outlives the ball; the head's deference to the
	// ball does not, and it has to go quickly. A ball leaves the hand at a dozen
	// metres a second, but the shield is aimed at the fixed release point, so any
	// of it that survives into the whip whips the head round the chest with it.
	const shielding = input.ball ? 1 : release ? 1 - M.smoothstep(age, 0, .05) : 0;
	// Where the ball is actually held, and how much of the carry is one-armed. The
	// throw starts in the hand that carried it and rejoins the engine's release line
	// over the launch window, so neither the hands nor the drawn ball jump at the
	// release frame -- and the ball mesh reads `Pose.carry`, so it goes with them.
	const carry = held ? carryFrame(input.id, held, input.speed, input.gather) : undefined;
	const reach = held && carry ? held.clone().addScaledVector(carry.offset, release ? 1 - launch : 1) : undefined;

	// Feet. A standing athlete stands in a ready base, not with the soles touching.
	// A crouch or a throw is taken from a staggered base, not from two parallel feet.
	const grounded = 1 - moving;
	// A player already holding the ball stands staggered, so the step a throw takes is
	// a deepening of the base they were standing in, not a foot appearing a quarter of
	// a metre away in a single frame.
	const stagger = reach ? (.10 + smooth(M.clamp((1.28 - reach.y) / 1.18, 0, 1)) * .17) * carrying
		// The throw has no wind-up to step into, so the base deepens through the
		// follow-through instead of a foot sliding into place at the release frame.
		+ (release ? M.smoothstep(age, 0, .13) * (1 - M.smoothstep(age, .16, .35)) * .07 * effort : 0) : 0;
	const staggerDir = FORWARD.clone();
	if (release) staggerDir.lerp(aimGround, launch);
	else if (reach && Math.hypot(reach.x, reach.z) > .04) staggerDir.set(reach.x, 0, reach.z);
	staggerDir.lengthSq() > 1e-6 ? staggerDir.normalize() : staggerDir.copy(FORWARD);
	const stanceHalf = mix(RIG.standHalf + (reach ? .03 * carrying : 0), .09, moving), toeOut = mix(.17, .02, moving);
	const feet: V[] = [], contacts: boolean[] = [], footPitch: number[] = [], footYaw: number[] = [];
	for (let i = 0; i < 2; i++) {
		const sign = i ? 1 : -1;
		const f = sampleFoot((phase + i * .5) % 1, input.speed);
		feet.push(new V(sign * stanceHalf, f.lift, 0).addScaledVector(direction, f.travel)
			.addScaledVector(staggerDir, -sign * stagger * grounded));
		const target = input.footTargets?.[i];
		if (target) feet[i]!.copy(target.point);
		contacts.push(target?.contact ?? f.contact); footPitch.push(target?.pitch ?? f.pitch); footYaw.push(target?.yaw ?? -sign * toeOut);
	}

	// Standing still is a pose, not a freeze: breathe, settle and shift weight.
	const life = 1 - moving, beat = phaseOffset(input.id) * Math.PI * 2, clock = input.time;
	const breath = Math.sin(clock * 1.9 + beat) * life;
	const sway = Math.sin(clock * .74 + beat * 1.7) * life;
	const settle = Math.sin(clock * .51 + beat * .6) * life;

	// Pelvis height. Walking rises over the support leg; running compresses into
	// stance and rises into flight, so the two profiles cannot share one curve.
	const step = (phase % .5) * 2;
	const walkingHeight = .938 + .046 * Math.sin(Math.PI * step) ** 2;
	const support = step / (duty * 2);
	const runningHeight = support <= 1 ? .945 - .045 * Math.sin(Math.PI * support) : .945 + .055 * Math.sin(Math.PI * (step - duty * 2) / (1 - duty * 2));
	const pelvis = new V(sway * .026, mix(RIG.standHip + settle * .008, mix(walkingHeight, runningHeight, run), moving), 0);
	if (input.footTargets && run > .5) {
		const nearGround = 1 - M.smoothstep(Math.min(...feet.map(f => f.y)), 0, .12);
		pelvis.y = Math.min(pelvis.y, .945 + .055 * (1 - nearGround));
	}

	// Trunk rotation. The pelvis turns with the swinging leg and the shoulder girdle
	// turns against it; without this pair the athlete scissors like a doll.
	const lead = M.clamp((feet[0]!.dot(direction) - feet[1]!.dot(direction)) / Math.max(.14, stride * duty), -1, 1) * moving;
	const list = M.clamp((feet[1]!.y - feet[0]!.y) / .30, -1, 1) * moving;
	let pPitch = mix(.02, mix(.09, .13, sprint), run) * moving;
	let pYaw = -lead * mix(.05, mix(.13, .18, sprint), run);
	let pRoll = -list * .07;
	let cPitch = pPitch + mix(.035, mix(.07, mix(.16, .23, sprint), run), moving);
	let cYaw = pYaw + lead * mix(.09, mix(.21, .27, sprint), run);
	let cRoll = pRoll - list * .05 - sway * .020;
	// The head keeps its own level; a trunk that leans does not drag the eyes down.
	let headLevel = mix(.45, .70, run), headTip = -mix(.02, .09, run) * moving, headTurn = 0;
	// Where the eyes go, and how much of the head goes with them. Two weighted
	// targets rather than one, because a release moves the gaze off the ball and on
	// to the line of the throw, and interpolating the point instead of the look
	// would drag it through the athlete's own head, where the direction is
	// undefined and the neck snaps around.
	let gazes: [V, number][] = [];

	const freePelvis = pelvis.clone(), frees = [pPitch, pYaw, pRoll, cPitch, cYaw, cRoll] as const;

	if (reach) {
		// One solve covers every ball. A floor gather, a chest carry and a ball level
		// with the face differ only in where the shoulders have to end up, so the trunk
		// hinge is found by intersecting the shoulder arc with the sphere of a
		// comfortable arm's length. The trunk stops moving the moment the arms can do
		// the work, and never folds past a ball that was close to begin with.
		// The bearing is read off the engine's own point, never off the carry offset.
		// A tucked ball sits at the ribs by construction, and turning the trunk toward
		// it would be the rig chasing its own presentation: the arm covers that reach.
		// A gather, where the ball really is off to one side, still turns the athlete,
		// because there the offset has not faded in yet and the two points agree.
		const radius = Math.hypot(held!.x, held!.z);
		const bearing = radius > 1e-4 ? new V(held!.x / radius, 0, held!.z / radius) : FORWARD.clone();
		const toward = FORWARD.clone().lerp(bearing, M.smoothstep(radius, .04, .40));
		toward.lengthSq() > 1e-6 ? toward.normalize() : toward.copy(FORWARD);
		const ballYaw = Math.atan2(-toward.x, -toward.z);
		const crouch = smooth(M.clamp((1.28 - reach.y) / 1.18, 0, 1));
		const high = smooth(M.clamp((reach.y - 1.35) / .50, 0, 1));
		const far = M.smoothstep(radius, .15, 1.00);
		// Carrying at pace cannot lay the trunk back as far as a standing hold does.
		const inFace = (1 - M.smoothstep(radius, .10, .62)) * M.smoothstep(reach.y, 1.28, 1.60) * (1 - moving * .42);
		pelvis.y = mix(pelvis.y, mix(.545, .475, far), crouch);
		const L = RIG.torso - RIG.shoulderDrop;
		let hinge = crouch * mix(.50, 1.00, far) - high * .20;
		let along = crouch * far * .12, want = 0;
		for (let pass = 0; pass < 3; pass++) {
			const bu = (reach.x - pelvis.x) * toward.x + (reach.z - pelvis.z) * toward.z - along, bv = reach.y - pelvis.y;
			const span = Math.hypot(bu, bv);
			// The first pass measures the unforced reach and keeps it when the arms already
			// cover it; only a ball outside that band moves the trunk at all.
			// A throw is the one reach that wants distance: the trunk lays back off the
			// release point so the arm has somewhere to whip through.
			// The engine parks a held ball on the athlete's own vertical axis at face
			// height. Standing square to it puts the ball against the cheek, so a ball
			// that close and that high buys itself room by leaning the trunk off it.
			// The floor here used to be .30 m, which is more than the distance from the
			// shoulders to a ball held at face height on the athlete's own axis, so the
			// solver had to move a trunk that was already where it wanted to be -- and
			// the branch it took to do that laid the trunk back. The ceiling is what
			// protects the arms; the floor only has to keep the ball out of the chest.
			if (!pass) want = Math.max(Math.min(Math.hypot(bu - Math.sin(hinge) * L, bv - Math.cos(hinge) * L), .66),
				.18 + inFace * .10);
			const k = (L * L + span * span - want * want) / (2 * L);
			hinge = M.clamp(Math.atan2(bu, bv) - Math.acos(M.clamp(span > 1e-6 ? k / span : 1, -1, 1)), -.52, 1.30);
			along = M.clamp(along + M.clamp(Math.hypot(bu - Math.sin(hinge) * L, bv - Math.cos(hinge) * L) - want, -.30, .30) * .85, -.34, .62);
		}
		pelvis.addScaledVector(toward, along);
		// A ball parked against the face is turned off the cheek by the shoulders, which
		// costs one rotation, rather than by folding the whole trunk away from it.
		// The gait owns the trunk of a moving athlete. These used to be assigned
		// outright, so a carrier ran with a rigid torso -- no pelvic rotation and no
		// shoulder counter-rotation -- under legs that were still running. A ball now
		// claims only as much of the trunk as it needs, and less of it at speed.
		const claim = 1 - moving * .62;
		pPitch = mix(pPitch, hinge * .34, claim); pYaw += (ballYaw * .45 + inFace * .30) * claim; pRoll = mix(pRoll, 0, claim);
		cPitch = mix(cPitch, hinge, claim); cYaw += (ballYaw + inFace * .52) * claim; cRoll = mix(cRoll, 0, claim);
		headLevel = mix(headLevel, mix(.58, .80, crouch), claim); headTip = mix(headTip, 0, claim); headTurn = 0;
		gazes = [[reach.clone(), .38 * claim]];
	}
	if (release) {
		// A release is not a reach and cannot be posed as one. The engine parks the
		// release point on the athlete's own vertical axis, so asking the reach solver to
		// stand the shoulders a comfortable arm's length off it has exactly one answer:
		// lay the trunk thirty degrees back and leave it there for the whole throw. That
		// reads as a flinch, and it is the wrong shape anyway -- a throw's silhouette is
		// the rotation that follows the ball, not the place the ball left from.
		//
		// The engine emits a release at the instant it decides the action, so there is no
		// scheduled throw to anticipate and the presentation must not invent one. What it
		// can do is make the arc after the release read as a throw: the hips already open
		// with the shoulders still closed on the ball, the chest whipping through the aim
		// and flexing over the front foot, then the unwind. The carry the throw came out
		// of is solved above and blended out over `launch`, so nothing snaps at the
		// release frame and nothing snaps when the action ends either.
		const shooting = input.action === "shot";
		// A throw is thrown with the hand that was carrying, so the whole rotation
		// mirrors for a left-handed athlete instead of opening the wrong shoulder.
		const hand = carry?.side ?? 1;
		const drivePelvis = freePelvis.clone();
		// Enough knee to load the throw, not enough to read as sitting down.
		drivePelvis.y -= .020 * open + .034 * through;
		drivePelvis.addScaledVector(aimGround, .06 * through - .05 * open);
		pelvis.lerp(drivePelvis, launch);
		pPitch = mix(pPitch, .05 * open + .22 * through, launch);
		pYaw = mix(pYaw, aimYaw + (.26 * open + .20 * through) * hand, launch);
		pRoll = mix(pRoll, (-.04 * open + .06 * through) * hand, launch);
		// A shot finishes taller than a pass: the trunk extends up through the ball
		// rather than folding over it.
		cPitch = mix(cPitch, -.12 * open + (shooting ? .24 : .46) * through, launch);
		cYaw = mix(cYaw, aimYaw + (-.20 * open + .62 * through) * hand, launch);
		cRoll = mix(cRoll, (.20 * open - .12 * through) * hand, launch);
		headLevel = mix(headLevel, .74, launch); headTip = mix(headTip, .05 * through, launch); headTurn = 0;
		// The eyes leave the ball for the line of the throw as the ball leaves the hand.
		// They start on the ball where it was carried, not on the engine's release point:
		// those are the same place only for an athlete standing still, and a head that
		// snaps between them at the release frame is a pose switch like any other.
		// Watching the ball away is part of the throw, so it ends with the throw: a head
		// still turned down the line when the engine hands the athlete back reads as a
		// different pose from the idle it is supposed to have returned to.
		const watching = .38 * (1 - moving * .62);
		gazes = [[(reach ?? releaseOrigin).clone(), watching * (1 - launch) * (1 - recovery)],
			[releaseOrigin.clone().addScaledVector(aimVec, 3), .38 * launch * (1 - recovery)]];
		// Recovery returns to the free pose without a pose switch at the boundary.
		pelvis.lerp(freePelvis, recovery);
		pPitch = mix(pPitch, frees[0], recovery); pYaw = mix(pYaw, frees[1], recovery); pRoll = mix(pRoll, frees[2], recovery);
		cPitch = mix(cPitch, frees[3], recovery); cYaw = mix(cYaw, frees[4], recovery); cRoll = mix(cRoll, frees[5], recovery);
		headLevel = mix(headLevel, mix(.45, .70, run), recovery); headTip = mix(headTip, -mix(.02, .09, run) * moving, recovery);
	}
	if (input.action === "block") {
		// The engine gives a block .25 s. Every term has to be gone by then, or the
		// athlete is handed back mid-pose and snaps into the ready stance: the head
		// level in particular used to be set outright and never faded.
		const load = 1 - M.smoothstep(input.actionTime ?? 0, .08, .25);
		pelvis.y -= .050 * load; cPitch += .06 * load;
		headLevel = mix(headLevel, .70, load); headTip = mix(headTip, .16, load); headTurn = 0;
		// A block is a play on a particular ball. Turning the trunk into it and watching
		// it costs two rotations and is the difference between contesting a pass and
		// standing up with both arms in the air regardless of where the ball went.
		gazes = [];
		if (input.contact) {
			const bearing = new V(input.contact.x, 0, input.contact.z);
			if (bearing.lengthSq() > 1e-4) {
				// Bounded: a ball already past the athlete is watched, not chased round.
				const yaw = M.clamp(Math.atan2(-bearing.x, -bearing.z), -.9, .9);
				pYaw += yaw * .30 * load; cYaw += yaw * .55 * load;
			}
			gazes = [[input.contact.clone(), .55 * load]];
		}
	}

	const pelvisQuat = orient(pPitch, pYaw, pRoll);
	const chestQuat = orient(cPitch, cYaw, cRoll);
	const chest = pelvis.clone().addScaledVector(axisOf(chestQuat, UP), RIG.torso);
	// A stabilised head: it keeps the chest's turn but gives back most of its lean.
	const headQuat = chestQuat.clone().slerp(orient(0, cYaw + headTurn, 0), headLevel);
	headQuat.multiply(new Q().setFromAxisAngle(new V(1, 0, 0), headTip));
	const head = chest.clone().addScaledVector(axisOf(headQuat, UP), RIG.headOffset);
	for (const [gaze, weight] of gazes) {
		// Watch the ball, but within a neck's range: a deep fold puts the head past the
		// ball, and an unclamped look-at would spin it round to stare backwards.
		if (weight < 1e-6) continue;
		const to = gaze.clone().sub(head).applyQuaternion(chestQuat.clone().invert());
		const turn = M.clamp(Math.atan2(-to.x, -to.z), -.80, .80);
		const tip = M.clamp(Math.atan2(to.y, Math.hypot(to.x, to.z)), -.50, .45);
		headQuat.slerp(chestQuat.clone().multiply(orient(-tip, turn, 0)), weight);
		head.copy(chest).addScaledVector(axisOf(headQuat, UP), RIG.headOffset);
	}
	if (reach && shielding > 1e-6) {
		// The engine holds a ball at 1.70 m, which is exactly where a standing head is.
		// Turning the head out of the way costs one neck rotation; folding the whole
		// trunk far enough to clear it costs the pose. A released ball is no longer there
		// to be avoided, so the deference fades out -- and it is the finished rotation
		// that is faded, not the crowding that drives it. Scaling the input to an
		// iterative constraint that stops as soon as it is satisfied does not produce a
		// smooth output, and the head jerks as the term dies.
		const clear = headQuat.clone(), moved = head.clone();
		for (let pass = 0; pass < 4; pass++) {
			const crowding = HEAD_CLEARANCE - moved.distanceTo(reach);
			if (crowding <= 0) break;
			const from = moved.clone().sub(chest).normalize();
			const away = moved.clone().sub(reach); away.y = Math.max(away.y, .05); away.normalize();
			clear.premultiply(new Q().setFromUnitVectors(from, from.clone().lerp(away, M.clamp(crowding * 4, 0, .55)).normalize()));
			moved.copy(chest).addScaledVector(axisOf(clear, UP), RIG.headOffset);
		}
		headQuat.slerp(clear, shielding);
		head.copy(chest).addScaledVector(axisOf(headQuat, UP), RIG.headOffset);
	}

	const hips: V[] = [], knees: V[] = [], ankles: V[] = [];
	const shoulders: V[] = [], elbows: V[] = [], hands: V[] = [], handTargets: V[] = [];
	for (let i = 0; i < 2; i++) {
		const sign = i ? 1 : -1;
		const hip = pelvis.clone().addScaledVector(axisOf(pelvisQuat, new V(sign * RIG.hipHalf, -.015, 0)), 1);
		const ankle = feet[i]!.clone().add(new V(0, RIG.ankle * Math.cos(footPitch[i]!) + .12 * Math.abs(Math.sin(footPitch[i]!)), .035));
		// Correct unreachable targets at the foot, never by collapsing the torso or
		// stretching a bone. This is a bounded reach correction for abrupt engine turns.
		const delta = ankle.clone().sub(hip);
		if (delta.length() > RIG.thigh + RIG.shin - .002) {
			const corrected = hip.clone().addScaledVector(delta.normalize(), RIG.thigh + RIG.shin - .002);
			feet[i]!.add(corrected.clone().sub(ankle));
			contacts[i] = contacts[i]! && feet[i]!.y < .0001;
			ankle.copy(corrected);
		}
		// The knee tracks the toe, so a turned-out stance splays the knee with it.
		const pole = FORWARD.clone().applyAxisAngle(UP, footYaw[i]!).add(new V(sign * .05, 0, 0));
		const [knee, solvedAnkle] = twoBone(hip, ankle, RIG.thigh, RIG.shin, pole);
		ankle.copy(solvedAnkle);
		hips.push(hip); knees.push(knee); ankles.push(ankle);

		const shoulder = chest.clone().addScaledVector(axisOf(chestQuat, new V(sign * RIG.shoulderHalf, -RIG.shoulderDrop, 0)), 1);
		// Arm swing opposes the same-side leg; the amplitudes are asymmetric because
		// a runner drives further behind the hip than in front of the chest.
		// Shoulder and elbow are separate curves. A single "reach further forward"
		// amplitude sends the hand above the shoulder; a runner instead keeps a short
		// forward swing with a folded elbow and a long, opened backswing past the hip.
		// Normalised against contact excursion, not the swing's Hermite overshoot: the
		// arm reaches full drive near the stride extremes and holds, as a runner's does.
		const stridewise = M.clamp(feet[i]!.dot(direction) / Math.max(.10, stride * duty / 2), -1, 1);
		const drive = -stridewise * moving;
		// Forward flexion and forward elbow flexion are both raised against the earlier
		// curves. With an eighteen-degree shoulder and a seventy-degree elbow the hand
		// swung half a metre out in front at navel height, which is a speed-walker. A
		// runner's forward hand rises to the chest and stays close; the reach behind the
		// hip -- which was already right -- is what carries the drive.
		const flex = drive > 0 ? drive * mix(.30, mix(.55, .62, sprint), run) : drive * mix(.50, mix(.72, 1.00, sprint), run);
		const bend = M.clamp(mix(.36, mix(.60, mix(1.02, 1.36, sprint), run), moving)
			+ mix(.24, mix(.63, .58, sprint), run) * Math.max(0, drive)
			- mix(.14, mix(.28, .45, sprint), run) * Math.max(0, -drive), .10, 2.4);
		// A standing athlete carries the elbows clear of the ribs and the hands ahead
		// of the hip, or the forearms hang straight through the shorts.
		const swing = armSwing(sign, chestQuat, shoulder, flex + mix(.07, 0, moving) + breath * .014,
			mix(.205, mix(.165, .150, run), moving) + breath * .010, mix(.05, .24, run), bend);
		let target = swing.hand, pole2 = swing.elbow.clone().sub(shoulder);
		const grip = (ball: V, lift: number) => ball.clone().addScaledVector(axisOf(chestQuat, new V(sign * .082, lift, 0)), 1);
		if (input.action === "block") {
			// Eased across the whole .25 s the engine gives, not yanked down in the middle
			// of it: the old window put the fastest part of a 1.2 m fall at .16 s, which is
			// an arm being dropped rather than an athlete recovering from a contest.
			const up = 1 - M.smoothstep(input.actionTime ?? 0, 0, .25);
			const raised = armSwing(sign, chestQuat, shoulder, 2.42, .40, -.30, .62);
			let lift = raised.hand, liftPole = raised.elbow.clone().sub(shoulder);
			if (input.contact) {
				// The near arm takes the ball and the far arm follows it in. `twoBone`
				// clamps the span, so an arm points at a ball it cannot reach rather than
				// stretching toward one -- and a ball already past the athlete pulls the
				// hands after it instead of leaving them planted overhead.
				const near = input.contact.x * sign > 0 ? 1 : .55;
				lift = lift.lerp(input.contact, near);
				liftPole = liftPole.lerp(axisOf(chestQuat, new V(sign * .78, -.52, .18)), near);
			}
			target = target.clone().lerp(lift, up); pole2 = pole2.clone().lerp(liftPole, up);
		}
		if (release) {
			// The throwing hand starts on the engine's release point so the ball never
			// jumps, then rides the aim through the follow-through. Both arms are built on
			// the aim frame rather than on chest-local offsets: the throwing chest turns far
			// enough that an offset meant to put the free hand in front of the athlete ends
			// up behind them, which is where the free arm used to spend the whole throw.
			const shooting = input.action === "shot", throwing = sign === (carry?.side ?? 1);
			// Both hands start where the carry left them and leave from there. At pace
			// that is not the same place for both: the free arm was already running, so
			// starting it on the ball would jump it back onto a ball it had let go of.
			const holding = throwing ? 1 : 1 - (carry?.tuck ?? 0);
			const from = target.clone().lerp(grip(reach ?? releaseOrigin, -.015), holding);
			from.lerp(throwing ? releaseOrigin.clone().addScaledVector(aimGround, .04).add(new V(0, -.02, 0))
				: shoulder.clone().addScaledVector(aimGround, .28).addScaledVector(aimSide, sign * .10).add(new V(0, .10, 0)), launch);
			// A pass finishes across the body and down; a shot holds the wrist up and over.
			const follow = throwing ? releaseOrigin.clone().addScaledVector(aimVec, shooting ? .34 : .40)
				.addScaledVector(aimSide, -sign * .12).add(new V(0, shooting ? -.08 : -.34, 0))
				: shoulder.clone().addScaledVector(aimGround, -.06).addScaledVector(aimSide, sign * .22).add(new V(0, -.36, 0));
			from.lerp(follow, M.smoothstep(age, 0, .20));
			target = from.lerp(target, recovery);
			// The throwing elbow starts high and outboard of the aim and drops through it.
			pole2 = aimSide.clone().multiplyScalar(sign * (throwing ? .78 : .70))
				.addScaledVector(aimGround, throwing ? -.35 : .25)
				.add(new V(0, throwing ? mix(.45, -.30, M.smoothstep(age, .02, .16)) : -.45, 0))
				.lerp(pole2, Math.max(recovery, 1 - holding));
		} else if (reach && carry) {
			// One hand keeps the ball at every speed; the other lets go of it as the
			// athlete breaks into a run. Welding both hands to the possession point was
			// what left a carrier sprinting with no arm swing whatsoever -- .001 m of
			// hand travel over a full cycle at 7 m/s, against .908 m when running free.
			const holding = sign === carry.side ? 1 : 1 - carry.tuck;
			// The carrying elbow tucks in to the ribs as the cradle becomes a tuck.
			const cradle = axisOf(chestQuat, new V(sign * mix(.62, .34, carry.tuck), mix(-.72, -.92, carry.tuck), mix(.42, .26, carry.tuck)));
			target = target.clone().lerp(grip(reach, -.015), holding);
			pole2 = pole2.clone().lerp(cradle, holding);
		}
		const [elbow, hand] = twoBone(shoulder, target, RIG.upperArm, RIG.forearm, pole2);
		shoulders.push(shoulder); elbows.push(elbow); hands.push(hand); handTargets.push(target);
	}
	return { pelvis, chest, head, hips, knees, ankles, feet, shoulders, elbows, hands, handTargets, contacts, footPitch, footYaw, phase, pelvisQuat, chestQuat, headQuat,
		carry: reach ?? null, ballShift: reach && held ? reach.clone().sub(held) : null };
}
