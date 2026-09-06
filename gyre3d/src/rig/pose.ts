import { RIG } from "./dimensions";
import { Euler, MathUtils as M, Quaternion as Q, Vector3 as V } from "three";
import { gaitProfile, phaseOffset, sampleFoot } from "./gait";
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
	/** Ball center in the athlete's local space. The rig never moves it. */
	ball?: V;
	cycle?: number;
	/** Seconds since authoritative release/contact. */
	actionTime?: number;
	releaseOrigin?: V;
	releaseDirection?: V;
	moveDirection?: V;
	/** Recorded foot targets, in athlete space. */
	footTargets?: { point: V; pitch: number; yaw: number; contact: boolean }[];
}
export interface Pose {
	pelvis: V; chest: V; head: V; hips: V[]; knees: V[]; ankles: V[]; feet: V[];
	shoulders: V[]; elbows: V[]; hands: V[]; handTargets: V[];
	contacts: boolean[]; footPitch: number[]; footYaw: number[]; phase: number;
	/** Segment orientations. The mesh needs the trunk twist that points alone cannot carry. */
	pelvisQuat: Q; chestQuat: Q; headQuat: Q;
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
	const recovery = M.smoothstep(age, .14, .35);
	const releaseOrigin = input.releaseOrigin ?? new V(0, 1.7, 0);
	const reach = input.ball ?? (release ? releaseOrigin : undefined);

	// Feet. A standing athlete stands in a ready base, not with the soles touching.
	// A crouch or a throw is taken from a staggered base, not from two parallel feet.
	const grounded = 1 - moving;
	const stagger = reach ? smooth(M.clamp((1.28 - reach.y) / 1.18, 0, 1)) * .17 + (release ? (1 - M.smoothstep(age, .10, .35)) * .20 : 0) : 0;
	const staggerDir = reach && Math.hypot(reach.x, reach.z) > .04
		? new V(reach.x, 0, reach.z).normalize() : FORWARD.clone();
	const stanceHalf = mix(RIG.standHalf + (reach ? .03 : 0), .09, moving), toeOut = mix(.17, .02, moving);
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
	let headLevel = mix(.45, .70, run), headTip = -mix(.02, .09, run) * moving, headTurn = 0, gaze: V | undefined;

	const freePelvis = pelvis.clone(), frees = [pPitch, pYaw, pRoll, cPitch, cYaw, cRoll] as const;

	if (reach) {
		// One solve covers every ball. A floor gather, a chest carry and a ball level
		// with the face differ only in where the shoulders have to end up, so the trunk
		// hinge is found by intersecting the shoulder arc with the sphere of a
		// comfortable arm's length. The trunk stops moving the moment the arms can do
		// the work, and never folds past a ball that was close to begin with.
		const radius = Math.hypot(reach.x, reach.z);
		const bearing = radius > 1e-4 ? new V(reach.x / radius, 0, reach.z / radius) : FORWARD.clone();
		const toward = FORWARD.clone().lerp(bearing, M.smoothstep(radius, .04, .40));
		toward.lengthSq() > 1e-6 ? toward.normalize() : toward.copy(FORWARD);
		const ballYaw = Math.atan2(-toward.x, -toward.z);
		const crouch = smooth(M.clamp((1.28 - reach.y) / 1.18, 0, 1));
		const high = smooth(M.clamp((reach.y - 1.35) / .50, 0, 1));
		const far = M.smoothstep(radius, .15, 1.00);
		// Carrying at pace cannot lay the trunk back as far as a standing hold does.
		const inFace = (1 - M.smoothstep(radius, .10, .62)) * M.smoothstep(reach.y, 1.28, 1.60) * (release ? recovery : 1) * (1 - moving * .42);
		// A throw turns the throwing shoulder into the aim and rides over the front leg.
		const throwing = release ? 1 - recovery : 0;
		pelvis.y = mix(pelvis.y, mix(.545, .475, far), crouch) - throwing * .05;
		const L = RIG.torso - RIG.shoulderDrop;
		let hinge = crouch * mix(.50, 1.00, far) - high * .20 + throwing * .22;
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
			if (!pass) want = Math.max(M.clamp(Math.hypot(bu - Math.sin(hinge) * L, bv - Math.cos(hinge) * L), .30, .66),
				.30 + throwing * .25 + inFace * .29);
			const k = (L * L + span * span - want * want) / (2 * L);
			hinge = M.clamp(Math.atan2(bu, bv) - Math.acos(M.clamp(span > 1e-6 ? k / span : 1, -1, 1)), -.52, 1.05);
			along = M.clamp(along + M.clamp(Math.hypot(bu - Math.sin(hinge) * L, bv - Math.cos(hinge) * L) - want, -.30, .30) * .85, -.34, .62);
		}
		pelvis.addScaledVector(toward, along);
		pPitch = hinge * .34; pYaw = ballYaw * .45 + throwing * .26; pRoll = 0;
		cPitch = hinge; cYaw = ballYaw + throwing * .64; cRoll = throwing * .34;
		headLevel = mix(.58, .80, crouch); headTip = 0; headTurn = -throwing * .40; gaze = reach.clone();
	}
	if (release) {
		// Recovery returns to the free pose without a pose switch at the boundary.
		pelvis.lerp(freePelvis, recovery);
		pPitch = mix(pPitch, frees[0], recovery); pYaw = mix(pYaw, frees[1], recovery); pRoll = mix(pRoll, frees[2], recovery);
		cPitch = mix(cPitch, frees[3], recovery); cYaw = mix(cYaw, frees[4], recovery); cRoll = mix(cRoll, frees[5], recovery);
	}
	if (input.action === "block") {
		const load = 1 - M.smoothstep(input.actionTime ?? 0, .10, .30);
		pelvis.y -= .050 * load; cPitch += .06 * load; headLevel = .7; headTip = .16 * load; headTurn = 0; gaze = undefined;
	}

	const pelvisQuat = orient(pPitch, pYaw, pRoll);
	const chestQuat = orient(cPitch, cYaw, cRoll);
	const chest = pelvis.clone().addScaledVector(axisOf(chestQuat, UP), RIG.torso);
	// A stabilised head: it keeps the chest's turn but gives back most of its lean.
	const headQuat = chestQuat.clone().slerp(orient(0, cYaw + headTurn, 0), headLevel);
	headQuat.multiply(new Q().setFromAxisAngle(new V(1, 0, 0), headTip));
	const head = chest.clone().addScaledVector(axisOf(headQuat, UP), RIG.headOffset);
	if (gaze) {
		// Watch the ball, but within a neck's range: a deep fold puts the head past the
		// ball, and an unclamped look-at would spin it round to stare backwards.
		const to = gaze.clone().sub(head).applyQuaternion(chestQuat.clone().invert());
		const turn = M.clamp(Math.atan2(-to.x, -to.z), -.80, .80);
		const tip = M.clamp(Math.atan2(to.y, Math.hypot(to.x, to.z)), -.50, .45);
		headQuat.slerp(chestQuat.clone().multiply(orient(-tip, turn, 0)), .38);
		head.copy(chest).addScaledVector(axisOf(headQuat, UP), RIG.headOffset);
	}
	if (reach) {
		// The engine holds a ball at 1.70 m, which is exactly where a standing head is.
		// Turning the head out of the way costs one neck rotation; folding the whole
		// trunk far enough to clear it costs the pose.
		for (let pass = 0; pass < 4; pass++) {
			const gap = head.distanceTo(reach), crowding = Math.max(0, HEAD_CLEARANCE - gap);
			if (!crowding) break;
			const from = head.clone().sub(chest).normalize();
			const away = head.clone().sub(reach); away.y = Math.max(away.y, .05); away.normalize();
			headQuat.premultiply(new Q().setFromUnitVectors(from, from.clone().lerp(away, M.clamp(crowding * 4, 0, .55)).normalize()));
			head.copy(chest).addScaledVector(axisOf(headQuat, UP), RIG.headOffset);
		}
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
		const flex = drive > 0 ? drive * mix(.27, mix(.32, .26, sprint), run) : drive * mix(.50, mix(.72, 1.00, sprint), run);
		const bend = M.clamp(mix(.36, mix(.60, mix(1.02, 1.36, sprint), run), moving)
			+ mix(.18, mix(.32, .42, sprint), run) * Math.max(0, drive)
			- mix(.14, mix(.28, .45, sprint), run) * Math.max(0, -drive), .10, 2.4);
		const swing = armSwing(sign, chestQuat, shoulder, flex + mix(-.05, 0, moving) + breath * .014, mix(.165, .115, run) + breath * .010, mix(.05, .24, run), bend);
		let target = swing.hand, pole2 = swing.elbow.clone().sub(shoulder);
		const grip = (ball: V, lift: number) => ball.clone().addScaledVector(axisOf(chestQuat, new V(sign * .082, lift, 0)), 1);
		if (input.action === "block") {
			const up = 1 - M.smoothstep(input.actionTime ?? 0, .07, .25);
			const raised = armSwing(sign, chestQuat, shoulder, 2.42, .40, -.30, .62);
			target = target.clone().lerp(raised.hand, up); pole2 = pole2.clone().lerp(raised.elbow.clone().sub(shoulder), up);
		}
		if (release) {
			// The throwing hand starts on the engine's release point so the ball never
			// jumps; the free arm blocks high and is pulled down into the follow-through.
			const aim = input.releaseDirection?.clone().normalize() ?? new V(0, input.action === "shot" ? .55 : .1, -1).normalize();
			const from = i === 1 ? releaseOrigin.clone().addScaledVector(axisOf(chestQuat, new V(.03, -.02, -.04)), 1)
				: shoulder.clone().addScaledVector(axisOf(chestQuat, new V(sign * .10, .26, -.36)), 1);
			const follow = i === 1 ? from.clone().addScaledVector(aim, .30).add(new V(0, -.14, 0))
				: shoulder.clone().addScaledVector(axisOf(chestQuat, new V(sign * .26, -.40, .16)), 1);
			from.lerp(follow, M.smoothstep(age, 0, .15));
			target = from.lerp(target, recovery);
			pole2 = axisOf(chestQuat, new V(sign * .55, -.62, .58)).lerp(pole2, recovery);
		} else if (input.ball) {
			target = grip(input.ball, -.015);
			pole2 = axisOf(chestQuat, new V(sign * .62, -.72, .42));
		}
		const [elbow, hand] = twoBone(shoulder, target, RIG.upperArm, RIG.forearm, pole2);
		shoulders.push(shoulder); elbows.push(elbow); hands.push(hand); handTargets.push(target);
	}
	return { pelvis, chest, head, hips, knees, ankles, feet, shoulders, elbows, hands, handTargets, contacts, footPitch, footYaw, phase, pelvisQuat, chestQuat, headQuat };
}
