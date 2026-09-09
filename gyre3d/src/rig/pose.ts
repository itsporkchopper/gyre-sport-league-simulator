import { RIG, soleLift } from "./dimensions";
import { Euler, MathUtils as M, Quaternion as Q, Vector3 as V } from "three";
import { gaitProfile, leapFoot, phaseOffset, postureOf, sampleFoot, separationOf, stanceHalfOf, TAKEOFF_LIFT, traitOf, type Posture } from "./gait";
import { carryFrame, carrySide } from "./carry";
export { phaseOffset } from "./gait";
import type { PlayerAction } from "../../../src/engine/live";
import { stanceOf, type Stance, type StanceLayer } from "./stance";
import { isRelease, type ActionLayers } from "./actions";
import { CATCH_BOBBLE_POP } from "../../../src/engine/positional/constants";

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
	/** Independent timed overlays; an empty set disables legacy action-name timing. */
	actions?: ActionLayers;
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
	/** How far the release the engine published travels in plan, m: the first leg of its
	 * trajectory. One word, `shot`, covers a four-metre jab and a thirteen-metre lob (TDD
	 * 8.4), and this is what tells them apart. Absent is the shot as it always was. */
	releaseRange?: number;
	/** How set the carrier was when he let go, 0 to 1, from the flight's own record of
	 * the play it left. A throw starts from the pose the carry was in -- a cocked ball
	 * leaves from the shoulder, not from a chest cradle the athlete was never in -- and
	 * the set's base and trunk are handed to the throw over its launch rather than
	 * dropped on the release frame. Absent is a throw from the cradle, as it always was. */
	releaseSet?: number;
	moveDirection?: V;
	/** How far the hips are off their standing height, m, and how fast, from
	 * `rig/motion.ts`. Positive is a leap, negative the crouch that loads one and the
	 * absorption that lands it. Absent is an athlete on the floor: every term keyed on
	 * it is an exact no-op at zero, so a grounded pose is the pose it always was. */
	lift?: number;
	liftRate?: number;
	/** Ground acceleration in athlete space, m/s^2. A body on the ground changes speed or
	 * direction only by putting the ground reaction line outside its own centre of mass,
	 * which is a lean; without it a runner rounds a bend bolt upright and stops dead
	 * without ever sitting into the brake. `rig/motion.ts` measures it. */
	accel?: V;
	/** A point of interest in athlete space -- in a match, the ball. The head takes it
	 * only when nothing nearer has claimed the gaze, so a carrier, a thrower and a
	 * blocker keep their own looks and everyone else on the floor watches the play
	 * instead of staring down their own heading. */
	lookAt?: V;
	/** The ball being contested, in athlete space. Absent means there is no ball to
	 * reach for and the athlete plays a generic guard. */
	contact?: V;
	/** How far into a reach for a ball still in the air the athlete is, 0 before they
	 * have begun and 1 with the hand at it -- see `rig/contest.ts`. Absent is an athlete
	 * with nothing coming at them, and every term keyed on it is an exact no-op there.
	 * The engine's own ruled touch is a separate and later curve; the two take whichever
	 * is asking for more. */
	contest?: number;
	/** The catch: before the contact, the posture the reach is reading off the flight
	 * (`rig/contest.ts`); after it, the engine's own record on the gather. `blind` is how
	 * far behind the eyes the ball arrives, `side` which side, `extension` how far out on
	 * the reach, `hands` how many go to it, `relSpeed` how hard it comes in, `grade`
	 * whether it was juggled, and `snatch` an interceptor's take rather than a receiver's.
	 * Absent is a catch as it always was, and every term keyed on it is an exact no-op. */
	catch?: { blind: number; side: number; extension: number; hands: 1 | 2; relSpeed: number; grade?: "clean" | "bobble"; snatch?: boolean };
	/** Seconds since these hands spilled the ball -- a fumble the engine ruled on this
	 * athlete -- while the grab after it is still what the body is doing. Absent is an
	 * athlete who did not just drop anything. */
	spill?: number;
	/** How tired the athlete is, 0 fresh and 1 spent, from the engine. It already reaches
	 * the picture indirectly -- the fatigue speed cap slows a tired athlete and the rig
	 * draws the slower gait -- but a tired body does not simply move slower: it carries
	 * itself lower, leans further, drives the arms less and breathes harder, and nothing
	 * in a velocity says any of that. Absent is a fresh athlete and every term keyed on
	 * it is an exact no-op there. A real match runs a median around .1 and tops out near
	 * .35 in the last minutes of a Turn, which is the band these curves are written to. */
	fatigue?: number;
	/** Which way the travel goes against the facing, as `rig/motion.ts` settled it.
	 * Absent, it is read off `moveDirection` -- which is a direction, and a velocity
	 * passing through zero has none: a slide that reverses does exactly that, and read
	 * frame by frame the athlete squares up and pumps their arms for two frames in the
	 * middle of the one movement a slide exists to make. */
	posture?: Posture;
	/** What is pressing on the body, from `soft/crowd.ts`. `left` and `right` are how
	 * crowded each side is, 0 to 1: a neighbour, a wall or a hand in the arc of that arm's
	 * swing, which draws the arm in toward the trunk rather than through whatever is
	 * there. `yield` is a lean the trunk gives, in athlete space and metres of chest --
	 * away from a body leaning on it, or off the line of a ball the engine sends through
	 * it -- and it is taken standing as well as moving, because a body leaned on does
	 * not have to be going anywhere to give. Absent is nothing pressing, and every term
	 * keyed on it is an exact no-op at zero. */
	crowd?: { left: number; right: number; yield: V };
	/** What a defensive action is played against, in athlete space, and how much of the
	 * body is on it: the man a `mark` or a `close` is on, the carrier a `press` is at,
	 * the shooter a `guard` is set for, the point a `strip` took the ball from. `weight`
	 * is 1 with the duty in hand and 0 with none of it, and the engine fades it over the
	 * metres of approach -- except for a strip, where it is what is left of the window,
	 * so a stateless pose can time the snatch off it. Absent is an athlete with nothing
	 * to defend, and every term keyed on it is an exact no-op there; so is a weight on
	 * an action that is not one of those five.
	 *
	 * The attack uses it the same way: the presser a `shield` turns its back on, the Keep
	 * a `set` carrier is reading, the carrier a `show` or a `cut` is asking. */
	engage?: { at: V; weight: number };
	/** Blended tactical intent, recorded in film time. Absent keeps direct pose previews. */
	stances?: StanceLayer<V>[];
	/** Tactical posture at release, frozen in playback history rather than render time. */
	releaseStances?: StanceLayer<V>[];
	/** Recorded foot targets, in athlete space. */
	footTargets?: { point: V; pitch: number; yaw: number; roll?: number; contact: boolean;
		/** Where the planner has this foot in its own cycle, [0,1) from its footfall. The
		 * gait curves below are all written against a phase, and `cycle` is not this one:
		 * it is a counter seeded off the athlete's id, while the planner starts on a lead
		 * foot it chose for itself and re-times every step around turns, stops and
		 * overextension. Absent is the canonical cycle, exactly as it always was. */
		phase?: number }[];
}
export interface Pose {
	pelvis: V; chest: V; head: V; hips: V[]; knees: V[]; ankles: V[]; feet: V[];
	shoulders: V[]; elbows: V[]; hands: V[]; handTargets: V[];
	/** How closed each hand is, 0 flat and 1 a fist. A hand that never changes is a
	 * mitten: a carrier grips a ball, a blocker plays one with the fingers open, and a
	 * runner carries a loose fist somewhere between the two. */
	handCurl: number[];
	/** How far each hand is turned about its own forearm, radians. A hand built on the
	 * elbow's frame alone comes out palm-forward, which on a running arm is a paddle
	 * held out flat; a runner's palms face each other. */
	handRoll: number[];
	contacts: boolean[]; footPitch: number[]; footYaw: number[]; footRoll: number[]; phase: number;
	/** Segment orientations. The mesh needs the trunk twist that points alone cannot carry. */
	pelvisQuat: Q; chestQuat: Q; headQuat: Q;
	/** Where the athlete's hands have the ball, in athlete space, or null when they
	 * have none. Through a release this is where the ball still was at the release
	 * frame, which is what keeps the throw continuous with the carry it left.
	 * See `carry.ts` for why this is not the engine's own point. */
	carry: V | null;
	/** Where the loose edge of the kit is carried, in the athlete's own frame. A hem
	 * trails what the athlete is doing; a waistband does not. Zero standing still, so a
	 * stopped athlete's kit hangs exactly where it always did. */
	drape: V;
	/** What to add to the engine's ball position to draw the ball in those hands. It
	 * is the offset rather than the point because a ball in flight has left them: it
	 * follows its own trajectory, shifted, until the shift has faded to nothing. */
	ballShift: V | null;
}
const mix = M.lerp;
const smooth = (x: number) => x * x * (3 - 2 * x);
const UP = new V(0, 1, 0), FORWARD = new V(0, 0, -1), RIGHT = new V(1, 0, 0), ZERO_V = new V();
/** Skull radius plus the ball's, with a little air. Anything closer is a collision. */
const HEAD_CLEARANCE = .275;
/** Skull radius plus half a hand. A blocker's far arm follows a ball across the athlete
 * and a reach aims at a point the trunk has already turned away from, so both of them
 * can put a hand where the head is -- and a body that clips its own skull is the one
 * artefact no amount of gait quality survives. */
const HAND_CLEARANCE = .168;
/** How much of the head's own orientation the neck takes. A head is on the end of a
 * cervical spine, and that spine leans with the chest: the eyes are levelled at the
 * joint under the skull, not by carrying the whole head somewhere else. Placed on its
 * own stabilised axis instead -- which is what this rig did -- a runner leaning forty
 * degrees into a drive gets a head planted vertically above the ribs and seventeen
 * centimetres of neck stretched forward to reach it. */
const NECK_FOLLOW = .35;
/** How far a neck turns the head off the chest, in any direction. */
const NECK_RANGE = .30;
/** How far the head follows a bearing before the shoulders have to help. A neck turns
 * seventy or eighty degrees; past that a body turns, and the chest goes first. */
const NECK_TURN = .80;
/** Lean angles are atan(a/g); this is the g. */
const GRAVITY = 9.81;
/** Pitch leans the segment forward, yaw carries the right side forward, roll lifts
 * the right side. Applied in that order so a yawed trunk still leans along its own
 * forward axis rather than along the athlete's heading. */
const wrap = (x: number) => ((x % 1) + 1) % 1;
const orient = (pitch: number, yaw: number, roll: number) => new Q().setFromEuler(new Euler(-pitch, yaw, roll, "YXZ"));
const axisOf = (q: Q, local: V) => local.clone().applyQuaternion(q);

/** How far the hip may be from the ankle. The two thousandths keep the solve off the
 * singular fully-extended pose, where the knee's bend plane is undefined. */
const LEG_REACH = RIG.thigh + RIG.shin - .002;
/** How near a hand comes to its own shoulder with the elbow fully shut, which is the
 * law of cosines on the two segments at a hundred and forty-five degrees of flexion. */
const ELBOW_SHUT = Math.sqrt(RIG.upperArm ** 2 + RIG.forearm ** 2
	- 2 * RIG.upperArm * RIG.forearm * Math.cos(Math.PI - 145 * Math.PI / 180));
/** How far a shoulder is asked to stand off a ball it is reaching for: an arm's length
 * with the elbow still carrying a bend, which is what a reach looks like. Derived from
 * the arm rather than written down, because a ceiling longer than the arm leaves the
 * trunk stopping before the hand can get there. */
const REACHABLE = (RIG.upperArm + RIG.forearm) * .88;
/** How far a hand may get from its own shoulder, and over how much of that the limit
 * eases on. An elbow at full extension sits ON the shoulder-to-hand line, so the
 * direction it leaves that line in is decided by rounding rather than by the pole; a
 * couple of degrees of flexion held in reserve is both what a reaching arm has and what
 * gives the bend plane something to be. */
const ARM_REACH = (RIG.upperArm + RIG.forearm) * .985, ARM_BAND = .05;
/** What a leg in the air is allowed to spend. A swing leg is never locked -- a runner
 * reaching for the floor still has a bend in the knee at the moment of contact -- so a
 * foot that has to be lifted to be reachable is lifted to where the knee keeps it. */
const SWING_REACH = LEG_REACH * .99;
/** The most a swing foot is lifted to meet the leg. It is no longer a backstop against
 * a wrong target but the mechanism itself -- the fold a swing leg makes where it runs
 * out of length is paid for out of this -- so it has to have room to do the job. Held at
 * .12, a turn ran out of it: the last centimetres came from the hard correction below
 * instead, which pins the leg at exactly its own length for four frames, and a knee that
 * near the hip-ankle line is decided by rounding. A stride's own arc is still half of
 * this at a sprint, so a target that needs the whole of it is a target that is wrong. */
const SWING_RISE = .26;
/** How much of the leg's length the swing fold is spread over. A limit reached rather
 * than approached is a limit the body arrives at all at once: measured, a swing leg
 * spent a fifth of every stride pinned at exactly its own length, and the correction
 * that put it there was worth seven metres a second of foot on the frame it fired.
 * Spread over this much of the leg, the same correction is a knee that starts folding
 * before it has to -- which is what a leg does -- and no frame of it is a step.
 *
 * It is also what the frame a foot leaves the floor costs. A planted leg's relief comes
 * from the hips and is bounded by `HIP_GIVE`; a swing leg's comes from the foot and is
 * not, so the wider this band is, the further apart the two answers are on the frame
 * between them. .07 asked a walk's foot for sixty-six millimetres of rise there; .045
 * asks for about half of that, and still leaves the fold four and a half centimetres of
 * leg to arrive over. */
const SWING_BAND = .045;
/** Over how much of a lift a foot stops bearing the athlete's weight. Wider than the
 * band a footfall's claim on the hips fades over, because what this scales is a whole
 * stance's worth of knee, and it only ever fires where a stance was cut short. */
const FOOT_BEAR = .10;
/** Where in a foot's own cycle the pelvis lists furthest over it, in cycles from that
 * foot's contact. It is the middle of the stance, which is what carrying the weight
 * means: a fifth of a cycle past the footfall for a run and a little more for a walk.
 * Correlated against the swing arch this used to be read off, the best lag measures .25
 * at a walk, .22 at a run and .20 at a sprint -- one number, not a curve. */
const LIST_LAG = .22;
/** How far below its standing height a running pelvis is carried at the top of its own
 * curve. A leg half a metre behind the body and up on its toe is the least reachable a
 * planted foot ever is, and the other curves put the hips at their full height there.
 *
 * This used to be a term of its own, keyed on how far behind the body the REARMOST foot
 * was and gated off in flight. Measured at a run, the rearmost foot is more than seven
 * tenths of a stance behind for all but a sixth of the cycle -- a swing overshoots its
 * own toe-off point by ten centimetres before it comes forward -- so the term was on at
 * the footfall, on at the toe-off and on at the landing, and off only under the middle
 * of a stance, where the compression is deepest anyway, and in mid-flight, where the
 * gate cut it. Which made it a constant with two holes in it, and the holes were a hop:
 * the pelvis went up by this and the flight arc together over three frames and came
 * back down over three more, twice a stride, at seven times gravity. As a constant it
 * is the same pelvis everywhere the leg was reaching for a foot, and the flight arc is
 * left to be what a body in the air can have. The excursion is unchanged -- it comes
 * from the compression and the arc -- and the top of it sits this much lower. */
const HIP_EXTEND = .028;
/** How much further the hips sit at the toe-off itself, and over how much of the cycle
 * either side of it. See `pushOf`. It halves the seam rather than closing it -- at a run
 * the last planted frame still asks the relief for three and a half millimetres and the
 * first swing frame hands them back -- and closing it wants twice this, which is a
 * pelvis that visibly sits down at every push-off. The rest of that seam is the trade
 * `docs/animation-research.md` records under the fourth correction pass. */
const TOE_SINK = .010, TOE_WINDOW = .10;
/** How far the hips will sink to reach a planted foot the stride has left behind. It
 * used to be .02, and .03 failed the "hips at a speed a body could" contract -- because
 * a foot's claim on the hips ended the frame its contact flag cleared, so the bound was
 * really the largest STEP that transition could put into them. The claim is eased on
 * and off now (see `softCap` below and the ceiling itself), so what this bounds is a
 * displacement rather than a jump, and the extra centimetre is what lets a stance leg
 * keep a bend instead of running out straight at toe-off. */
const HIP_GIVE = .03;
/** A ceiling a quantity approaches instead of hitting.
 *
 * Below `cap - band` this is the identity, exactly; above it the value eases onto the
 * cap and never reaches it. `u/sqrt(1+u^2)` is the whole reason for the shape: it
 * matches the identity in value, slope AND curvature at the join, so the frame the
 * limit engages costs no acceleration at all -- which an `exp` or a `smoothstep` blend
 * would, and a `Math.min` costs the whole of. A body does not have a hard stop in it
 * anywhere; every joint runs out of room gradually, and this is what that is. */
const softCap = (x: number, cap: number, band: number) => {
	const knee = cap - band;
	if (x <= knee) return x;
	const u = (x - knee) / band;
	return knee + band * u / Math.sqrt(1 + u * u);
};
/** The same, both ways off zero and onto a unit: the identity through the middle of the
 * range and easing onto plus or minus one at the ends. Every normalised gait signal in
 * this file used to be squared off with a `clamp` instead, and a clamp on a quantity
 * that overshoots its own normaliser is not a limit, it is a square wave: the foot
 * separation of a run reaches 1.27 of a stance and of a sprint 1.45, so the trunk sat
 * pinned at its full rotation for a fifth of every cycle and crossed between the two
 * extremes in three frames. That is the shape of a metronome, not of a body, and the
 * corner where a clamp engages costs the whole of the joint's acceleration in one
 * frame. This has no corner anywhere. */
const softUnit = (x: number, band = .35) => Math.sign(x) * softCap(Math.abs(x), 1, band);
/** Where the ankle sits, given where the shoe stands and how it is pitched. The ankle
 * is a point on the shoe, so it is placed by the shoe's own transform: the origin
 * rises over the sole's half-length as the foot pitches, and the ankle swings on its
 * own offset from that origin. Exact at pitch zero, so a standing athlete is posed
 * exactly as they were before this was written down. */
const ankleTarget = (foot: V, pitch: number, roll: number) => {
	const cos = Math.cos(pitch), sin = Math.sin(pitch);
	// Roll first, then pitch, which is the order the shoe's own transform applies them
	// in. A rolled foot carries its ankle off the shoe's centreline, and the shoe rises
	// over the half-width of its sole to keep the low edge on the floor.
	return foot.clone().add(new V(-RIG.ankleUp * Math.sin(roll),
		soleLift(pitch, roll) + RIG.ankleUp * Math.cos(roll) * cos - RIG.ankleBack * sin,
		RIG.ankleUp * Math.cos(roll) * sin + RIG.ankleBack * cos));
};

/** The closest two segments come, and the vector from the second to the first there.
 * Two limbs at different angles are nearest each other at different heights, so
 * comparing points at the same height on each reports five centimetres of daylight
 * through a pair of shins that are touching. `at` is where on the first segment it
 * happens, 0 at its start and 1 at its end. */
const nearest = (a0: V, a1: V, b0: V, b1: V) => {
	const u = a1.clone().sub(a0), v = b1.clone().sub(b0), w = a0.clone().sub(b0);
	const a = u.dot(u), b = u.dot(v), c = v.dot(v), d = u.dot(w), e = v.dot(w), det = a * c - b * b;
	let s = det > 1e-12 ? M.clamp((b * e - c * d) / det, 0, 1) : 0;
	let t = c > 1e-12 ? (b * s + e) / c : 0;
	if (t < 0) { t = 0; s = a > 1e-12 ? M.clamp(-d / a, 0, 1) : 0; }
	else if (t > 1) { t = 1; s = a > 1e-12 ? M.clamp((b - d) / a, 0, 1) : 0; }
	const away = a0.clone().addScaledVector(u, s).sub(b0.clone().addScaledVector(v, t));
	return { at: s, gap: away.length(), away };
};
/** How wide a berth one leg gives the other. A shin is eleven centimetres across, so
 * anything closer than this between their axes is one passing through the other. */
const LEG_ROOM = .155;

/** Take a direction toward another by rotating it, never by averaging it: two
 * directions pointing opposite ways average to nothing, and nothing has no bearing.
 * Used by `reachToward` below; a pole has its own version, because a pole additionally
 * has to stay out of the axis the elbow turns about. */
const turnToward = (from: V, to: V, t: number) => {
	const a = from.clone().normalize(), b = to.clone().normalize();
	const dot = M.clamp(a.dot(b), -1, 1);
	if (dot > .9995) return a.lerp(b, t).normalize();
	const axis = new V().crossVectors(a, b);
	// Exactly opposed picks out no plane at all, so any perpendicular will do; what
	// matters is that it is chosen continuously rather than by the arithmetic.
	if (axis.lengthSq() < 1e-12) axis.crossVectors(a, Math.abs(a.y) > .9 ? RIGHT : UP);
	return a.applyAxisAngle(axis.normalize(), Math.acos(dot) * t);
};

/** Take a pole from one to another around the arm, in the plane the elbow swings in.
 *
 * `twoBone` uses only the part of a pole perpendicular to the shoulder-to-hand axis, so
 * a pole that passes near-parallel to that axis has almost nothing of it left, and the
 * plane the elbow bends in is then whatever the remainder happens to point at. On a
 * folded arm the elbow's own circle about that axis is a third of a metre across, so
 * what that reads as is an elbow swinging ninety degrees round the arm between two
 * frames -- fifty metres a second of it, on a hand that is barely moving.
 *
 * Rotating the pole about the arm keeps it a full-length direction the whole way, and
 * the angle is signed, so the elbow circles the arm rather than crossing it. */
/** A pole an elbow can be placed off, whatever direction it arrived as.
 *
 * `twoBone` uses only the part of a pole perpendicular to the shoulder-to-hand axis, so
 * a pole near-parallel to that axis has almost nothing of it left and the plane the
 * elbow bends in comes out of the rounding. This projects the pole into that plane,
 * tops up what the projection took off it with a stable direction of the athlete's own,
 * and pushes it out of the inboard half-space -- an elbow is outboard of the arm; it is
 * never inboard through the athlete's own chest.
 *
 * Every arm in the solver goes through it, which is the point. It used to be private to
 * `poleToward`, so a throw's pole was stabilised and the free swing's was not: at the
 * end of a throw, where the blend has arrived exactly on the free pose, the hand matched
 * to two millimetres and the ELBOW jumped ninety-three -- eleven metres a second of it,
 * on the frame the engine hands the athlete back, at the end of every pass and every
 * shot. Two paths to the same pose have to agree at the pose. */
const stablePole = (arm: V, pole: V, aside: V) => {
	const axis = arm.lengthSq() > 1e-12 ? arm.clone().normalize() : FORWARD.clone();
	const flat = (v: V) => {
		const out = v.lengthSq() > 1e-12 ? v.clone().normalize() : v.clone();
		return out.addScaledVector(axis, -out.dot(axis));
	};
	// A stable direction in the same plane, to lean on wherever the pole does not pick
	// one out: the athlete's own outboard, and failing that their up. Each is filled in
	// by the next in proportion to how little of it survived the projection, so the
	// choice is continuous rather than a threshold the arm can cross between two frames.
	const side = aside.clone().normalize();
	const detour = flat(side);
	detour.addScaledVector(flat(UP), Math.max(0, 1 - detour.length()));
	detour.lengthSq() > 1e-12 ? detour.normalize() : detour.copy(RIGHT);
	const outward = pole.lengthSq() > 1e-12 ? pole.clone().normalize() : side.clone();
	const into = outward.dot(side);
	if (into < 0) outward.addScaledVector(side, -into);
	const out = flat(outward);
	out.addScaledVector(detour, Math.max(0, 1 - out.length()));
	return out.lengthSq() > 1e-12 ? out.normalize() : detour.clone();
};
const poleToward = (arm: V, from: V, to: V, t: number, aside: V) => {
	const axis = arm.lengthSq() > 1e-12 ? arm.clone().normalize() : FORWARD.clone();
	const flat = (v: V) => {
		const out = v.lengthSq() > 1e-12 ? v.clone().normalize() : v.clone();
		return out.addScaledVector(axis, -out.dot(axis));
	};
	// A stable direction in the same plane, to lean on wherever the poles do not pick one
	// out: the athlete's own outboard, and failing that their up. Each is filled in by
	// the next in proportion to how little of it survived the projection, so the choice
	// is continuous rather than a threshold the arm can cross between two frames.
	const side = aside.clone().normalize();
	const detour = flat(side);
	detour.addScaledVector(flat(UP), Math.max(0, 1 - detour.length()));
	detour.lengthSq() > 1e-12 ? detour.normalize() : detour.copy(RIGHT);
	// A pole nearly along the arm has almost nothing of it left in the plane, and what is
	// left is rounding error: normalising that is a bend plane that spins. Top each pole
	// up with the detour by exactly what the projection took off it, then normalise.
	// An elbow is outboard of the arm; it is never inboard through the athlete's own
	// chest. A throw builds its pole off the aim, and `aimSide` for a pass thrown behind
	// the athlete points the opposite way to their own lateral -- so the throw's pole and
	// the swing's end up on opposite sides, which is the one arrangement where the
	// rotation between them is a half turn and its direction a coin toss. Each pole is
	// pushed out of the inboard half-space by exactly as far as it went into it, which is
	// continuous, and after it no two poles here can be opposed.
	const lean = (v: V) => stablePole(arm, v, aside);
	// Opposed poles sum to nothing halfway between them, and a pole of nothing is a bend
	// plane picked off rounding error -- which on a folded arm is an elbow swinging a
	// third of a metre round the arm between two frames. The same detour is added in
	// exactly as far as the sum has collapsed, so the elbow travels round the arm rather
	// than through it, and it is zero wherever the sum is a full direction of its own.
	const pole = lean(from).multiplyScalar(1 - t).addScaledVector(lean(to), t);
	return pole.addScaledVector(detour, Math.max(0, 1 - pole.length()));
};

/** Take a hand from one place to another around the shoulder rather than through it.
 *
 * A hand overhead and a hand at the hip are on opposite sides of the shoulder, so the
 * straight line between them passes within a hand's breadth of it. At that distance the
 * elbow's own circle about the shoulder-to-hand axis is a third of a metre across, and
 * the arm whips round it: forty metres a second of elbow while the hand it belongs to is
 * doing ten. An arm recovers in an arc anyway -- that is what a shoulder is for. */
const reachToward = (shoulder: V, from: V, to: V, t: number) => {
	const a = from.clone().sub(shoulder), b = to.clone().sub(shoulder);
	const turn = Math.acos(M.clamp(a.clone().normalize().dot(b.clone().normalize()), -1, 1));
	// And with the elbow folding on the way. An arm swept from the hip to overhead at a
	// constant radius takes the long way round -- half a circle, nearly two metres of
	// hand -- when what an arm actually does is bend as it passes the shoulder and put
	// the hand through a much shorter path. Only a wide swing of an extended arm folds:
	// a small correction travels the way it always did, and an arm that is already folded
	// has nothing left to give. Folding one that has is how a hand ends up seventeen
	// centimetres from its own shoulder, where the elbow's circle about the arm is a
	// third of a metre across and the smallest change of axis whips it round.
	const reach = mix(a.length(), b.length(), t);
	const fold = 1 - .30 * Math.sin(Math.PI * t) * M.smoothstep(turn, .9, 2.4) * M.smoothstep(reach, .30, .58);
	// An elbow does not close past about a hundred and forty-five degrees: the forearm
	// meets the bicep long before the hand meets the shoulder, and a hand any closer than
	// this is a configuration the arm does not have. Derived from the arm rather than
	// written down: .26 was the hand-to-shoulder distance at a hundred and THIRTY-two
	// degrees, which is a good deal less than an elbow shuts, and it was enough to push a
	// carrying hand eight centimetres off its own ball whenever a turn brought the
	// shoulder round toward it.
	return shoulder.clone().addScaledVector(turnToward(a, b, t), Math.max(ELBOW_SHUT, reach * fold));
};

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
	// Blend authored intent before IK, so overlapping actions keep exact anatomy.
	// Possession owns the hands even when a previous throw is still recovering.
	const throwLayer = input.ball ? undefined : input.actions?.release;
	const releaseAction = throwLayer?.action ?? input.action;
	const blocking = input.actions ? !!input.actions.block : input.action === "block";
	const blockAge = input.actions?.block?.age ?? input.actionTime ?? 0;
	if (throwLayer) input = { ...input, actionTime: throwLayer.age,
		releaseOrigin: throwLayer.origin, releaseDirection: throwLayer.direction,
		releaseRange: throwLayer.range, releaseSet: throwLayer.set, releaseStances: throwLayer.stances };
	const blockWeight = blocking ? M.smoothstep(blockAge, 0, .12) * (1 - M.smoothstep(blockAge, .12, .25)) : 0;
	if (!input.ball && input.actions?.block?.at) {
		// The touch keeps its target when the flight ends. A new anticipated reach
		// shares that target smoothly; a new possession keeps its own gather contact.
		const contact = input.actions.block.at.clone(), anticipation = input.contest ?? 0;
		if (input.contact && anticipation > 0) contact.lerp(input.contact, anticipation / (anticipation + blockWeight));
		input = { ...input, contact };
	}
	const moving = M.smoothstep(input.speed, 0, .3);
	// Regular steps begin above .12 m/s in motion.ts. Standing weight shifts and
	// whole-body feints must settle by then, before the broader gait blend completes.
	const resting = 1 - M.smoothstep(input.speed, 0, .12);
	// How this particular athlete is built. Two independent draws off the id, so a
	// squad stands in fourteen slightly different stances instead of one.
	const build = traitOf(input.id, "stance"), carriage = traitOf(input.id, "carriage");
	// And how they move, which is not the same question. A squad whose stances differ but
	// whose gaits are identical still reads as one athlete instanced fourteen times the
	// moment it starts running: the eye reads motion long before it reads proportion.
	// Every one of these is a multiplier around one, so the mean athlete is the athlete
	// the curves were authored for and nobody is posed outside the band they describe.
	const direction = input.moveDirection?.clone().setY(0) ?? FORWARD.clone();
	direction.lengthSq() > 1e-6 ? direction.normalize() : direction.copy(FORWARD);
	// Which gait this is. Travel across the body is a slide and travel behind it is a
	// backpedal, and neither is a run pointed somewhere other than forward: they have
	// their own step length, their own support rhythm and -- because the line of travel
	// is the line between the feet -- their own base. `sideways` and `backward` are both
	// zero for an athlete running where they look, and every term below keyed on them
	// is an exact no-op there.
	const posture = input.posture ?? postureOf(direction.x, direction.z);
	const { stride, run, sprint, duty } = gaitProfile(input.speed, posture);
	const fullCycle = (input.cycle ?? input.distance / stride) + phaseOffset(input.id);
	const phase = ((fullCycle % 1) + 1) % 1;
	// And how this stride differs from the one before it, which is the one thing a loop
	// cannot have. A cycle at four metres a second is five-eighths of a second long, and
	// the solver repeated it to the millimetre for as long as the athlete kept running:
	// the legs were right, the arms were right, and it was still a loop, which the eye
	// reads as machinery inside about three of them. Nothing here touches a footfall --
	// the planner owns those and they stay where they are -- so what wanders is the
	// carriage: how far the arms drive, how square the shoulders are held, how upright the
	// trunk rides.
	//
	// Counted in strides rather than in seconds, and over a whole number of them, because
	// the Player Lab's cycle clips are exactly four strides long and a carriage on a wall
	// clock does not come back to itself at the wrap. The phase is the athlete's own, so a
	// squad never wanders together, and every term is zero for anyone standing still.
	// How tired, as the body shows it. Measured across a full match, fatigue sits around
	// a tenth and reaches about a third in the last minutes of a Turn, so that is the band
	// rather than the nominal nought-to-one: written to the whole range, nothing in a real
	// match would ever show.
	const tired = M.smoothstep(input.fatigue ?? 0, .05, .35);
	const wander = (salt: string, strides: number) =>
		Math.sin(Math.PI * 2 * (fullCycle / strides + traitOf(input.id, salt))) * moving;
	const swagger = mix(.86, 1.16, traitOf(input.id, "swagger")) * (1 + .050 * wander("swing", 4));
	const elbowRoom = mix(.88, 1.13, traitOf(input.id, "elbow")) * (1 + .034 * wander("fold", 2)) * mix(1, .90, tired);
	const separation = mix(.84, 1.20, traitOf(input.id, "shoulders")) * (1 + .044 * wander("square", 4));
	// And leans further over it, which is the other half of the same picture: the trunk
	// takes over the work the arms have stopped doing.
	const upright = mix(-.028, .030, traitOf(input.id, "upright")) + .008 * wander("carriage", 2) + .068 * tired;
	// A leap, and the crouch and the absorption either side of it.
	const lift = input.lift ?? 0, liftRate = input.liftRate ?? 0;
	/** How much of the body has left the floor. Zero on the ground, so a grounded
	 * athlete is posed exactly as they were before a leap was expressible at all. */
	const aloft = M.smoothstep(lift, TAKEOFF_LIFT, TAKEOFF_LIFT + .11);
	/** How far the arms have gone up with the leap, which is not the same schedule the
	 * feet and the hips are on and must not be. `aloft` is eleven centimetres of hip
	 * height wide, and a body arrives at the floor doing three and a half metres a
	 * second, so it crosses that band in four frames -- and the arms, which have a metre
	 * and a third to travel between up and down, were being asked to cover it in those
	 * four. Seventy metres a second of hand is not a landing, it is a cut.
	 *
	 * The band is widened by how fast the hips are moving rather than by shifting it,
	 * because a hip height of zero has to stay the neutral it is everywhere else in this
	 * solver: an athlete standing on the floor has no lift AND no rate, while one on the
	 * way down through the same height is doing three and a half metres a second, and
	 * that is the whole difference between the two. So the arms are up while the leap is
	 * happening either side of the floor -- rising through the drive, coming down through
	 * the absorption -- and exactly down for anybody who is simply standing on it. */
	//
	// The band is the arc rather than a quarter of it, and the rate's share of it is
	// small. The engine gives a leap no crouch at all -- `leapHeightAt` is a bare
	// parabola, so the hips are at three and a half metres a second on the frame the feet
	// leave -- and the rate is exactly the term that is largest there. Weighted as it was,
	// the arms went up a metre and a half in a hundred and thirty milliseconds: eighteen
	// metres a second of hand, the fastest thing in the rig by a factor of two, and all of
	// it inside the first fifth of a leap that lasts six-tenths of a second. Read off the
	// height, with a smoothstep whose slope is zero exactly where the hips are quickest,
	// the same raise is spread over the whole ascent, which is where an arm spends it.
	// What is left of the rate is a little lead, and what keeps the arms up through an
	// absorption instead of dropping them the moment the hips stop rising.
	const reachUp = M.smoothstep(lift + Math.abs(liftRate) * .012, 0, .50);
	// Lean. Ground reaction is the only thing that can change a body's momentum, so an
	// athlete speeding up, stopping or turning has to carry their mass off the line of
	// their feet by exactly the angle the acceleration asks for. A runner rounding a
	// bend at four metres a second covers ninety degrees in two -- three metres per
	// second squared, seventeen degrees of bank -- and this rig used to take that bend
	// bolt upright, and stop dead without ever sitting into the brake, because nothing
	// upstream measured acceleration at all. The angles here are the real ones, only
	// clamped: a lean is not a flourish to be tamed, and an unclamped one is a fall.
	// Resolved in the athlete's own axes rather than the line of travel's. They are the
	// same axes for a runner, and they are not for anyone else: a defender sliding right
	// and braking is decelerating across their own chest, and reading that as a pitch
	// would sit them down instead of banking them away from the stop.
	const accel = input.accel?.clone().setY(0) ?? new V();
	// A yield is a lean the trunk is asked for in metres of chest, not in acceleration:
	// .12 m over a .58 m torso is .2 rad, so the rate is 2.2 rad/m, and the bound is
	// the same bound the acceleration lean has, because it is the same lean.
	const give = input.crowd?.yield ?? ZERO_V;
	const leanPitch = M.clamp(Math.atan2(accel.dot(FORWARD), GRAVITY), -.30, .34) * moving
		+ M.clamp(give.dot(FORWARD) * 2.2, -.25, .25);
	/** Positive is an acceleration to the athlete's right, which drops the right side. */
	const bank = M.clamp(Math.atan2(accel.dot(RIGHT), GRAVITY), -.34, .34) * moving
		+ M.clamp(give.dot(RIGHT) * 2.2, -.25, .25);

	// How far into a gather the athlete is, as the trunk and the arms see it. The engine
	// ramps where the BALL is over the gather, and the rig used to take the reach at full
	// strength from the first frame of it: an athlete standing upright on one frame and
	// folded to the floor on the next, with both hands already down there. A hundred and
	// thirty metres a second of hand. Reaching for a ball is a movement, and this is it.
	// A ball simply held has no gather and passes 1, so a carry is what it always was.
	const settling = M.smoothstep(input.gather ?? 1, 0, .88);

	// The defence, as the engine names it (`PlayerAction`). Until these there was one
	// defensive word in the vocabulary, `block`, and a marker holding his stance, the
	// Pivot closing the carrier and the Warden set on the axis were all posed as a body
	// standing on a formation point -- upright, hands by the hips, waiting for a bus.
	// Each is a share of the engagement the engine publishes, keyed on the action so
	// that a weight arriving on the wrong word is nothing, and the stance they share is
	// gated off the run: a marker sprinting to recover is a runner, and takes the
	// stance as the gait gives way, on the same curve the gait blends on.
	const engaged = input.engage?.weight ?? 0;
	const layer = (action: Stance) => input.stances
		? input.stances.find(s => s.action === action)
		: stanceOf(input.action) === action && input.engage
			? { action, weight: engaged, at: input.engage.at } : undefined;
	const weight = (action: Stance) => layer(action)?.weight ?? 0;
	const stanceTarget = (action: Stance) => layer(action)?.at;
	const dutyDirection = (at?: V) => at && Math.hypot(at.x, at.z) > 1e-4 ? new V(at.x, 0, at.z).normalize() : FORWARD.clone();
	const pressAt = stanceTarget("press"), shieldAt = stanceTarget("shield"), setAt = stanceTarget("set"), showAt = stanceTarget("show");
	// The body does not arrive as one piece. The engine fades one weight over the metres
	// of approach, and the rig used to spend it evenly: a defender arriving on his man
	// raised his hands, sank his hips and braced his trunk in lockstep, which is a
	// statue being lowered into place. A body arrives in sequence -- the hands go up
	// first and a little past where they will settle, the trunk follows, the hips are
	// last and simply arrive -- so one weight becomes three curves off it and every share
	// below is taken at the depth that part of the body is at. All three are exactly 0
	// at 0 and 1 at 1, so the bystander and the held stance are what they were, and the
	// overshoot is a few per cent of the travel, which on a hand going from the hip to
	// the chest is a couple of centimetres: an arrival with some life in it, not a bounce.
	const armAt = (w: number) => M.smoothstep(w, 0, .72) + .04 * Math.sin(Math.PI * M.smoothstep(w, .30, 1));
	const trunkAt = (w: number) => M.smoothstep(w, .10, .86);
	const hipAt = (w: number) => M.smoothstep(w, .22, 1);
	// Shape the arrival once, then share it between duties. Shaping each half of
	// a crossfade separately would fully raise both sets of arms in its middle.
	const totalStance = input.stances?.reduce((sum, s) => sum + s.weight, 0) ?? 0;
	const shareAt = (w: number, curve: (weight: number) => number) => input.stances && totalStance > 1e-6
		? curve(Math.min(1, totalStance)) * w / totalStance : curve(w);
	const releaseTotal = input.releaseStances?.reduce((sum, s) => sum + s.weight, 0) ?? 0;
	const releasedPart = (action: Stance, curve: (weight: number) => number) => releaseTotal > 1e-6
		? curve(Math.min(1, releaseTotal)) * (input.releaseStances?.find(s => s.action === action)?.weight ?? 0) / releaseTotal : 0;
	const release = !input.ball && (input.actions ? !!throwLayer : isRelease(input.action));
	const setRecovery = 1 - M.smoothstep(M.clamp(input.actionTime ?? .12, 0, .35), 0, .35);
	const marking = weight("mark"), closing = weight("close"), pressing = weight("press"), guarding = weight("guard");
	// And the attack, as the engine names it, which is the mirror. A pressed carrier
	// used to cradle the ball at his chest with the presser's hand at it; a carrier the
	// engine had decided to hold watched his own hands; and every receiver stood on his
	// point exactly as a bystander stands. Same contract as the defence: each is a
	// share of the engagement keyed on its own word, and a weight arriving on any
	// other word is nothing.
	const shieldW = weight("shield");
	const shielded = shareAt(shieldW, hipAt), shieldTrunk = shareAt(shieldW, trunkAt), shieldArm = shareAt(shieldW, armAt);
	// A throw from a set is thrown from the set. The flight records how set the carrier
	// was when he let go, and what the set did to the base and the trunk IS the base the
	// throw is taken from: the throw does not add its own stagger on top of it, and the
	// set's is let go over the whole of the throw rather than dropped on the release
	// frame -- the stagger alone was eleven centimetres of foot in one frame -- so that
	// by the time the engine hands the athlete back the two throws are the same throw.
	const setPart = (curve: (weight: number) => number) => release
		? input.releaseStances ? releasedPart("set", curve) * setRecovery : curve((input.releaseSet ?? 0) * setRecovery)
		: shareAt(weight("set"), curve);
	const cocked = setPart(hipAt), cockTrunk = setPart(trunkAt), cockArm = setPart(armAt);
	const showing = weight("show");
	/** Two receivers' looks in one share: standing, both hands come up to the carrier;
	 * moving, the near hand goes up over the stride. The engine changes the WORD with
	 * the gait so the broadcast can say which, and the rig reads neither, so nothing on
	 * the athlete switches at the speed the word does. */
	// The gait's 0–.3 m/s moving gate spent this entire gesture in the first tenth
	// of a second of acceleration. Let the hands and trunk unfold through a walk
	// into a run, with gentle acceleration at both ends of the blend.
	const receiverPace = M.smootherstep(input.speed, .25, 2.5);
	const receiverArm = (w: number) => M.smootherstep(w, 0, 1);
	const presenting = shareAt(showing, receiverArm) * (1 - receiverPace), signalling = shareAt(showing, receiverArm) * receiverPace;
	const presentingTrunk = shareAt(showing, trunkAt) * (1 - receiverPace), presentingHip = shareAt(showing, hipAt) * (1 - receiverPace);
	/** A ready stance: low, wide, hands where they can play a ball. All four take it. */
	const stanceW = Math.min(1, marking + closing + pressing + guarding) * (1 - run);
	const stance = hipAt(stanceW), stanceTrunk = trunkAt(stanceW), stanceArm = armAt(stanceW);
	/** How much of the set arms are the Warden's rather than a close-out's: the same wide
	 * raise, carried lower and wider on the axis, where the ball comes at the chest. */
	const set = armAt(Math.min(1, closing + guarding) * (1 - run));
	const guardShare = guarding / Math.max(1e-6, marking + closing + pressing + guarding);
	const guardArmShare = guarding / Math.max(1e-6, closing + guarding);
	// A strip is the one of these with a clock in it. The engine takes the ball in one
	// tick and starts its own gather at the same instant, so the ball is already coming
	// into the hands on the reach solver's curve; what that lacks is the body that went
	// and got it. The lunge rises over the first tenth of the window and is gone by the
	// end of it, read off what the engine says is left, so both ends of it are the carry.
	const stripAge = input.actions ? input.actions.strip?.age ?? Number.NaN
		: input.action === "strip" && input.engage ? (1 - input.engage.weight) * .35 : Number.NaN;
	const stripping = Number.isNaN(stripAge) ? 0 : M.smoothstep(stripAge, 0, .10) * (1 - M.smoothstep(stripAge, .16, .35));
	/** Where the duty is, in plan, as a unit direction; forward where it has no bearing. */
	const dutyDir = dutyDirection(input.actions?.strip?.at ?? input.engage?.at), setDir = dutyDirection(setAt), showDir = dutyDirection(showAt);
	/** The yaw that turns the trunk onto the duty, and the shield's, which turns it away:
	 * the back to the presser, so the body is between him and the ball. Both let go at a
	 * half turn, where which way round is a coin toss; see the block's own bearing. */
	const dutyYaw = showAt ? Math.atan2(-showAt.x, -showAt.z) : 0;
	const dutyTurn = M.clamp(dutyYaw, -.60, .60) * (1 - M.smoothstep(Math.abs(dutyYaw), 1.9, 3.10));
	const shieldYaw = shieldAt ? Math.atan2(-shieldAt.x, -shieldAt.z) : 0;
	const shieldTurn = -M.clamp(shieldYaw * 2.4, -.70, .70) * (1 - M.smoothstep(Math.abs(shieldYaw), 1.9, 3.10));
	/** The press's own clock: a hand that keeps going for the ball and coming back. A
	 * carrier's chest is an arm's length and more from a defender standing inside a
	 * stride of him, so the arm alone saturates at the reach cap; the trunk goes with
	 * the jab, which is what a strip attempt does. At the athlete's own tempo, so
	 * fourteen pressers do not jab in chorus. */
	const jab = .5 + .5 * Math.sin(input.time * 5.2 * mix(.86, 1.19, traitOf(input.id, "tempo")) + phaseOffset(input.id) * Math.PI * 2);
	/** The slow pulse a held stance has in it -- the hands drifting, the ball pumped, a
	 * receiver's hands asking -- at the athlete's own tempo. Gated on the shares below
	 * where it is used, so it is nothing on anyone not holding a stance. */
	const pulse = Math.sin(input.time * 2.3 * mix(.86, 1.19, traitOf(input.id, "tempo")) + phaseOffset(input.id) * Math.PI * 2 * .4);
	// The hand may keep probing while the feet advance, but the trunk must hold its
	// pressure over the stride. Repeating the standing feint during a crouched walk
	// rocked the hips and head forward and back independently of the footsteps.
	const lunge = shareAt(pressing, trunkAt) * (.30 + .70 * mix(.5, jab, resting));
	// The hips get there sooner than the rest of it. The engine lifts the ball off the
	// floor over the same quarter second the athlete is bending for it, so a fold on the
	// slow curve meets a ball that has already come up to the waist -- an athlete barely
	// bending for a ball at their feet. The hips are the heaviest thing here and they are
	// also the thing with the most ground to cover; they lead, and the trunk, the base
	// and the hands follow on the curve that keeps the whole reach smooth.
	const stooping = M.smoothstep(input.gather ?? 1, 0, .52);
	// And the hands sooner than any of it. A catch is hands first: the engine's gather
	// starts at the touch, so the ball is already ON the hands at nought, and the arms
	// were arriving on the same slow curve as the trunk -- a metre of daylight between
	// the hands and the ball through the first half of every gather, an athlete standing
	// with its arms down while a ball flew into its chest. Absent, this is 1 and the
	// carry is the carry it always was.
	const catching = M.smoothstep(input.gather ?? 1, 0, .46);
	// The catch, as the engine ruled it or as the reach is reading it off the flight.
	const caught = input.catch;
	const blind = M.clamp(caught?.blind ?? 0, 0, 1), oneHand = caught?.hands === 1 ? 1 : 0, snatch = caught?.snatch ? 1 : 0;
	// The secure. A gather ends with the ball at the hold point and the carry simply
	// began: catch, then carry, with no beat between in which the ball was made safe.
	// This is that beat -- the ball drawn in against the chest, the elbows folding, the
	// trunk giving a little -- keyed on the published gather progress past its own end,
	// and scaled by how hard the ball came in and whether it was juggled. A soft, clean
	// ball is not absorbed at all, and by a gather and a half it is gone.
	const gatherAt = input.gather ?? 1;
	const hard = caught ? M.smoothstep(caught.relSpeed, 5, 14) * (caught.grade === "bobble" ? 1.25 : 1) : 0;
	const securing = input.ball && caught ? Math.min(1, hard * Math.sin(Math.PI * M.clamp((gatherAt - .55) / 1.05, 0, 1))) : 0;
	// The bobble. The engine's own gather pops a juggled ball out of the hands and brings
	// it back; the hands chase it from beneath rather than riding up on it, the eyes go
	// with it and the trunk checks. Zero for a clean gather, which is the line it was.
	const bobble = input.ball && caught?.grade === "bobble" ? CATCH_BOBBLE_POP * Math.sin(Math.PI * M.clamp(gatherAt, 0, 1)) : 0;
	const juggling = bobble / CATCH_BOBBLE_POP;
	// The spill. A ball that just left these hands against their will is grabbed after:
	// the hands down after it, the eyes on it, the trunk a half step over it. Gone in
	// under half a second, and absent on anyone who did not just drop anything.
	const spilling = input.spill !== undefined ? M.smoothstep(input.spill, 0, .14) * (1 - M.smoothstep(input.spill, .18, .40)) : 0;
	// A contest is thrown up and then recovered from, and the engine gives the whole
	// thing a quarter of a second. Held at full strength from the first frame, the arms
	// went from a ready stance to fully overhead between two frames -- a hundred and
	// fifty metres a second of hand, which is the largest single jump anywhere in the
	// rig. They go up fast, because that is what a block is, but they go up.
	// Either of the two things that can ask for a contest. The engine's ruled touch
	// begins AT the contact, so all of it is recovery -- the arms went up over the tenth
	// of a second after the ball had already gone. `contest` is the part before it: a
	// ball in the air on its way to this athlete, read off the published trajectory by
	// `rig/contest.ts`, which is the only anticipation the engine makes possible and the
	// only one it makes honest. Whichever is asking for more of the arms gets them.
	// And a spill keeps the arms out after the ball that got away, at the ball itself.
	const contesting = Math.max(input.contest ?? 0, blockWeight, spilling * .75);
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
	const aimVec = input.releaseDirection?.clone().normalize() ?? new V(0, releaseAction === "shot" ? .55 : .1, -1).normalize();
	const aimGround = new V(aimVec.x, 0, aimVec.z);
	aimGround.lengthSq() > 1e-6 ? aimGround.normalize() : aimGround.copy(FORWARD);
	const aimSide = new V(-aimGround.z, 0, aimGround.x);
	const aimYaw = Math.atan2(-aimGround.x, -aimGround.z);
	// How far the trunk turns onto that aim. The engine's release direction is a world
	// bearing and an athlete throws in every one of them, so a pass sent behind is a yaw
	// of a hundred and eighty degrees -- and a pelvis does not turn through that over two
	// stationary feet in a tenth of a second. A throw the body is not square to is thrown
	// across it or over the shoulder, which is what a clamped turn poses. The arm still
	// goes where the ball went: `aimVec` and `aimGround` are untouched.
	const aimTurn = M.clamp(aimYaw, -1.15, 1.15);
	// And the frame the free arm plays in, which is that turn rather than the bearing.
	// A pass sent behind is thrown across the body, so the arm that did not throw stays
	// in front of the athlete: swung round to follow the bearing it would have to pass
	// through the shoulder it hangs from, and a hand seventeen centimetres from its own
	// shoulder sits on an elbow circle a third of a metre across.
	const freeGround = FORWARD.clone().applyAxisAngle(UP, aimTurn);
	const freeSide = new V(-freeGround.z, 0, freeGround.x);
	// A release-and-recover (3.4) is a roll past a defender, not a throw at half effort:
	// the hand goes down and forward off the ball and the trunk folds over it.
	const rolling = releaseAction === "releaseRecover" ? 1 : 0;
	const effort = 1;
	// One word covers a four-metre jab and a thirteen-metre lob (8.4), and the published
	// trajectory says which: a jab is pushed from the chest with the trunk barely in it,
	// a lob finishes tall with the hand up and out along the arc. Absent, both are zero
	// and the shot is the shot it was.
	const shot = releaseAction === "shot";
	const jabbing = shot && input.releaseRange !== undefined ? 1 - M.smoothstep(input.releaseRange, 4.5, 8.5) : 0;
	const lobbing = shot && input.releaseRange !== undefined ? M.smoothstep(input.releaseRange, 9, 13) : 0;
	const open = release ? (1 - M.smoothstep(age, 0, .16)) * effort : 0;
	const through = release ? M.smoothstep(age, .04, .22) * (1 - recovery) * effort : 0;
	// The release instant has to leave the carry it came out of, not replace it. Every
	// throw-specific quantity is ramped in over `launch` from whatever the athlete was
	// already doing with the ball, and every ball-specific quantity -- the widened
	// base, the stagger, the head's deference to the ball -- is faded out by `carrying`,
	// so the last frame of the throw and the first frame of the free pose agree.
	const launch = release ? M.smoothstep(age, 0, .13) : 0;
	const carrying = input.ball ? settling : release ? 1 - recovery : 0;
	// The base a throw is taken from outlives the ball; the head's deference to the
	// ball does not, and it has to go quickly. A ball leaves the hand at a dozen
	// metres a second, but the shield is aimed at the fixed release point, so any
	// of it that survives into the whip whips the head round the chest with it.
	// On the gather as well. The engine's gather can start with the ball already at head
	// height, so a shield at full strength on its first frame turns the head away from a
	// ball the athlete has not begun to reach for yet.
	const shielding = input.ball ? settling : release ? 1 - M.smoothstep(age, 0, .05) : 0;
	// Where the ball is actually held, and how much of the carry is one-armed. The
	// throw starts in the hand that carried it and rejoins the engine's release line
	// over the launch window, so neither the hands nor the drawn ball jump at the
	// release frame -- and the ball mesh reads `Pose.carry`, so it goes with them.
	const releaseShield = input.releaseStances?.find(s => s.action === "shield");
	const carryShieldAt = release && input.releaseStances ? releaseShield?.at : shieldAt;
	const carryShield = release && input.releaseStances ? releasedPart("shield", armAt) : shieldArm;
	const carry = held ? carryFrame(input.id, held, input.speed, input.gather, {
		// Away from the presser, and continuously: a presser straight ahead has no side.
		shield: carryShield > 1e-6 && carryShieldAt ? { away: -M.clamp(carryShieldAt.x / .25, -1, 1), weight: carryShield } : undefined,
		// Through a release the carry offset is already faded over the launch, so the
		// throw takes the set it left at full strength and lets the one fade do it.
		cock: release ? input.releaseStances ? releasedPart("set", armAt) : (input.releaseSet ?? 0) : cockArm,
		// A set shooter pumps the ball a little in his own rhythm, waiting for the Window.
		pump: .022 * pulse,
		// The secure: the ball drawn in to the chest over the beat after a hard catch.
		hug: securing * .85,
	}) : undefined;
	const reach = held && carry ? held.clone().addScaledVector(carry.offset, release ? 1 - launch : 1) : undefined;

	// Feet. A standing athlete stands in a ready base, not with the soles touching.
	// A crouch or a throw is taken from a staggered base, not from two parallel feet.
	const grounded = 1 - moving;
	// A player already holding the ball stands staggered, so the step a throw takes is
	// a deepening of the base they were standing in, not a foot appearing a quarter of
	// a metre away in a single frame.
	const stagger = reach ? (.10 + smooth(M.clamp((1.28 - reach.y) / 1.18, 0, 1)) * .17) * carrying
		// The throw has no wind-up to step into, so the base deepens through the
		// follow-through instead of a foot sliding into place at the release frame. A
		// throw from a set already has its base, and takes that one.
		+ (release ? M.smoothstep(age, 0, .13) * (1 - M.smoothstep(age, .16, .35)) * .07 * effort * (1 - (input.releaseSet ?? 0)) : 0)
		// A set shooter stands staggered toward the Keep, the throwing foot back: it is
		// the base a throw is taken from, and he is waiting to take one.
		+ .11 * cocked : 0;
	const staggerDir = FORWARD.clone();
	if (release) staggerDir.lerp(aimGround, launch);
	else if (reach && Math.hypot(reach.x, reach.z) > .04) staggerDir.set(reach.x, 0, reach.z);
	staggerDir.lengthSq() > 1e-6 ? staggerDir.normalize() : staggerDir.copy(FORWARD);
	if (cocked > 1e-6) staggerDir.lerp(setDir, cocked).normalize();
	// A run keeps the feet a hand's width either side of the line it travels and swings
	// them straight past each other. A slide cannot -- there the line of travel is the
	// line between the feet -- so its base widens to hold them apart, which is why a
	// defender sliding hard finishes wide and a slow one does not.
	// A defender's base is wider than a bystander's, and the Warden's wider again: a
	// stance is what lets the next step go either way, and it is read as a stance from
	// the width before anything else.
	const stanceHalf = stanceHalfOf(input.speed, posture,
		mix(RIG.standHalf * mix(.90, 1.13, build) * mix(1, mix(1.25, 1.45, guardShare), stance) + (reach ? .03 * carrying : 0)
			// A shield is held from a wide base -- it is a stance against a man leaning on
			// it -- and a receiver on his point stands a little readier than a bystander.
			+ .05 * shielded + .02 * presentingHip, .09, moving));
	// The feet of a slide and a backpedal stay pointed where the athlete is looking,
	// turned a little further out for a base that has to hold against a cut.
	const toeOut = mix(.17 * mix(.60, 1.36, build), .02, moving) + mix(.10, .06, run) * moving * Math.max(posture.sideways, posture.backward);
	// A slide is played on the edges of the feet -- the push is across the body -- which
	// is a fact about which way the athlete is travelling rather than a phase of a cycle,
	// so the gait cannot say it and this does. Zero for anyone running where they look.
	const slideRoll = -Math.sign(direction.x) * posture.sideways * .20 * M.smoothstep(input.speed, .2, 1.4);
	const feet: V[] = [], contacts: boolean[] = [], footPitch: number[] = [], footYaw: number[] = [], footRoll: number[] = [];
	for (let i = 0; i < 2; i++) {
		const sign = i ? 1 : -1;
		const f = sampleFoot((phase + i * .5) % 1, input.speed, posture);
		feet.push(new V(sign * stanceHalf, f.lift, 0).addScaledVector(direction, f.travel)
			.addScaledVector(staggerDir, -sign * stagger * grounded));
		const target = input.footTargets?.[i];
		if (target) feet[i]!.copy(target.point);
		contacts.push(target?.contact ?? f.contact);
		footPitch.push(target?.pitch ?? f.pitch);
		// The recorded yaw is what the planner put in the world -- which through a turn is
		// the lag of a planted foot the body is turning over, and that is worth having. It
		// is not the athlete's stance, though, and it was standing in for it: every foot
		// in the broadcast pointed exactly down its own heading, because a recorded target
		// replaced the toe-out rather than carrying it. The two add.
		footYaw.push((target?.yaw ?? 0) - sign * toeOut);
		// The outside edge of the right foot is on the athlete's right and of the left foot
		// on their left, so one inversion curve serves both and only the sign differs.
		footRoll.push(target?.roll ?? (sign > 0 ? -f.roll : f.roll) + slideRoll);
	}
	// With no recorded footfalls the leap has to make its own. `rig/motion.ts` does this
	// in the world, where it also has a take-off to hold the feet against; here there is
	// only the arc, which is enough for a pose the planner never saw.
	if (aloft > 1e-6 && !input.footTargets) {
		const airborneFoot = leapFoot(lift, liftRate);
		for (let i = 0; i < 2; i++) {
			feet[i]!.y = mix(feet[i]!.y, airborneFoot.lift, aloft);
			footPitch[i] = mix(footPitch[i]!, airborneFoot.pitch, aloft);
			footRoll[i] = mix(footRoll[i]!, 0, aloft);
			if (aloft > .5) contacts[i] = false;
		}
	}

	// Standing still is a pose, not a freeze: breathe, settle and shift weight. None of
	// which an athlete in the air is doing -- and a leap is a standstill by the only
	// measure this has, because ground speed says nothing about a body off the ground.
	// Left ungated, the idle's weight transfer ran through every leap: it swayed the
	// hips, rolled the trunk and, because it does all of that asymmetrically, left one
	// arm folded at the head and the other stretched over it at the top of the arc.
	const life = (1 - moving) * (1 - aloft), beat = phaseOffset(input.id) * Math.PI * 2, clock = input.time;
	// And at their own rate. A phase offset alone leaves fourteen athletes breathing at
	// exactly one frequency, which on a stopped clock with the whole floor standing still
	// is a chorus: they drift apart for a few seconds and then all agree again.
	const tempo = mix(.86, 1.19, traitOf(input.id, "tempo"));
	const breath = Math.sin(clock * 1.9 * tempo + beat) * life;
	// And breathing at effort, which is a different rhythm from the one a standing athlete
	// has and was missing entirely: `life` gates the idle out the moment an athlete moves,
	// so a rig that heaved while it stood still held its breath the whole way down the
	// floor. A runner's breathing is locked to their own stride rather than to a clock --
	// one breath to two of them at pace, which is the coupling every distance athlete
	// falls into -- so this is the one oscillator here that is keyed on the gait, and it
	// is the reason a running cycle no longer closes on itself: two strides to a breath
	// means the second stride is not the first. Zero standing still and zero in the air.
	const heave = Math.sin(Math.PI * fullCycle + beat) * moving * run * (1 - aloft) * mix(1, 1.75, tired);
	const settle = Math.sin(clock * .51 * tempo + beat * .6) * life;
	// A standing athlete does not hover between two evenly loaded legs: they park their
	// weight on one hip, stay there, and swap. The old sway was a plain sine, which
	// spends all of its time in transit and none of it standing on anything, and the
	// stance it drove was symmetric to the millimetre -- two bent knees, two level hips,
	// a mannequin. `s(1.5 - .5s^2)` is that same sine with its peaks flattened and its
	// crossing steepened, so the weight dwells and then transfers, and it is smooth
	// everywhere, so no frame of the transfer jumps.
	const wave = Math.sin(clock * .74 * mix(.82, 1.21, traitOf(input.id, "sway")) + beat * 1.7);
	const shift = wave * (1.5 - .5 * wave * wave) * life * resting;
	// A ready stance keeps both knees bent by design, so this is not the contrapposto of
	// someone standing tall on a locked leg: what carries it is the hips arriving over
	// the loaded foot, the pelvis listing that way with the shoulders answering the
	// other, and the unloaded foot rolling onto its ball. `transfer` is the small dip
	// the hips take as the weight crosses between them.
	const transfer = (1 - Math.abs(shift)) * life;
	// A stance is held, not frozen. A defender on his man is on the balls of his feet:
	// the hips bob a few millimetres at his own tempo and the weight rocks from foot to
	// foot faster than a bystander's sway; the hands drift where the ball might come. A
	// set shooter pumps the ball a little in his rhythm; a receiver's shown hands pulse
	// toward the carrier. None of it is large -- the picture is of a body ready to go,
	// not of one going -- and `alive` is the sum of the shares that hold a stance, so a
	// bystander, a runner and an athlete in the air have none of it. At the athlete's
	// own tempo and phase, like the breathing, so fourteen of them do not bob in chorus.
	const alive = Math.min(1, stance + shielded + .5 * cocked + presentingHip) * (1 - moving) * (1 - aloft);
	const bob = Math.sin(clock * 4.4 * tempo + beat);
	const rock = Math.sin(clock * 1.35 * tempo + beat * 1.3) * resting;
	// The leg that is not carrying the weight rests on the ball of the foot. It is a
	// centimetre of heel, and it is the difference between standing and being placed.
	// Recorded footfalls own their own pitch and are left alone.
	if (!input.footTargets) for (let i = 0; i < 2; i++) footPitch[i]! -= Math.max(0, (i ? -1 : 1) * shift) * .11;

	// Pelvis height, read off the feet rather than off the stride clock. It used to be a
	// pair of curves in `phase`, and in the broadcast `phase` is not the phase the feet
	// are actually in: the cycle counter starts wherever the athlete's id hashes to,
	// while the step planner starts a runner on a binary lead-foot choice and retimes
	// every step around turns, stops and overextension. The two clocks drifted about
	// half a cycle apart, so the hips rose through a planted stance and sank through
	// mid-flight -- the exact inverse of a footfall, and the reason a running athlete
	// read as floating over the court rather than driving off it.
	//
	// Every term below is a curve on the foot's OWN cycle, and the planner publishes that
	// cycle: `rig/motion.ts` times every step on it, and `input.cycle` is a different clock
	// -- a counter seeded off the athlete's id, half a cycle out from the recorded feet as
	// often as not. Absent, the counter IS the gait, because the feet were placed from it.
	//
	// They used to be read back off where the feet ARE -- a clamped ratio of how far a foot
	// had travelled along the line of travel -- and that is what made a run gallop. The
	// planner's feet do not reach the canonical travel exactly, and they miss it by a
	// different amount on each side, so the ratio saturated its clamp on one step and not
	// on the other: measured, the trunk pitched fifteen degrees on the left step and
	// thirteen and a half on the right, alternately, which is not a stride, it is a canter.
	// On the phase both feet run the same curve half a cycle apart, exactly.
	const airtime = Math.max(0, 1 - 2 * duty);
	const footPhase = (i: number) => input.footTargets?.[i]?.phase ?? wrap(phase + i * .5);
	const travelAt = (i: number) => sampleFoot(footPhase(i), input.speed, posture).travel;
	// Running compresses onto the support leg: nothing at the footfall, deepest a little
	// before the middle of the stance, and nothing again at the toe-off.
	//
	// A raised cosine rather than the half sine it was. A sine is zero at both ends but its
	// SLOPE is not -- it arrives at the toe-off still descending at three quarters of its
	// own depth per stance -- so the pelvis met the flight arc with a corner in it, and the
	// knee below reads a millimetre of hip as three of its own. This is zero in value and
	// in slope at both ends. The .86 is what keeps the low point before the middle, because
	// a running stance absorbs faster than it gives back.
	//
	// The height gate stays: an athlete who leaps out of the middle of a stance had four
	// and a half centimetres of compression on the frame before and none on the frame
	// after, and the pelvis went up six centimetres in a single frame. A foot on the floor
	// weighs exactly one and a foot at the top of its arc exactly nothing, so an ordinary
	// stride is posed as it was and only a stance that ends early fades.
	const compressOf = (i: number) => {
		const u = footPhase(i) / Math.max(.05, duty);
		return u >= 1 ? 0 : (1 - Math.cos(Math.PI * 2 * u ** .86)) * .5
			* (1 - M.smoothstep(feet[i]!.y, 0, FOOT_BEAR));
	};
	// Whichever leg is deeper into its own stance. The two curves are zero wherever they
	// meet -- a run's stances do not overlap at all, and a walk's double support is the end
	// of one and the start of the other -- so the greater of them has no corner in it.
	const compress = Math.max(compressOf(0), compressOf(1));
	// Walking vaults instead, and cannot use the same measure: the front-most planted
	// foot changes identity at every heel strike, and a stance progress read off that
	// identity drops four centimetres of hip in a single frame at every step. What a
	// walk actually is, is a pair of compasses: the hips ride over a straight support
	// leg, so they are tallest where the feet pass each other and lowest where the feet
	// are furthest apart, and the spread between the feet says which -- one continuous
	// quantity across the whole cycle, with no identity to change hands and no contact
	// flag to consult. Read off the nearest foot instead, as it was, a walker whose
	// planner had left a foot stranded half a step behind still stood at the top of the
	// vault on the leg that happened to be under them, and the trailing leg was then
	// asked to span a step from a hip at full height -- which no leg does, and which the
	// solver used to answer by pulling that stranded foot forwards across the floor.
	const spread = M.clamp(Math.abs(travelAt(0) - travelAt(1)) / Math.max(.05, stride / 2), 0, 1);
	// The hips' own arc between footfalls. A body with nothing on the floor is ballistic
	// and its hips are the only part of it not doing anything else, so the arc is theirs.
	//
	// It used to be read off the LOWER of the two feet -- the idea being that the lesser
	// height is exactly zero whenever either foot is down, so the arc starts and ends at
	// the footfalls by construction. It is, and it does; what it is not is the right SHAPE.
	// The two feet cross in mid-flight, one rising and one reaching down, so their lesser
	// is a tent with its peak one frame wide, and how high that peak gets is a fact about
	// the swing arch rather than about the flight: it reaches four centimetres at a run and
	// twelve at a sprint. Every constant here was set at four. Measured at a sprint, the
	// pelvis went up thirteen centimetres over three frames -- three and a half metres a
	// second -- the leg then could not reach down to a foot the hips had just climbed away
	// from, and the reach correction hauled that foot NINETEEN centimetres up off the path
	// the planner drew for it. That is the pogo.
	//
	// On the phase it is the window between one foot's toe-off and the next footfall, taken
	// off both feet so both flights of a stride are covered, and zero in value and in slope
	// at both ends of each. A gait with no flight phase gets no arc at all; without that
	// gate a walk, whose swing foot is off the floor for most of the cycle, would buy the
	// rise on its way through.
	const flightOf = (i: number) => {
		const u = (footPhase(i) - duty) / Math.max(.02, .5 - duty);
		return u <= 0 || u >= 1 ? 0 : (1 - Math.cos(Math.PI * 2 * u)) * .5;
	};
	const airborne = Math.max(flightOf(0), flightOf(1)) * M.smoothstep(airtime, 0, .05);
	// How high: exactly as high as the flight lasts. A body with nothing on the floor is
	// under gravity and nothing else, so the rise is not a number to pick -- it is
	// g t^2 / 8 for the time the stride is actually in the air, which is a centimetre at a
	// jog and a centimetre and a half at a sprint. It used to be a share of how high the
	// feet got, which is a fact about the swing arch and not about the flight, and it
	// bought the hips four centimetres at a run and nine at a sprint: five times the arc a
	// body in the air can have, and enough that the leg could no longer reach back down to
	// a foot the hips had climbed away from. The rest of a runner's vertical excursion is
	// the leg, and it is spent above, in the compression and the extension either side of
	// this.
	const airFor = Math.max(0, .5 - duty) * stride / Math.max(.15, input.speed);
	const flight = GRAVITY * airFor * airFor / 8 * airborne;
	// A walk vaults over a straight support leg and is tallest at mid-stance; a run
	// compresses onto a bent one and is shortest there, and its absorption is faster
	// than the extension that follows, so the low point sits before the middle.
	// Both are written against the stance the athlete stands in rather than as absolute
	// heights, so a change to the leg moves the whole gait with it instead of leaving
	// the curves describing an anatomy that no longer exists. The compression is deeper
	// than it was: a running knee flexes forty degrees under the middle of a stance, and
	// with the hips now sitting into the end of their own push as well, three centimetres
	// left the pelvis with half the vertical excursion a running pelvis is measured to
	// have.
	//
	// Deeper again, because the flight arc below no longer pays for the excursion and must
	// not: a body in the air is under gravity and nothing else, and the four centimetres
	// the arc used to buy at a run were four centimetres of hip nothing was pushing. What
	// a runner's six to ten centimetres actually are is the LEG -- the absorption and the
	// drive, on the one part of the cycle where there is a floor to push off. Measured, the
	// excursion is now 74 mm at a run against 75 before it, and 92 at a sprint against 168.
	// Both sit lower than they did, and the drop is not a taste. The solver used to place
	// the ankle a flat `soleDrop` above the floor whatever the foot was doing, while the
	// mesh levered the shoe over the sole it is standing on; at a toe-off of fifty degrees
	// those two disagree by fourteen millimetres, and every hip curve here was tuned
	// against the higher of them. With the ankle put where the shoe actually is, the
	// trailing leg can no longer span its own push-off from the old height, and the step
	// planner's foot is dragged off the floor at the end of every stance. A run is two
	// centimetres lower and a walk one; the leg pays for the truth about the shoe.
	const walkingHeight = RIG.standHip + .008 - .046 * spread * spread;
	// And the whole of it carried `HIP_EXTEND` lower, for the one part of a stance the two
	// curves above cannot describe: the end of it. Both are zero at toe-off by
	// construction, so between them they put the hips at their full standing height there
	// -- and a foot half a metre behind, up on its toe, is exactly where a leg is least
	// able to reach one. The hips were paying for that out of `drop` below, three
	// centimetres of it, and handing all three back on the single frame the contact flag
	// cleared: six centimetres of shoulder in one frame, sixteen metres a second of hand
	// on a running leap, none of it about the leap. It was a term keyed on the rearmost
	// foot for a while, and measured, that foot is behind the body for nearly the whole
	// cycle; see the constant for what that cost.
	//
	// The compression is a RUNNING stance's, and its clock is a running clock. For a slide
	// the line of travel is the line between the feet, so a stance read along it is not a
	// phase of anything: ungated, a defender's hips bobbed five centimetres to a clock that
	// meant nothing, and a single frame with both feet up read as a whole stance ending. A
	// slide and a backpedal are played out of `sink` instead, which is a crouch and not a
	// cycle.
	// And a centimetre lower again through the toe-off itself, on the foot's own phase so
	// it is the same on both sides of the contact flag. The reach relief below is only
	// given to a PLANTED foot, and with the hips at their curve height the trailing leg
	// runs out of length on the last frame of every stance: the relief engaged there, six
	// millimetres of it, and was handed back on the frame the flag cleared. A tick at
	// every toe-off, the one place a stride has a seam for it to show in.
	const pushOf = (i: number) => {
		const u = (footPhase(i) - duty) / TOE_WINDOW;
		return Math.abs(u) >= 1 ? 0 : (1 + Math.cos(Math.PI * u)) * .5;
	};
	const push = Math.max(pushOf(0), pushOf(1));
	const runningHeight = RIG.standHip - .040 - HIP_EXTEND - (mix(.062, .078, sprint) * compress + TOE_SINK * push)
		* (1 - Math.max(posture.sideways, posture.backward)) + flight;
	// A slide and a backpedal are both played out of a sunk stance, and the ability to
	// go back the other way on the next step is what the sinking buys. An athlete stood
	// up in either of them is not defending, they are walking sideways. The base of a
	// slide is wide enough that the legs would not otherwise reach the floor anyway.
	// Not gated on the instantaneous speed either, and for the same reason the guard is
	// not: the whole value of a sunk stance is being able to go back the other way on the
	// next step, and the frame a defender actually does that is the frame their speed is
	// nought. An athlete who is simply standing has no sideways travel to settle from.
	// And a defender standing on his man sinks the same way, for the same reason: the
	// stance is the ability to go either way on the next step. Past the slide's own sink
	// where the two overlap, never on top of it.
	const sink = .17 * posture.sideways + .075 * posture.backward
		+ (.085 + .050 * guardShare) * stance * (1 - Math.max(posture.sideways, posture.backward))
		// The attack sinks too: a shield deepest, because it is being leaned on; a set a
		// little, into the throwing base; a receiver on his point a little, ready to go.
		// Off the run on the gait's own curve, the way the stance is.
		+ (.070 * shielded + .020 * cocked + .025 * presentingHip) * (1 - run)
		// And on the balls of the feet: a held stance bobs a few millimetres at the
		// athlete's own tempo, deepest for the Warden and a shield being leaned on.
		+ (.006 + .003 * guardShare) * (.5 + .5 * bob) * alive;
	// And carries the hips lower. A tired athlete sits into the stride: less extension at
	// the hip and the ankle, so the whole body rides a couple of centimetres down.
	const onFoot = mix(RIG.standHip + settle * .008 - transfer * .012, mix(walkingHeight, runningHeight, run), moving)
		- sink - .022 * tired * moving;
	// A leap leaves every one of those curves behind: they are all written against a
	// stance the athlete no longer has, and the hips simply take the arc instead.
	// A held stance rocks its weight from foot to foot faster than a bystander sways,
	// which is the one thing that separates a body ready to go either way from one that
	// is simply standing there. Small, and keyed on the share, so a bystander is not.
	const pelvis = new V(shift * .076 + rock * .018 * alive, mix(onFoot, RIG.standHip, aloft) + lift, 0);
	// A lean is a displacement as well as a rotation. Left on a pelvis parked obediently
	// between two planted feet, the trunk angle reads as a bow rather than as a body
	// carrying its own momentum through a bend.
	pelvis.addScaledVector(FORWARD, leanPitch * .10).addScaledVector(RIGHT, -bank * .11);
	// The snatch: the hips go after the ball and come back with it. A strip is taken at
	// arm's length, so the body that made it is leaning into the carrier's space on the
	// frame the engine rules it, and the recovery is the pull-in.
	// And a set shooter's weight is on the back foot, off the Keep, until the throw.
	pelvis.addScaledVector(dutyDir, .09 * stripping).addScaledVector(dutyDirection(pressAt), .08 * lunge)
		.addScaledVector(setDir, -.035 * cocked * (1 - moving));
	pelvis.y -= .035 * stripping;

	// Trunk rotation. The pelvis turns with the swinging leg and the shoulder girdle
	// turns against it; without this pair the athlete scissors like a doll.
	// A slide holds the shoulders square to what it is guarding: that is the whole point
	// of not turning to run, and a trunk that counter-rotates through it is a run being
	// played sideways. A backpedal keeps some of the rotation, but not a runner's.
	const twist = mix(1, .12, posture.sideways) * mix(1, .55, posture.backward);
	// How far apart the feet are along the line of travel, as a share of the widest they
	// ever get. That normaliser is not one stance -- both feet are moving, and their
	// separation overshoots a stance by a quarter at a run and by nearly half at a sprint
	// -- and taken against the stance and clamped to a unit, as it was, the shoulders were
	// square-topped: full counter-rotation held for a fifth of the cycle and then thrown
	// across it in three frames. On its own peak the signal is a sine that reaches one, and
	// the soft unit is the safety net it reads as rather than the shape of the curve.
	const stanceSpan = Math.max(.14, separationOf(input.speed, posture));
	const lead = softUnit((feet[0]!.dot(direction) - feet[1]!.dot(direction)) / stanceSpan) * moving * twist;
	// The pelvis lists towards the leg that is swinging, and how far through its own cycle
	// each foot is comes from the planner, which is the only thing that knows.
	//
	// `cycle` is emphatically not that: it is a counter seeded off the athlete's id, while
	// `rig/motion.ts` starts a runner on a lead foot it picks for itself and re-times every
	// step around turns, stops and overextension. Measured against the planner's own feet
	// the two run half a cycle apart as often as not, so anything read off the clock and
	// applied to a recorded footfall is a coin toss. Nor can it be recovered downstream: a
	// swing is a Hermite that runs backwards over its first sixth and overshoots its
	// landing over its last eighth, so a phase read back off where the foot IS stalls
	// either side of every footfall -- which is exactly where the list crosses and is
	// moving fastest, and it cost the head five times the lateral acceleration the
	// published phase does. Absent -- the canonical path, with no recorded footfalls -- the
	// counter IS the gait, because the feet above were placed from it.
	// And the list is a cosine of it, which is the one shape a frontal-plane trace has. It
	// used to be the height difference of the two feet, and that is not an obliquity curve,
	// it is a square wave: a foot on the floor contributes exactly zero, so through a
	// walk's double support the hips sat dead level for a fifth of the cycle; and the swing
	// arch it was normalised against has a flat top, so the trunk then sat pinned at its
	// full seven degrees for most of the swing and crossed the whole fourteen in two
	// frames. Measured, ninety-seven metres per second squared of lateral head acceleration
	// at a sprint, twice a stride -- which is exactly the rocking that reads as a body
	// being thrown from side to side rather than one running. It is a fifth of that now.
	//
	// Both feet are read and averaged. Either one carries the whole cycle on its own and on
	// a steady stride they agree to a hundredth; where they do not is where one of them is
	// doing something that is not a stride -- a stance cut short, a leap -- and there the
	// average is the half of the body that still has a gait. It is also how a leap levels
	// the trunk without a gate of its own: the planner brings the two phases together as it
	// gathers the feet, and two feet on the same phase have no obliquity between them.
	const listOf = (i: number) => Math.cos(Math.PI * 2 * (footPhase(i) - LIST_LAG));
	// A slide and a backpedal keep their hips much flatter, and that is not a taste either:
	// an obliquity is what a body does when it hands its weight from one leg to the other
	// over a stride, and neither of those gaits does that. It used to come out of the
	// arithmetic for free -- the list was read off how high the swing foot got, and a slid
	// foot skims -- and read off a phase it has to be said. The two factors the gait clears
	// its feet by.
	const list = (listOf(0) - listOf(1)) * .5 * moving
		* mix(1, .34, posture.sideways) * mix(1, .58, posture.backward);
	// The shoulder girdle does not turn with the pelvis, it turns after it. A thorax that
	// counter-rotates on the same frame as the hips reads as one rigid scissor; the
	// tenth of a cycle it really trails by is most of what makes a stride look jointed.
	// Taken as the difference between the canonical gait now and a tenth of a cycle back,
	// so recorded footfalls -- a turn, a stumble, a stop -- keep their own measured lead
	// and gain only the delay.
	const driveAt = (at: number) => -M.clamp(sampleFoot(wrap(at), input.speed, posture).travel / Math.max(.10, stride * duty / 2), -1, 1);
	const leadAt = (at: number) => softUnit((sampleFoot(wrap(at), input.speed, posture).travel
		- sampleFoot(wrap(at + .5), input.speed, posture).travel) / stanceSpan);
	const leadLag = lead + (leadAt(phase - mix(.05, mix(.09, .12, sprint), run)) - leadAt(phase)) * moving * twist;
	// A body on one leg cannot hold its pelvis level: the swing side drops, and the
	// trunk answers by side-bending over the leg that is carrying. Four degrees was a
	// nod at it; a running athlete drops six to eight, and it is most of what separates
	// a stride from a pair of legs alternating under a fixed box.
	// The forward lean of a running trunk, which is five to ten degrees at a jog and
	// ten to fourteen at top speed -- not the twenty a drive phase has. Acceleration
	// adds its own on top, and that is what a start is for.
	// And it is not one angle held for the whole stride. Measured, the trunk's forward
	// lean did not move by a hundredth of a degree from one end of a steady run to the
	// other: every other axis of the trunk was doing its work and this one was a strut.
	// A running trunk flexes as it takes the weight and gives it back through the drive,
	// three or four degrees of it, on the same clock the hips are compressing on -- so it
	// is zero at both footfalls, largest under the middle of a stance, and shared between
	// the ribs and the waist the way a bend up a spine is. The pelvis carries less of it
	// than the chest, which is what makes it a trunk folding rather than a body tipping.
	// Gated on the gait and on the floor. A slide is not a stride taking weight -- it has
	// its own support rhythm and its own stance clock, and the two disagree most exactly
	// where a defender is turning to run -- and an athlete in the air is not taking weight
	// at all. Both are exact no-ops for a runner on the ground.
	const absorb = compress * moving * run * (1 - aloft)
		* (1 - Math.max(posture.sideways, posture.backward));
	// A defender's trunk is over his feet, not on top of them: a few degrees at the hips
	// and more at the ribs, deepest for the Warden, and the lunge of a strip on top.
	const brace = (.030 + .010 * guardShare) * stanceTrunk + .05 * stripping + .03 * lunge
		+ (.025 * shieldTrunk + .020 * presentingTrunk) * (1 - run);
	let pPitch = mix(.02, mix(.075, .105, sprint), run) * moving + absorb * .018 + leanPitch * .58 + upright + brace;
	let pYaw = (-lead * mix(.10, mix(.13, .18, sprint), run)) * separation + shift * .018 - bank * .11 * moving;
	const gaitRoll = -list * mix(.07, .085, run);
	let pRoll = gaitRoll - bank * .46 + shift * .076 + rock * .015 * alive;
	let cPitch = pPitch + mix(.035, mix(.06, mix(.13, .17, sprint), run), moving) + absorb * mix(.030, .046, sprint) + leanPitch * .30 - breath * .006 - heave * .014
		+ (.050 + .030 * guardShare) * stanceTrunk + .05 * stripping + .06 * lunge
		+ (.060 * shieldTrunk + .050 * presentingTrunk) * (1 - run);
	// The shoulder girdle turns against the pelvis, and the amplitude does not keep
	// growing with pace: a run carries the shoulders through about nineteen degrees
	// against the pelvis' thirteen, and a sprint through twenty-six against eighteen.
	// Grown with speed it reached thirty-eight against eighteen, which is not a stride,
	// it is an athlete wringing themselves out.
	let cYaw = pYaw + leadLag * mix(.15, mix(.21, .19, sprint), run) * separation - shift * .030 - bank * .20 * moving;
	// Counterbalance the alternating hip drop at the waist. Passing it into the chest
	// and adding another same-direction roll rocked the entire upper body each stride.
	// Turn banking and stationary weight shifts retain their own trunk response.
	let cRoll = pRoll - gaitRoll - shift * .112 - bank * .34;
	// The attack turns the trunk. A shield turns its back on the presser, so the body
	// is between him and the ball; a set closes the throwing shoulder on the Keep, which
	// is where a throw starts from; a receiver on his point squares up to the carrier he
	// is asking. The pelvis takes a share and the ribs the rest, as a look does.
	pYaw += shieldTurn * .40 * shieldTrunk + dutyTurn * .25 * presentingTrunk - .10 * carrySide(input.id) * cockTrunk;
	cYaw += shieldTurn * .95 * shieldTrunk + dutyTurn * .55 * presentingTrunk - .28 * carrySide(input.id) * cockTrunk;
	// The head keeps its own level; a trunk that leans does not drag the eyes down.
	// The head goes with it: a tired athlete's gaze drops off the play and onto the floor
	// a few metres ahead, which is the last thing a coach shouts about and the first thing
	// a crowd sees.
	let headLevel = mix(.45, .70, run), headTip = -mix(.02, .09, run) * moving - .055 * tired * moving,
		// A head that never moves is the tell of a mannequin. This is the small, slow look
		// a standing athlete makes; every action below claims the gaze outright instead.
		headTurn = Math.sin(clock * .31 * mix(.74, 1.28, traitOf(input.id, "glance")) + beat * 2.3) * .16 * life
			// An athlete looks into a turn before the body gets there. The head is the one
			// segment that leads the bank instead of answering it, and a body that banks
			// with the eyes still down the old heading reads as a car, not a runner.
			- bank * .62 * moving;
	// Where the eyes go, and how much of the head goes with them. Two weighted
	// targets rather than one, because a release moves the gaze off the ball and on
	// to the line of the throw, and interpolating the point instead of the look
	// would drag it through the athlete's own head, where the direction is
	// undefined and the neck snaps around.
	let gazes: [V, number][] = [];
	/** Whether a pose has taken the gaze outright. A carrier watches the ball in their own
	 * hands, a thrower watches the throw away, and a blocker watches the ball the engine
	 * ruled they touched: for those the play is not a fallback, it is a distraction. An
	 * anticipated contest is different -- the ball it is reaching for IS the play -- so it
	 * shares the look, and the two weights cross over rather than switching. */
	let claimed = false;
	/** How much of the gaze a receiver's own incoming ball has taken, before the catch
	 * claims it outright: the look hands over to the carry's rather than switching. */
	let watching = 0;

	const freePelvis = pelvis.clone(), frees = [pPitch, pYaw, pRoll, cPitch, cYaw, cRoll] as const;
	const freeHeadTurn = headTurn;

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
		// The crouch is on the gather too. Everything else the reach does was already
		// ramped in with it, and this was not, so the first frame of a floor gather
		// dropped the hips forty-four centimetres on its own.
		pelvis.y = mix(pelvis.y, mix(.545, .475, far) + lift, crouch * stooping);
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
			// It has to BE an arm's length: a ceiling written down as a number outlives
			// the arm it was measured against, and a trunk that stops folding a hand's
			// width short of the ball hands the ball to an arm that cannot reach it.
			if (!pass) want = Math.max(Math.min(Math.hypot(bu - Math.sin(hinge) * L, bv - Math.cos(hinge) * L), REACHABLE),
				.18 + inFace * .10);
			const k = (L * L + span * span - want * want) / (2 * L);
			// The fold that stands the chest `want` away from the ball. A ball below the
			// pelvis puts that angle near straight down, and atan2 wraps there: an athlete
			// whose hips slide over a ball on the floor had the solve cross from +pi to -pi
			// between two frames, and the clamp turned that into the trunk snapping from
			// its backstop to its front one in a single frame. The branch is picked by
			// which turn is nearest the fold already asked for, so the wrap costs nothing.
			let fold = Math.atan2(bu, bv) - Math.acos(M.clamp(span > 1e-6 ? k / span : 1, -1, 1));
			fold += Math.PI * 2 * Math.round((hinge - fold) / (Math.PI * 2));
			hinge = M.clamp(fold, -.52, 1.30);
			along = M.clamp(along + M.clamp(Math.hypot(bu - Math.sin(hinge) * L, bv - Math.cos(hinge) * L) - want, -.30, .30) * .85, -.34, .62);
		}
		pelvis.addScaledVector(toward, along * settling);
		// A ball parked against the face is turned off the cheek by the shoulders, which
		// costs one rotation, rather than by folding the whole trunk away from it.
		// The gait owns the trunk of a moving athlete. These used to be assigned
		// outright, so a carrier ran with a rigid torso -- no pelvic rotation and no
		// shoulder counter-rotation -- under legs that were still running. A ball now
		// claims only as much of the trunk as it needs, and less of it at speed.
		const claim = (1 - moving * .62) * settling;
		pPitch = mix(pPitch, hinge * .34, claim); pYaw += (ballYaw * .45 + inFace * .30) * claim; pRoll = mix(pRoll, 0, claim);
		cPitch = mix(cPitch, hinge, claim); cYaw += (ballYaw + inFace * .52) * claim; cRoll = mix(cRoll, 0, claim);
		headLevel = mix(headLevel, mix(.58, .80, crouch), claim); headTip = mix(headTip, 0, claim); headTurn = mix(headTurn, 0, claim);
		gazes = [[reach.clone(), .38 * claim]]; claimed = true;
		// A set shooter is not watching his hands: the ball is cocked where it will leave
		// from and his eyes are on the Window coming round. And a shielding carrier is
		// looking past the presser for the pass, not down at the ball he is protecting.
		const setLook = setAt ? cockTrunk : 0, shieldLook = input.lookAt ? shieldTrunk : 0;
		const carryLook = Math.max(0, 1 - setLook - shieldLook);
		gazes = [[reach.clone(), .38 * claim * carryLook]];
		if (setLook > 0) gazes.push([setAt!.clone().setY(1.5), .80 * setLook]);
		if (shieldLook > 0) gazes.push([input.lookAt!.clone(), .55 * shieldLook]);
		headLevel = headLevel * carryLook + .80 * setLook + .74 * shieldLook;
		headTip = mix(headTip, .04, setLook);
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
		const shooting = releaseAction === "shot";
		// A throw is thrown with the hand that was carrying, so the whole rotation
		// mirrors for a left-handed athlete instead of opening the wrong shoulder.
		const hand = Math.sign(carry?.side ?? 1) || carrySide(input.id);
		const drivePelvis = freePelvis.clone();
		// Enough knee to load the throw, not enough to read as sitting down.
		drivePelvis.y -= .020 * open + (.034 + .050 * rolling) * through;
		drivePelvis.addScaledVector(aimGround, .06 * through - .05 * open);
		pelvis.lerp(drivePelvis, launch);
		pPitch = mix(pPitch, .05 * open + .22 * through, launch);
		pYaw = mix(pYaw, aimTurn + (.26 * open + .20 * through) * hand, launch);
		pRoll = mix(pRoll, (-.04 * open + .06 * through) * hand, launch);
		// A shot finishes taller than a pass: the trunk extends up through the ball
		// rather than folding over it.
		// A jab is pushed with the trunk barely in it and a lob finishes taller still; a
		// roll folds the trunk forward over the hand that let the ball go.
		cPitch = mix(cPitch, -.12 * open + (shooting ? mix(mix(.24, .10, jabbing), .20, lobbing) : mix(.46, .62, rolling)) * through, launch);
		cYaw = mix(cYaw, aimTurn + (-.20 * open + .62 * through) * hand, launch);
		cRoll = mix(cRoll, (.20 * open - .12 * through) * hand, launch);
		// The eyes follow the arc: up after a lob, down after a roll.
		headLevel = mix(headLevel, .74, launch); headTip = mix(headTip, (.05 + .12 * lobbing - .40 * rolling) * through, launch); headTurn = mix(headTurn, 0, launch);
		// The eyes leave the ball for the line of the throw as the ball leaves the hand.
		// They start on the ball where it was carried, not on the engine's release point:
		// those are the same place only for an athlete standing still, and a head that
		// snaps between them at the release frame is a pose switch like any other.
		// Watching the ball away is part of the throw, so it ends with the throw: a head
		// still turned down the line when the engine hands the athlete back reads as a
		// different pose from the idle it is supposed to have returned to.
		const watching = .38 * (1 - moving * .62);
		// A roll is watched down to the floor ahead, where the athlete is about to go for it.
		const away = rolling ? releaseOrigin.clone().addScaledVector(aimGround, 1.4).setY(.1) : releaseOrigin.clone().addScaledVector(aimVec, 3);
		gazes = input.releaseStances ? gazes.map(([at, weight]) => [at, weight * (1 - launch) * (1 - recovery)])
			: [[(reach ?? releaseOrigin).clone(), watching * (1 - launch) * (1 - recovery)]];
		gazes.push([away, .38 * launch * (1 - recovery)]);
		// And the play comes back over the recovery. The engine hands the athlete back at
		// the end of the throw's window, and the look at the play below takes over on
		// that frame at full weight: the head snapped from watching the throw away to
		// watching the ball on the frame the word changed. The same look, at the same
		// weight, blended in over the recovery, so the frame after the window is the
		// frame before it.
		if (input.lookAt) {
			const near = M.smoothstep(Math.hypot(input.lookAt.x, input.lookAt.z), .35, 1.1);
			if (near > 1e-6) gazes.push([input.lookAt.clone(), mix(.82, .34, run) * near * recovery]);
		}
		claimed = true;
		// Recovery returns to the free pose without a pose switch at the boundary.
		pelvis.lerp(freePelvis, recovery);
		pPitch = mix(pPitch, frees[0], recovery); pYaw = mix(pYaw, frees[1], recovery); pRoll = mix(pRoll, frees[2], recovery);
		cPitch = mix(cPitch, frees[3], recovery); cYaw = mix(cYaw, frees[4], recovery); cRoll = mix(cRoll, frees[5], recovery);
		headLevel = mix(headLevel, mix(.45, .70, run), recovery); headTip = mix(headTip, -mix(.02, .09, run) * moving, recovery); headTurn = mix(headTurn, freeHeadTurn, recovery);
	}
	// A ruled block claims the gaze for the whole of the engine's window even on the
	// frames the arms have not moved yet, which is why this is keyed on the action as
	// well as on the curve: a blocker watches the ball they are contesting, and the play
	// is the fallback rather than an override.
	if (blocking || contesting > 1e-6) {
		// The engine gives a block .25 s. Every term has to be gone by then, or the
		// athlete is handed back mid-pose and snaps into the ready stance: the head
		// level in particular used to be set outright and never faded. And every term
		// has to arrive as well -- the crouch, the gaze and the arms are one movement,
		// so they are all on the one curve that is zero at both ends of the window.
		const load = contesting;
		// A snatch sits lower into it: a hand thrust into a lane is a lunge, not a raise.
		pelvis.y -= (.050 + .030 * snatch) * load; cPitch += (.06 + .03 * snatch) * load;
		headLevel = mix(headLevel, .70, load); headTip = mix(headTip, .16, load); headTurn = mix(headTurn, 0, load);
		// A block is a play on a particular ball. Turning the trunk into it and watching
		// it costs two rotations and is the difference between contesting a pass and
		// standing up with both arms in the air regardless of where the ball went.
		// A ruled block takes the gaze outright, off the ball the engine says it touched.
		// An anticipated contest does not: the ball it is reaching for is the play, the
		// play is already the fallback below, and two looks at the same ball crossing over
		// between them leaves the total weight dipping through the crossover -- which the
		// head reads as a check in the middle of a turn it is already making fast.
		if (blocking) { gazes = []; claimed = true; }
		if (input.contact) {
			const bearing = new V(input.contact.x, 0, input.contact.z);
			if (bearing.lengthSq() > 1e-4) {
				// Bounded: a ball already past the athlete is watched, not chased round. And
				// let go entirely at a half turn, where the bearing wraps: which way to turn
				// onto a ball square behind you is a coin toss, and a coin toss between two
				// frames is a chest flipping fourteen degrees each way at every frame, which
				// is what a ball crossing the athlete's own axis produced.
				const off = Math.atan2(-bearing.x, -bearing.z);
				// And further round for a ball arriving from behind the eyes: an
				// over-the-shoulder catch is taken with the trunk opened onto the ball and the
				// head turned to the neck's limit, which a front catch never needs.
				const turn = .9 + .55 * blind;
				// And not for a ball at the body: a chest catch has no bearing worth turning
				// onto, and a contact a hand's width off the axis swung the hips eight
				// degrees between two frames as the engine's point moved a few centimetres.
				const yaw = M.clamp(off, -turn, turn) * (1 - M.smoothstep(Math.abs(off), 1.9 + .5 * blind, 3.10)) * M.smoothstep(bearing.length(), .10, .30);
				pYaw += yaw * (.30 + .12 * blind) * load; cYaw += yaw * .55 * load;
			}
			if (claimed) gazes = [[input.contact.clone(), .55 * load]];
			else if (caught) {
				// A receiver watches his own ball in. The same look, at the same weight, that
				// the carry takes outright on the frame the engine rules the catch: keyed on
				// `claimed` alone it appeared on that frame at full weight, and a head that was
				// watching the play snapped down to the ball in its hands at two thousand
				// degrees a second. The play's look gives way to it by the same weight below.
				gazes.push([input.contact.clone(), .55 * load]);
				watching = load;
			}
		}
	}
	// The secure, the bobble and the spill: the trunk's share of each. The hands' share
	// is with the arms below, and the ball's is the engine's own gather.
	// (`headTip` is positive up: a block looks up at the ball overhead, a tired runner's
	// gaze drops.) The secure looks down into the hands, the bobble up at the popped ball,
	// the spill down after the one that got away.
	// The fold is larger than it looks: the ball drawn in to the chest also relaxes the
	// reach solver's own hinge, and this has to win over that to read as a give.
	if (securing > 1e-6) { cPitch += .15 * securing; pelvis.y -= .018 * securing; headTip = mix(headTip, -.12, securing); }
	if (juggling > 1e-6) { cPitch -= .045 * juggling; headTip = mix(headTip, .14, juggling); headLevel = mix(headLevel, .78, juggling); }
	if (spilling > 1e-6) {
		cPitch += .10 * spilling; pelvis.y -= .030 * spilling; headTip = mix(headTip, -.22, spilling);
		if (input.contact) gazes.push([input.contact.clone(), .70 * spilling]);
	}

	// Nothing nearer has claimed the gaze, so the athlete watches the play. Fourteen
	// bodies whose heads all point down their own heading is the difference between a
	// floor of athletes and a floor of markers, and it costs one clamped neck rotation.
	// A runner gives the ball less of their head than someone standing does: they have
	// somewhere to be, and the clamp in the look below turns the rest into a glance.
	if (!claimed && input.lookAt) {
		// A ball at the athlete's own feet has no bearing worth following: it sweeps the
		// whole compass in a frame as it goes past, and a clamped neck answers that by
		// flipping from one stop to the other. Below a third of a metre in plan the look
		// is simply let go, the same way the reach solver stops steering off a bearing it
		// can no longer resolve.
		const near = M.smoothstep(Math.hypot(input.lookAt.x, input.lookAt.z), .35, 1.1);
		if (near > 1e-6) {
			// More of the head than it used to be. The look reaches `weight` of the way to a
			// clamp at forty-six degrees, so at .55 a standing athlete gave a ball anywhere
			// on the floor twenty-five degrees of head -- which is not watching the play,
			// it is noticing it. A neck turns seventy or eighty; a standing athlete spends
			// most of that on the ball, and a runner still gives it much less, because they
			// have somewhere to be.
			// A runner takes a ball arriving over his shoulder with more of his head than a
			// runner gives the play, and a receiver whose own ball is arriving has already
			// handed most of the look to it above.
			gazes.push([input.lookAt.clone(), mix(mix(.82, .34, run), .90, blind * Math.min(1, contesting)) * near * (1 - watching)]);
			// And past what a neck covers, the shoulders go too. Nobody tracks a ball behind
			// their own shoulder with their neck alone: they open the chest onto it, and the
			// hips follow a little. It is the whole difference between an athlete watching a
			// play and an athlete facing away from one with their head turned, and it costs
			// two rotations. Only what the neck could not do, only for an athlete who is not
			// already going somewhere, and clamped: this is a look, not a turn.
			// Let go the same way at a half turn, and for the same reason. Which shoulder
			// to open onto something square behind you is a coin toss, and a coin toss
			// between two frames is a body spinning fifty degrees on the spot.
			const bearing = Math.atan2(-input.lookAt.x, -input.lookAt.z);
			const beyond = Math.sign(bearing) * Math.max(0, Math.abs(bearing) - NECK_TURN);
			// And only for a ball far enough away that its bearing is a bearing. Something
			// two metres off sweeps ten radians a second as it goes past, and shoulders that
			// followed that would spin: what the trunk is for here is a ball being tracked
			// ACROSS the floor, which is the far case by definition. Close in, the neck has
			// it and the body stays where it is.
			const open = M.clamp(beyond, -.85, .85) * near * (1 - moving * .78)
				* (1 - M.smoothstep(Math.abs(bearing), 1.9, 3.10))
				* M.smoothstep(Math.hypot(input.lookAt.x, input.lookAt.z), 1.4, 3.2);
			pYaw += open * .22; cYaw += open * .52;
		}
	}

	const pelvisQuat = orient(pPitch, pYaw, pRoll);
	// Reconcile the hips with the feet. A leg is a fixed length, so a pose that puts the
	// hips further from a foot than the leg can span is not a pose: something has to
	// give, and until now it was the foot -- the solver pulled the target in along the
	// leg, which moves a foot that is standing on the floor. A planted foot that slides
	// is the one artefact a gait cannot survive, and it fired on a fifth of the frames
	// of a run, because the height curves and the step planner were written against
	// each other rather than against the leg between them.
	//
	// What actually gives is the hips: an athlete who takes a long stride carries them
	// lower, which is why a sprinter sits and a walker does not. So the pelvis takes the
	// lowest height any leg can still reach its own foot from, and the foot stays where
	// the planner put it. `maxima` is a closed form -- the hip is a fixed offset off the
	// pelvis and only its height is free, so the reach is a circle in that one variable.
	// Only a planted foot buys this. A foot on the floor is the one thing in the pose
	// that is not free to move, while what it costs to reach a foot in the air is a
	// centimetre of swing height nobody can see -- so a swing foot rides up to the leg
	// in the solve below and asks nothing of the hips.
	//
	// And it is the same limit a swing leg gets, which is the whole point. Given one leg
	// length for a planted foot and a shorter one for a swinging foot, the frame between
	// them is a step: measured, a stance leg ran out to within two millimetres of locked
	// -- where the knee sits seven centimetres off the line between hip and ankle and a
	// millimetre of leg is three of knee -- and then the swing's own limit pulled it back
	// thirty-three millimetres on the next frame. The knee went forward sixty-five
	// millimetres and back thirty-three, which is a snap, and it was the largest
	// acceleration anywhere in the rig. One limit, approached from both sides.
	let drop = 0;
	for (let i = 0; i < 2; i++) {
		if (!contacts[i]) continue;
		const sign = i ? 1 : -1;
		const anchor = ankleTarget(feet[i]!, footPitch[i]!, footRoll[i]!).sub(axisOf(pelvisQuat, new V(sign * RIG.hipHalf, -.015, 0)));
		const flat = Math.hypot(anchor.x - pelvis.x, anchor.z - pelvis.z);
		// Further away in plan than the whole leg, and no height reaches it at all; the
		// square root runs out rather than the term disappearing, so the answer stays
		// continuous and the foot correction below takes what is left.
		const want = softCap(Math.hypot(flat, pelvis.y - anchor.y), SWING_REACH, SWING_BAND);
		const ceiling = anchor.y + Math.sqrt(Math.max(0, want * want - flat * flat));
		drop = Math.max(drop, Math.max(0, pelvis.y - ceiling));
	}
	// Bounded tightly. With the leg sized to the stride this is a centimetre or three on
	// the extremes of a planned walk and nothing at all in every other gait, and holding
	// it there is also what keeps it honest: the bound is the largest step a footfall can
	// put into the hips, and a body does not move its hips faster than this.
	pelvis.y -= softCap(drop, HIP_GIVE, HIP_GIVE * .5);
	const chestQuat = orient(cPitch, cYaw, cRoll);
	const chest = pelvis.clone().addScaledVector(axisOf(chestQuat, UP), RIG.torso);
	// A stabilised head: it keeps the chest's turn but gives back most of its lean.
	const headQuat = chestQuat.clone().slerp(orient(0, cYaw + headTurn, 0), headLevel);
	headQuat.multiply(new Q().setFromAxisAngle(new V(1, 0, 0), headTip));
	const head = new V();
	/** Where the skull sits, given where it is pointed: up the neck, not up the head. */
	const seat = () => head.copy(chest).addScaledVector(
		axisOf(chestQuat.clone().slerp(headQuat, NECK_FOLLOW), UP), RIG.headOffset);
	seat();
	for (const [gaze, weight] of gazes) {
		// Watch the ball, but within a neck's range: a deep fold puts the head past the
		// ball, and an unclamped look-at would spin it round to stare backwards.
		if (weight < 1e-6) continue;
		// A target on the athlete's own vertical axis has no bearing. The arctangent of
		// two numbers that are both nearly zero is not a direction, it is the noise
		// between them, and a ball passing overhead into a high gather spun the head at a
		// thousand degrees a second on its way through. Where there is no bearing to read
		// the head keeps the chest's, and the tip takes it up to the ball, which is what
		// looking straight up is.
		const to = gaze.clone().sub(head).applyQuaternion(chestQuat.clone().invert());
		// A bearing wraps at a half turn, and a clamped look answers that by flipping from
		// one stop to the other: a ball passing directly behind an athlete swung the head
		// ninety-two degrees between two frames. Which way to turn for something square
		// behind you is not a question with an answer, so the look is let go there and the
		// head comes back to centre, which is what losing sight of something looks like.
		const bearing = Math.atan2(-to.x, -to.z);
		const kept = 1 - M.smoothstep(Math.abs(bearing), 1.9, 3.10);
		const turn = M.clamp(bearing, -.80, .80) * kept * M.smoothstep(Math.hypot(to.x, to.z), .05, .18);
		const tip = M.clamp(Math.atan2(to.y, Math.hypot(to.x, to.z)), -.50, .45);
		// And a ball already at the face is not tracked by the neck. Close in, a hand's
		// width of ball travel is tens of degrees of elevation, and the head chased a high
		// gather through its own face at a thousand degrees a second on the way past. The
		// eyes do that part; a neck this close has nothing left to add.
		headQuat.slerp(chestQuat.clone().multiply(orient(-tip, turn, 0)),
			weight * M.smoothstep(to.length(), .20, .50));
		seat();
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
		// Two relaxed corrections preserve clearance without amplifying a small
		// change of ball position into a head whip during a moving handover.
		for (let pass = 0; pass < 2; pass++) {
			const crowding = HEAD_CLEARANCE - moved.distanceTo(reach);
			if (crowding <= 0) break;
			const from = moved.clone().sub(chest).normalize();
			// A ball on the head's own vertical line offers no direction to move away along:
			// the horizontal between them is two small numbers, and which side of the face
			// the head chose came out of the noise between them. A high gather brings the
			// ball down that line, and the head swung through a thousand degrees a second
			// picking sides as it came. There is one direction always available and always
			// right, and it is back: a head with a ball in its face pulls away from it
			// rather than deciding which cheek to offer.
			const away = moved.clone().sub(reach);
			away.addScaledVector(axisOf(chestQuat, new V(0, 0, 1)),
				(1 - M.smoothstep(Math.hypot(away.x, away.z), .05, .20)) * .34);
			away.y = Math.max(away.y, .05); away.normalize();
			clear.premultiply(new Q().setFromUnitVectors(from, from.clone().lerp(away, M.clamp(crowding * 4, 0, .55)).normalize()));
			moved.copy(chest).addScaledVector(axisOf(chestQuat.clone().slerp(clear, NECK_FOLLOW), UP), RIG.headOffset);
		}
		// And a neck is not a gimbal. The engine parks a held ball on the athlete's own
		// vertical axis at head height, which is inside the skull: the constraint above can
		// never satisfy itself there, so it saturates, and the head answered by swinging
		// through whatever angle repeated saturated corrections asked for -- a
		// thousand degrees a second on the way through a high gather. However crowded the
		// head is, the most it can do is turn as far as a neck turns.
		const spun = 2 * Math.acos(M.clamp(Math.abs(headQuat.dot(clear)), -1, 1));
		if (spun > NECK_RANGE) clear.copy(headQuat.clone().slerp(clear, NECK_RANGE / spun));
		headQuat.slerp(clear, shielding);
		seat();
	}

	// How much of a contest is still being held. Needed before the arms are built, because
	// the shoulder girdle has to know an arm is going overhead before it places the joint.
	const hips: V[] = [], knees: V[] = [], ankles: V[] = [], poles: V[] = [];
	const shoulders: V[] = [], elbows: V[] = [], hands: V[] = [], handTargets: V[] = [], handCurl: number[] = [], handRoll: number[] = [];
	for (let i = 0; i < 2; i++) {
		const sign = i ? 1 : -1;
		const hip = pelvis.clone().addScaledVector(axisOf(pelvisQuat, new V(sign * RIG.hipHalf, -.015, 0)), 1);
		const ankle = ankleTarget(feet[i]!, footPitch[i]!, footRoll[i]!);
		// A swing foot that the leg cannot reach is a swing foot that is too low. This is
		// what used to read as skating: the arch dropped the foot to the floor while it
		// was still reaching past its landing point and the hips were still at the top of
		// their flight, the leg could not span that, and the solver answered by hauling
		// the foot backwards through the air -- so the foot arrived under the body having
		// travelled the wrong way, on the frames the eye is most sure of what a stride
		// does. The height of a foot in the air is free; it rides up to the leg instead.
		// It is spread over the last `SWING_BAND` of the leg rather than applied at the
		// end of it. Written as a threshold, the fold arrived in the frame the leg ran
		// out: a fifth of every stride was spent pinned at exactly the leg's length --
		// where the knee's bend plane is decided by rounding and jitters -- and the frame
		// it engaged cost the foot seven metres a second of unplanned rise. Eased on, the
		// knee starts folding a few centimetres before it has to and never locks.
		const plan = ankle.clone().sub(hip), flat = Math.hypot(plan.x, plan.z);
		if (!contacts[i]) {
			// Which way the ankle has to move to shorten the leg: toward the hip's own
			// height, whichever side of it the foot is on. A leaping athlete's feet fold up
			// ABOVE the hips, and lifting those would be the correction running backwards.
			const side = plan.y < 0 ? -1 : 1;
			const want = softCap(plan.length(), SWING_REACH, SWING_BAND);
			// Bounded, and for the same reason the hips are: a foot the leg misses by an
			// arm's length is a target no swing height answers, and hoisting it to the hip
			// to satisfy the arithmetic would be a worse lie than the correction below.
			const asked = side * Math.sqrt(Math.max(0, want * want - flat * flat)) - plan.y;
			const rise = Math.sign(asked) * softCap(Math.abs(asked), SWING_RISE, SWING_RISE * .45);
			feet[i]!.y += rise; ankle.y += rise;
		}
		// The hips have taken every centimetre of the rest they can (see `ceiling`) and a
		// swing foot has come up to meet the leg, so what is left is a foot no height and
		// no lift can reach: an abrupt engine turn, not a stride. Correct it at the foot,
		// never by collapsing the torso or stretching a bone.
		const delta = ankle.clone().sub(hip);
		if (delta.length() > LEG_REACH) {
			const corrected = hip.clone().addScaledVector(delta.normalize(), LEG_REACH);
			feet[i]!.add(corrected.clone().sub(ankle));
			contacts[i] = contacts[i]! && feet[i]!.y < .0001;
			ankle.copy(corrected);
		}
		// The knee tracks the toe, so a turned-out stance splays the knee with it -- and
		// it tracks the foot outboard as well. A leg standing wide of its own hip on a
		// knee that still points straight ahead is knock-kneed exactly where the stance
		// is widest, which is the reversal of a slide, and that is where the two shins
		// used to meet.
		const standWide = M.clamp((ankle.x - hip.x) * sign / .26, 0, 1);
		const pole = FORWARD.clone().applyAxisAngle(UP, footYaw[i]!).add(new V(sign * (.05 + .30 * standWide), 0, 0));
		const [knee, solvedAnkle] = twoBone(hip, ankle, RIG.thigh, RIG.shin, pole);
		ankle.copy(solvedAnkle);
		hips.push(hip); knees.push(knee); ankles.push(ankle); poles.push(pole);

		// Arm swing opposes the same-side leg; the amplitudes are asymmetric because
		// a runner drives further behind the hip than in front of the chest.
		// Shoulder and elbow are separate curves. A single "reach further forward"
		// amplitude sends the hand above the shoulder; a runner instead keeps a short
		// forward swing with a folded elbow and a long, opened backswing past the hip.
		// Normalised against contact excursion, not the swing's Hermite overshoot: the
		// arm reaches full drive near the stride extremes and holds, as a runner's does.
		const stridewise = M.clamp(feet[i]!.dot(direction) / Math.max(.10, stride * duty / 2), -1, 1);
		// A slide does not pump its arms. The hands stay up and wide where they can play a
		// ball, the elbows stay off the ribs, and the drive all but goes: a defender
		// holding an angle is not being carried by their arms, and a run's antiphase swing
		// over a slide's legs is the loudest thing wrong with a run played sideways.
		// Not gated on how fast the athlete happens to be going. A defender who reverses a
		// slide passes through nought on the way, and keyed on the instantaneous speed the
		// guard came off and back on across that: a quarter of a metre of hand dropping and
		// returning in a tenth of a second, at the exact moment a defender is most engaged.
		// Whether this is a slide is a question about the GAIT, and `rig/motion.ts` settles
		// that already -- an athlete who is simply standing has no sideways travel to settle
		// from and reads zero here, as they always did.
		// And a standing defender carries them the same way. `stance` is the engine's own
		// word for it, so a marker who has arrived holds the guard the slide holds while
		// moving, and one who is still running to his man does not.
		const guard = Math.max(posture.sideways, .45 * posture.backward, stanceArm);
		// A tired athlete stops driving the arms first. It is the earliest thing to go and
		// the easiest to read at any distance a match is watched from, and it is the whole
		// swing that shrinks -- the shoulder, the elbow and the cross together -- rather
		// than the shoulder alone, so it is applied here and not to `swagger`.
		const drive = -stridewise * moving * mix(1, .18, guard) * mix(1, .66, tired);
		// The forearm trails the upper arm. An elbow that closes on the same frame the
		// shoulder swings makes the arm read as two welded sticks; a real elbow angle is
		// still catching up a twentieth of a cycle later. Same construction as the
		// shoulder girdle's delay above: the canonical lag, applied to the measured drive.
		const driveLag = drive + (driveAt(phase + i * .5 - mix(.03, .06, run)) - driveAt(phase + i * .5))
			* moving * mix(1, .18, guard) * mix(1, .66, tired);
		// Forward flexion and forward elbow flexion are both raised against the earlier
		// curves. With an eighteen-degree shoulder and a seventy-degree elbow the hand
		// swung half a metre out in front at navel height, which is a speed-walker. A
		// runner's forward hand rises to the chest and stays close; the reach behind the
		// hip -- which was already right -- is what carries the drive.
		const flex = (drive > 0 ? drive * mix(.30, mix(.55, .62, sprint), run) : drive * mix(.50, mix(.72, 1.00, sprint), run)) * swagger;
		// A running elbow is carried more tightly than this used to allow and moves less.
		// Measured, a four metre a second stride opened it to forty-two degrees of flexion
		// at the back of the swing, which is very nearly a straight arm; a distance runner
		// holds seventy there and about ninety at the front, and it is a SPRINT that swings
		// the elbow through a wide range -- fifty at the back and a hundred and ten in front,
		// which is where these already were. So the carriage is tighter and the swing about
		// it narrower, and both open out again with the pace.
		const bend = M.clamp((mix(.52, mix(.60, mix(1.35, 1.36, sprint), run), moving)
			+ mix(.24, mix(.25, .58, sprint), run) * Math.max(0, driveLag)
			- mix(.14, mix(.15, .45, sprint), run) * Math.max(0, -driveLag)) * elbowRoom, .10, 2.4);
		// The forward swing comes across the body and the backswing opens away from it.
		// Swung in the sagittal plane alone the forward hand finishes half a metre off the
		// athlete's own line, out where nothing it could do with it is: a runner's forward
		// hand arrives at the sternum, and the reason it does is that the arm adducts on
		// the way there. Zero at a standstill, and it goes with the drive, so it is the
		// same curve the rest of the swing is on rather than a second clock.
		const cross = (Math.max(0, driveLag) * mix(.07, mix(.16, .21, sprint), run)
			- Math.max(0, -driveLag) * mix(.02, .06, run)) * moving * mix(1, .10, guard);
		// A defender carries the hands up and in front where they can play a ball, not out
		// at the hips: the whole reason for not turning and running is being able to do
		// something about the ball, and hands by the pockets cannot.
		// A standing athlete carries the elbows clear of the ribs and the hands ahead of
		// the hip, or the forearms hang straight through the shorts. And a standing
		// ATHLETE stands ready: thirty degrees of elbow and the hands a little in front,
		// not the twenty degrees and hanging wrists of somebody queueing.
		// A leap takes both arms up with it: an athlete who left the floor with their hands
		// by their hips did not leave it on purpose. A block or a throw claims them below,
		// and this is what the rest of a leap does with them.
		// The shoulder is not a fixed point on the chest. A scapula slides on the ribs, so
		// an arm going overhead carries the whole girdle up and a little forward with it,
		// and a driving arm lifts it a few millimetres on every stride. Welded in place,
		// a raised arm reads as socketed into the trunk rather than reached with.
		// The girdle rides the breathing as well as the arm: a chest that fills lifts the
		// collarbones with it, and at pace that is most of what breathing looks like from
		// any distance a match is watched from.
		const raise = mix(0, .034, aloft) + contesting * .030
			+ Math.max(0, flex) * .022 + mix(0, .009, sprint) * moving + heave * .007 + .009 * tired * moving;
		const shoulder = chest.clone().addScaledVector(axisOf(chestQuat,
			new V(sign * (RIG.shoulderHalf + raise * .30), raise - RIG.shoulderDrop, -raise * .22)), 1);
		// An athlete leaves the floor with one arm ahead of the other -- the lead arm goes
		// up first and the other follows it -- and which one is the hand they carry with.
		//
		// The angle is measured from a hanging arm, so a hundred and eighty degrees is
		// straight up and ninety is straight out in front. A leap used to ask for
		// ninety-eight, which is not an athlete going up for a ball, it is an athlete
		// reaching for a door handle, and it is eight degrees above the horizontal that
		// the whole leap was built on.
		const leading = sign === carrySide(input.id);
		// Something in the arc of this arm's swing -- a neighbour's ribs, the coping, a
		// hand. The swing shortens and the arm comes in against the trunk by however
		// crowded the side is, and nothing else about the arm changes: a leap's arms
		// still go up, a guard's hands still come forward. Zero is the swing it was.
		const crowded = M.clamp(sign > 0 ? input.crowd?.right ?? 0 : input.crowd?.left ?? 0, 0, 1);
		// The set arms of a close-out and of the Warden on the axis: up and wide, where a
		// shot or a pass has to go through them. A closer raises the arm on the side the
		// ball is on higher than the other -- a hand between the ball and the Keep, not
		// two hands in the air -- and the Warden carries both lower and wider, because
		// what comes down the axis comes at the chest. Blended into the swing's own
		// parameters rather than solved separately, so the set arrives on the engagement
		// the way the guard does and there is no second solve to cross over from. A leap
		// keeps its own arms.
		const closeAt = stanceTarget("close");
		const nearSide = closeAt ? M.smoothstep(closeAt.x * sign, -.20, .20) : .5;
		const setFlex = mix(1.55 + .46 * nearSide, 1.25, guardArmShare), setAbduct = mix(.95 - .15 * nearSide, 1.15, guardArmShare), setBend = mix(.68, .58, guardArmShare);
		const setting = set * (1 - reachUp) * mix(1, .55, crowded);
		const swing = armSwing(sign, chestQuat, shoulder,
			// A guard's hands are never quite still: they drift a few degrees at the
			// athlete's own tempo, where the ball might come, the way the hips rock under
			// them. Both are on `alive`, so a runner's swing and a bystander's arms are not.
			mix(mix(flex + mix(.12, 0, moving), mix(.60, .80, armAt(marking)) + .05 * pulse * alive, guard) * mix(1, .55, crowded) + mix(0, leading ? 2.58 : 2.26, reachUp) + breath * .014, setFlex + .04 * pulse * alive, setting),
			mix(mix(mix(.205 * mix(.84, 1.18, carriage), mix(.165, .150, run), moving), .56 + .02 * pulse * alive, guard) * mix(1, .35, crowded) - cross - crowded * .08 + mix(0, .15, reachUp) + breath * .010, setAbduct, setting),
			mix(.05, .24, run), mix(mix(mix(bend, 1.30, guard), leading ? .30 : .46, reachUp), setBend, setting));
		let target = swing.hand, pole2 = swing.elbow.clone().sub(shoulder);
		// Which way is out, for the pole solver to lean on. See `poleToward`.
		const outboard = axisOf(chestQuat, new V(sign, 0, 0));
		// A runner's hands are not open and not clenched: they close a little as the pace
		// rises and the arms start to drive, and a guard's stay readier than either.
		let curl = mix(mix(mix(.38, .56, run), .26, guard), .08, set);
		// Turned in, so the palms face each other rather than the floor. A carry wants the
		// same thing -- a ball cradled at the chest or tucked at the ribs is held with the
		// palm inboard -- and it is only a contest and a throw that want the palm opened
		// out to where the ball is, which is what the two branches below undo it for.
		// A set hand is opened out to what it is playing, palm to the ball, the way a
		// contest opens it below; a guard's stays inboard.
		let roll = mix(-sign * mix(1.24, 1.42, run), -sign * .45, set);
		const grip = (ball: V, lift: number) => ball.clone().addScaledVector(axisOf(chestQuat, new V(sign * .082, lift, 0)), 1);
		// How much of a ball this arm has claimed, and the one quantity both the contest
		// and the carry have to agree on. An athlete catches with whichever hand the ball
		// came in on and carries on their own side, and those are often not the same arm:
		// keyed separately, the catching hand let go of the ball and the carrying hand
		// jumped onto it inside one frame, six hundred millimetres of it. A transfer is a
		// real movement and the gather is exactly long enough for one.
		//
		// Over a band rather than on the sign, because a ball on the athlete's own axis is
		// not on either side of them; and a ball straight down the middle is taken with
		// both, which is what two hands to a ball at the chest is.
		// Where a carrying elbow points: tucked in to the ribs as the cradle becomes a tuck,
		// and flared out and back for a ball the athlete has to reach down to. A cradle
		// points down, outboard and forward, which is very nearly where a reaching-down arm
		// points as well, and a pole along its own arm leaves `twoBone` almost nothing
		// perpendicular to bend on. Reaching down, an elbow goes OUT and BACK, which is both
		// what an arm does and a direction squarely across the one the arm is pointing.
		const low = M.smoothstep(shoulder.y - (reach?.y ?? shoulder.y), .30, .80);
		const cradleOf = (s: number, tuck: number) => axisOf(chestQuat, new V(
			s * mix(mix(.62, .34, tuck), 1, low),
			mix(mix(-.72, -.92, tuck), -.10, low),
			mix(mix(.42, .26, tuck), -.40, low)));
		const committed = input.contact ? Math.max(
			mix(.10, 1, M.smoothstep(input.contact.x * sign, -.14, .14)),
			1 - M.smoothstep(Math.abs(input.contact.x), .10, .40)) : 0;
		if (pressing > 1e-6 && pressAt) {
			// The press: the near hand goes for the ball, at the carrier's chest, and comes
			// back, and goes again. The engine charges a strip hazard every tick a defender
			// is inside a stride of the carrier, and the picture of that is a hand that
			// keeps arriving at the ball rather than one parked beside it. Which hand is
			// the one on the ball's side, and the carrying hand where the ball is straight
			// ahead; the other keeps the guard. Never at full stretch -- `reachToward` at
			// less than one is the poke short of the ball, which is what a strip attempt
			// that has not landed looks like -- and the jab is slow enough that the hand
			// never outruns the joint under it.
			const near = mix(leading ? 1 : 0, M.smoothstep(pressAt.x * sign, -.20, .20), M.smoothstep(Math.abs(pressAt.x), .05, .30));
			const ball = pressAt.clone().add(new V(0, 1.25, 0));
			const poke = shareAt(pressing, armAt) * near * mix(.30, .80, jab) * (1 - reachUp);
			target = reachToward(shoulder, target, ball, poke);
			pole2 = poleToward(target.clone().sub(shoulder), pole2, axisOf(chestQuat, new V(sign * .70, -.55, .10)), poke, outboard);
			curl = mix(curl, .04, poke); roll = mix(roll, -sign * .20, poke);
		}
		if (blocking || contesting > 1e-6) {
			// The same curve the rest of the contest is on: up over the first half of the
			// engine's quarter second and down over the second, and zero at both ends.
			const up = contesting;
			// A contest that is about to become a carry puts the elbow where the carry wants
			// it, not where a block would: two poles aimed at different places and blended
			// one after the other swing the elbow round the arm between them, and a folded
			// arm's elbow sits on a circle wide enough that a hand moving four millimetres
			// took it three hundred and fifty. Aimed at the same place, the two blends are
			// monotone and the elbow simply arrives.
			const raised = armSwing(sign, chestQuat, shoulder, 2.42, .58, -.30, .62);
			let lift = raised.hand, liftPole = raised.elbow.clone().sub(shoulder), reachedBy = up;
			if (input.contact) {
				// The near arm takes the ball and the far arm follows it in. `twoBone` clamps
				// the span, so an arm points at a ball it cannot reach rather than stretching
				// toward one -- and a ball already past the athlete pulls the hands after it
				// instead of leaving them planted overhead.
				//
				// Both arms go to the SAME place and differ in how far they get, rather than
				// each going somewhere of its own: a far arm parked in a raised guard has to
				// leave it again the moment the ball is caught, and it was leaving it into a
				// carry that was pulling it the other way -- four hundred millimetres of hand
				// in a frame, in the middle of a gather. `committed` is what the carry reads
				// too, so the two agree about which hand is on the ball.
				//
				// Beside the ball rather than through the middle of it, which is where a hand
				// goes and also where a carry puts it: a reach that aimed at the centre had
				// eight centimetres to travel sideways on the frame a catch landed.
				// And only as far round as a shoulder goes. A ball behind the athlete is a
				// ball the engine may still rule a touch on -- the resolver reads reach, not
				// facing -- and the arm was sent to it through the trunk: both hands folded
				// behind the back, palms up, holding a ball at the kidneys. An arm reaches a
				// little past the frontal plane and no further, so past that the ball's pull
				// on the hand gives way to the generic raise, on the ball's bearing in the
				// chest's own frame (which already carries the turn the trunk made toward it),
				// and the trunk and the eyes go on doing what they can.
				const local = input.contact.clone().sub(shoulder).applyQuaternion(chestQuat.clone().invert());
				const round = Math.atan2(Math.abs(local.x), -local.z);
				// The band starts well behind the frontal plane: a ball at a hundred and ten
				// degrees is caught with a turned trunk and a reach past the shoulder, which is
				// a thing a body does, and the gather that follows a catch goes to the ball
				// wherever the engine put it -- so a band that gave way there handed the
				// gather a hand half a metre from the ball on the frame it began.
				const front = 1 - M.smoothstep(round, 2.0, 2.6);
				const ball = grip(input.contact, -.015);
				lift = reachToward(shoulder, raised.hand, ball, front);
				const cradle = carry ? cradleOf(sign, carry.tuck) : axisOf(chestQuat, new V(sign * .78, -.52, .18));
				liftPole = liftPole.clone().lerp(cradle, front);
				// One hand. A ball at the stretch, or wide of the shoulders, is one hand's: the
				// far arm stays out where it was, for balance, and comes to the ball over the
				// gather once the near hand has it. Which is the near one is the ball's side,
				// and the carrying hand where the ball is on the axis.
				const nearSide = Math.abs(caught?.side ?? 0) > .15 ? Math.sign(caught!.side) : leading ? sign : -sign;
				const farArm = oneHand * (sign === nearSide ? 0 : 1) * (input.gather === undefined ? 1 : 1 - catching);
				reachedBy = up * mix(1, committed, front) * (1 - .80 * farArm);
			}
			target = reachToward(shoulder, target, lift, reachedBy);
			pole2 = poleToward(target.clone().sub(shoulder), pole2, liftPole, reachedBy, outboard);
			// A ball is contested with the fingers, not with two fists; a snatch spreads them.
			curl = mix(curl, .06 - .03 * snatch, up); roll = mix(roll, -sign * .22, up);
		}
		// The grab after a spilled ball: hands closing on air.
		if (spilling > 1e-6) curl = mix(curl, .35, spilling);
		if (showing > 1e-6 && showAt) {
			// Showing for the ball. Standing on his point a receiver brings both hands up in
			// front of the chest, open, to the carrier: a target, which is what a receiver
			// is. Running his route he puts the near hand up instead -- the one on the
			// carrier's side -- over the stride, and the other arm keeps the gait. The two
			// cross over on `receiverPace`, so a receiver slowing onto his point brings the
			// second hand up as the first comes down to meet it. A leap keeps its own arms.
			// Share by bearing, not centimetres: a distant carrier crossing the forward
			// axis must not whip the signal between arms over a tiny angular interval.
			const near = M.smootherstep(showDir.x * sign, -.55, .55);
			const shown = armSwing(sign, chestQuat, shoulder, .95, .12, .35, 1.50);
			const present = presenting * (1 - reachUp) * mix(1, .55, crowded);
			// And pulsing toward him a little: a receiver asking for the ball is not a
			// statue of one.
			target = reachToward(shoulder, target, shown.hand.clone().addScaledVector(showDir, .08 + .03 * pulse), present);
			pole2 = poleToward(target.clone().sub(shoulder), pole2, shown.elbow.clone().sub(shoulder), present, outboard);
			// A cutting receiver's raised hand pumps with the stride, on the breath the gait
			// is already locked to, rather than riding along overhead like a flag.
			const raised = armSwing(sign, chestQuat, shoulder, 2.35 + .10 * heave, .30, .15, .40 + .08 * heave);
			const signal = signalling * near * (1 - reachUp) * mix(1, .55, crowded);
			target = reachToward(shoulder, target, raised.hand, signal);
			pole2 = poleToward(target.clone().sub(shoulder), pole2, raised.elbow.clone().sub(shoulder), signal, outboard);
			// Open, palm to the carrier: a hand asking for a ball is not a fist.
			const asking = Math.max(present, signal);
			curl = mix(curl, .05, asking); roll = mix(roll, -sign * .40, asking);
		}
		const carriedArm = () => {
			let carryTarget = target.clone(), carryPole = pole2.clone(), carryCurl = curl, carryRoll = roll;
			if (reach && carry) {
				// One hand keeps the ball at every speed; the other lets go of it as the
				// athlete breaks into a run. Welding both hands to the possession point was
				// what left a carrier sprinting with no arm swing whatsoever -- .001 m of
				// hand travel over a full cycle at 7 m/s, against .908 m when running free.
				// The HAND and the ELBOW are on different clocks here, and have to be.
				//
				// `catching` starts at nothing, because a gather begins from the pose the
				// athlete was already in and for anyone who was not reaching that is the free
				// one. An athlete who WAS reaching had their hand on the ball on the frame
				// before, and `contest` is the mirror of `catching`, so their sum is exactly
				// one and the hand simply stays on the ball across the catch rather than
				// leaving it and coming back. Two partial blends -- part of the way to the
				// ball, then part of the way from there to the grip -- would leave it between
				// the two on every frame of the crossover instead.
				//
				// The elbow is the other way round. A catch is taken with the elbow up and
				// carried with it down, and that is a movement the gather has time for: on the
				// hand's clock it would flip forty centimetres on the frame the catch landed.
				// A hand that was already on the ball stays on it across the catch; one that was
				// not comes onto it over the gather, from wherever the reach had left it.
				// Which hand keeps it is the carry's side, which a shield moves across the body
				// as a continuous quantity: the ball crosses the chest on its way to the far
				// hip, and the hands hand it over as it goes.
				const own = M.smoothstep(sign * carry.side, -.5, .5);
				const arrived = mix(1 - carry.tuck, 1, own);
				// One hand: the far arm was kept out of the reach, and it comes onto the ball
				// over the gather rather than on the frame the catch is ruled.
				const nearSide = Math.abs(caught?.side ?? 0) > .15 ? Math.sign(caught!.side) : leading ? sign : -sign;
				const farHold = oneHand * (sign === nearSide ? 0 : 1) * (1 - catching);
				const holding = arrived * Math.min(1, catching + (input.contest ?? 0) * committed) * (1 - .80 * farHold);
				const cradle = cradleOf(sign, carry.tuck);
				// A juggled ball is chased from beneath: the hands go under the popped ball
				// rather than riding up on it, open, and close on it as it comes back down.
				const under = bobble > 1e-6 ? reach.clone().setY(reach.y - .70 * bobble) : reach;
				carryTarget = reachToward(shoulder, carryTarget, grip(under, -.015), holding);
				carryPole = poleToward(carryTarget.clone().sub(shoulder), carryPole, cradle, Math.max(holding, arrived * catching), outboard);
				// Only as far as a ball allows: a hand on a ball is a wide grip, not a fist.
				carryCurl = mix(carryCurl, .60, holding * carry.settle);
				carryCurl = mix(carryCurl, .12, juggling);
				// The shield's free arm: the one on the presser's side, bent and low across the
				// front, between him and the ball. Not a straight arm -- fending him off with
				// one is a foul (7.3) -- a guard: elbow in, forearm across the waist.
				const free = shieldArm * (1 - arrived) * carry.settle * (1 - reachUp);
				if (free > 1e-6) {
					// And never quite still: the guard arm works, a little, at the athlete's tempo.
					const guardArm = armSwing(sign, chestQuat, shoulder, .50 + .05 * pulse, .35, .70, 1.55 + .08 * pulse);
					carryTarget = reachToward(shoulder, carryTarget, guardArm.hand, free);
					carryPole = poleToward(carryTarget.clone().sub(shoulder), carryPole, guardArm.elbow.clone().sub(shoulder), free, outboard);
					carryCurl = mix(carryCurl, .30, free); carryRoll = mix(carryRoll, -sign * .90, free);
				}
			}
			return { target: carryTarget, pole: carryPole, curl: carryCurl, roll: carryRoll };
		};
		if (release) {
			const arrivedCarry = input.releaseStances ? carriedArm() : undefined;
			// The throwing hand starts on the engine's release point so the ball never
			// jumps, then rides the aim through the follow-through. Both arms are built on
			// the aim frame rather than on chest-local offsets: the throwing chest turns far
			// enough that an offset meant to put the free hand in front of the athlete ends
			// up behind them, which is where the free arm used to spend the whole throw.
			const shooting = releaseAction === "shot", throwing = sign === (Math.sign(carry?.side ?? 1) || carrySide(input.id));
			// Both hands start where the carry left them and leave from there. At pace
			// that is not the same place for both: the free arm was already running, so
			// starting it on the ball would jump it back onto a ball it had let go of.
			const holding = carry ? mix(1 - carry.tuck, 1, M.smoothstep(sign * carry.side, -.5, .5)) : throwing ? 1 : 0;
			// Every one of these is a hand going from one place to another about the same
			// shoulder, and every one of them can cross it: a release point on the
			// athlete's own axis at head height is directly above the joint, and the free
			// swing it comes from and returns to hangs directly below it.
			let from = reachToward(shoulder, target, grip(reach ?? releaseOrigin, -.015), holding);
			// The throwing hand goes beside the release point, not onto it. The engine's
			// release origin is a possession record on the athlete's own vertical axis at
			// hand height -- the same point `carry.ts` exists because a held ball cannot
			// sit on -- and it is exactly where the head is. A hand sent there takes the
			// forearm across the face, and pushing the HAND out of the skull is not enough
			// on its own: the arm behind it cuts the corner. A third of a metre to the throwing side
			// clears the forearm as well as the hand, for every athlete: at twenty
			// centimetres one build in sixty still put a forearm through its own skull. The ball is drawn where the hand is
			// over the launch window and is back on its own flight by the end of it, so it
			// never notices.
			from = reachToward(shoulder, from, throwing
				? releaseOrigin.clone().addScaledVector(aimSide, sign * .34).addScaledVector(aimGround, .05).add(new V(0, -.03, 0))
				: shoulder.clone().addScaledVector(freeGround, .28).addScaledVector(freeSide, sign * .10).add(new V(0, .10, 0)), launch);
			// A pass finishes across the body and DOWN. The engine's release point is at
			// 1.70 m, which is above the shoulder, so a third of a metre off it still
			// leaves the hand at collarbone height and the forearm lying flat across the
			// chest -- which is not a follow-through, it is a body being folded. A pass
			// finishes at the far hip; a shot is the one that holds the wrist up and over.
			// A shot goes up and out along its own line rather than across the body: taken
			// across, at a release point level with the head, the follow-through runs the
			// forearm straight through the skull -- four centimetres from its centre.
			// A jab stops short, at the chest it was pushed from; a lob goes on up and out
			// along the arc; and a roll goes down and forward, the hand finishing below the
			// hip where it let the ball go.
			const follow = throwing ? (rolling
				// Beside the hip, not across it: a bowl swings the arm down past the body
				// and forward, and a hand sent down the middle goes through the trunk that
				// is folding forward over it.
				? releaseOrigin.clone().addScaledVector(aimGround, .55).addScaledVector(aimSide, sign * .34).add(new V(0, -1.00, 0))
				: releaseOrigin.clone().addScaledVector(aimVec, shooting ? mix(mix(.58, .42, jabbing), .74, lobbing) : .70)
					.addScaledVector(aimSide, -sign * (shooting ? .03 : .16)).add(new V(0, shooting ? mix(mix(-.14, -.24, jabbing), .02, lobbing) : -.60, 0)))
				: shoulder.clone().addScaledVector(freeGround, -.06).addScaledVector(freeSide, sign * .22).add(new V(0, -.36, 0));
			// A throwing arm is straight a twentieth of a second after the ball has gone --
			// the extension is what threw it, and it does not stop at the release. Spread
			// over a third of a second, the hand instead spent the whole first fifth of one
			// folded at thirty centimetres from its own shoulder with the elbow out, which
			// is a body that has let go of a ball rather than one that has thrown it. Only
			// the throwing arm is in a hurry: the other one is falling to the hip, which is
			// a third of a second of arm however fast the ball went.
			// A throw the body could not turn onto is not whipped through: it is placed,
			// across the chest or over the shoulder, and the hand takes the long way round
			// with the shoulders still where the clamped turn left them. Hurrying that arc
			// is how a hand sent a hundred and forty degrees behind the athlete covered
			// two thirds of a metre in one frame.
			const placed = M.smoothstep(Math.abs(aimYaw), 1.15, 2.40);
			from = reachToward(shoulder, from, follow,
				M.smoothstep(age, 0, throwing ? mix(.19, .34, placed) : .28));
			target = reachToward(shoulder, from, target, recovery);
			// The throwing hand has the ball right up to the release and opens through the
			// follow-through; the free hand never had it, so it keeps the carriage it had.
			if (throwing) {
				// And gives them back. The trunk, the hips and both hand positions all unwind
				// onto the free pose over `recovery`, and the grip did not: it held the throw's
				// open palm to the last frame of the engine's window and then snapped
				// fifty-four degrees back onto the idle carriage on the frame after it.
				// And starts as the carry's grip. The hand on the release frame is the hand
				// that was carrying the ball a frame before -- the same wide grip, the same
				// palm-inboard roll -- and opens from there. It used to start at a fist and
				// a different roll: eleven degrees of wrist between two frames, on every throw.
				const gripping = holding * (1 - recovery);
				curl = mix(curl, mix(.60, .22, M.smoothstep(age, 0, .15)), gripping);
				roll = mix(roll, -sign * mix(mix(1.24, 1.42, run), .30, M.smoothstep(age, 0, .18)), gripping);
			} else {
				// The free hand had the ball too, in a two-handed carry, and lets go of its
				// grip over the launch rather than on the release frame.
				curl = mix(curl, .60, holding * (1 - launch));
			}
			// The throwing elbow starts high and outboard of the aim and drops through it.
			// Each arm's pole in its own frame: the throwing one on the bearing the ball
			// left along, the free one on the turn the body actually took.
			// The free arm's own pole used to point outboard, forward and a little down --
			// which is very nearly along the arm itself, because that is where the hand is
			// going. A pole parallel to the arm is a pole the solver has almost nothing
			// perpendicular of to use, so the elbow's azimuth came out of the rounding: an
			// upper arm abducted ninety degrees and held level with the shoulder, all the
			// way through the throw. A guide arm drops its elbow and trails it.
			const throwPole = (throwing ? aimSide : freeSide).clone().multiplyScalar(sign * (throwing ? .78 : .42))
				.addScaledVector(throwing ? aimGround : freeGround, throwing ? -.35 : -.34)
				// And it finishes pointing down. A pole that only levels off leaves the elbow
				// above an arm that has crossed the chest, because outboard of a line that
				// crosses the body is up: a follow-through with the elbow at the shoulder
				// and the forearm flat across the collarbones, which is not a throw.
				.add(new V(0, throwing ? mix(.45, -.48, M.smoothstep(age, .02, .26)) : -.86, 0));
			// The throwing elbow starts where the carry had it. A carried elbow points down
			// and in; the throw's pole points up and out; and the throw used to begin on its
			// own pole, so the elbow flipped a third of a metre on the release frame, on
			// every throw, out of every carry. It leaves the carry's pole over the launch.
			const fromPole = throwing && carry ? cradleOf(sign, carry.tuck).lerp(throwPole, launch) : throwPole;
			pole2 = poleToward(target.clone().sub(shoulder), fromPole, pole2, Math.max(recovery, 1 - holding), outboard);

			if (arrivedCarry) {
				// Seed the launch with both hands as they actually arrived, including a
				// shielding free arm or a handover still shared between the hands.
				target = reachToward(shoulder, arrivedCarry.target, target, launch);
				pole2 = poleToward(target.clone().sub(shoulder), arrivedCarry.pole, pole2, launch, outboard);
				curl = mix(arrivedCarry.curl, curl, launch); roll = mix(arrivedCarry.roll, roll, launch);
			}
		} else if (reach && carry) {
			const heldArm = carriedArm();
			target = heldArm.target; pole2 = heldArm.pole; curl = heldArm.curl; roll = heldArm.roll;
		}
		// Out of the head, radially, and over a band rather than at a hard edge: a clamp
		// that bites on one frame and lets go on the next is a hand that flinches.
		const clear = target.clone().sub(head);
		const gap = clear.length();
		if (gap < HAND_CLEARANCE + .06) target = head.clone().addScaledVector(
			gap > 1e-4 ? clear.divideScalar(gap) : axisOf(chestQuat, FORWARD),
			mix(HAND_CLEARANCE, gap, smooth(M.clamp((gap - HAND_CLEARANCE) / .06, 0, 1))));
		// And never at full stretch. A straight arm puts the elbow ON the line between
		// shoulder and hand, where the direction it leaves that line in is not a
		// direction at all: measured, a floor gather held the arm dead straight -- two
		// millimetres of elbow off the line -- for the whole first half of the engine's
		// quarter second, and on the frame it began to bend the elbow left in whichever
		// direction the pole happened to point, eighty-one millimetres in one frame, on a
		// hand that was moving perfectly smoothly. An arm at full reach keeps a few
		// degrees of elbow anyway; a locked one is hyperextension. Nine millimetres of
		// hand buys five centimetres of elbow offset, which is enough to decide a plane.
		// Crowded, the arm comes in against the trunk: the hand target and the elbow's
		// pole both move inboard, so the whole arm folds in rather than the hand alone
		// turning on an elbow still out where the neighbour is. Untouched at zero.
		if (crowded > 0) {
			target = target.clone().addScaledVector(outboard, -crowded * .12);
			pole2 = pole2.clone().addScaledVector(outboard, -crowded * .45);
		}
		const span = target.distanceTo(shoulder);
		if (span > ARM_REACH - ARM_BAND) target = shoulder.clone().addScaledVector(
			target.clone().sub(shoulder).divideScalar(Math.max(span, 1e-9)), softCap(span, ARM_REACH, ARM_BAND));
		const [elbow, hand] = twoBone(shoulder, target, RIG.upperArm, RIG.forearm,
			stablePole(target.clone().sub(shoulder), pole2, outboard));
		shoulders.push(shoulder); elbows.push(elbow); hands.push(hand); handTargets.push(target);
		handCurl.push(M.clamp(curl, 0, 1)); handRoll.push(roll);
	}
	// A swing leg goes around the standing one rather than through it. A step is planned
	// in plan view and the path to it is a straight line there; in a turn its two ends sit
	// on opposite sides of the body, so that line runs through the leg standing between
	// them, and a hard cut passed two shins within two centimetres of each other. It is
	// corrected at the foot, which is where every other leg correction is made, and only
	// ever on a foot already in the air. Both ends of a step are planned clear of the
	// other foot, so what this adds is a bow in the middle of the swing and nothing at
	// either end of it. Twice, because moving one leg can bring it nearer the other.
	for (let pass = 0; pass < 2; pass++) for (let i = 0; i < 2; i++) {
		if (contacts[i]) continue;
		const hit = nearest(knees[i]!, ankles[i]!, knees[1 - i]!, ankles[1 - i]!);
		if (hit.gap >= LEG_ROOM) continue;
		// The direction is the leg's own outboard axis and not the line between the two
		// nearest points: that line swings through a half-turn as one leg passes the other,
		// and a correction that follows it hands the foot a twenty-two metre a second
		// reversal in the middle of the stride it was supposed to be tidying. A swing leg
		// too close to the standing one is a leg that has come too far inboard, and out is
		// where the room is. How much of it applies fades with how much of the separation
		// that direction actually buys, so the correction leaves smoothly rather than being
		// switched off. Height is the gait's to own -- a swing foot's arc is the readable
		// part of a stride -- so this is a correction in plan alone.
		const away = axisOf(pelvisQuat, new V(i ? 1 : -1, 0, 0)); away.y = 0;
		if (away.lengthSq() < 1e-8) continue;
		away.normalize();
		const helps = Math.max(0, away.dot(hit.away) / Math.max(hit.gap, 1e-6));
		if (helps < 1e-4) continue;
		away.multiplyScalar((LEG_ROOM - hit.gap) * helps);
		feet[i]!.add(away);
		const hip = hips[i]!, ankle = ankleTarget(feet[i]!, footPitch[i]!, footRoll[i]!);
		const delta = ankle.clone().sub(hip);
		if (delta.length() > LEG_REACH) ankle.copy(hip.clone().addScaledVector(delta.normalize(), LEG_REACH));
		const [knee, solved] = twoBone(hip, ankle, RIG.thigh, RIG.shin, poles[i]!);
		knees[i]!.copy(knee); ankles[i]!.copy(solved);
	}
	// Cloth trails the body through the air and swings against a change of direction, and
	// the second of those is the one the eye reads: a hem that answers a cut is most of
	// what separates a kit from a paint job. Both are bounded -- a shirt is a shirt, not
	// a cape -- and both are zero at a standstill.
	const drape = direction.clone().multiplyScalar(-.0052 * input.speed)
		.addScaledVector(accel, -.0028).addScaledVector(UP, -.004 * moving);
	if (drape.lengthSq() > .030 * .030) drape.setLength(.030);

	return { pelvis, chest, head, hips, knees, ankles, feet, drape, shoulders, elbows, hands, handTargets, handCurl, handRoll, contacts, footPitch, footYaw, footRoll, phase, pelvisQuat, chestQuat, headQuat,
		carry: reach ?? null, ballShift: reach && held ? reach.clone().sub(held) : null };
}

/** How much of the trunk's bend and of its twist has been spent by height `t`.
 *
 * Flexion and side-bend are mostly lumbar and axial rotation mostly thoracic, so the
 * two are not one curve up the spine: a runner's counter-rotation happens almost
 * entirely in the ribs, while a thrower folds at the waist. Spending both evenly is
 * what makes a bending trunk read as a hosepipe. */
const BEND_ALONG = (t: number) => t ** .70, TWIST_ALONG = (t: number) => t ** 1.55;
const IDENTITY = new Q();

/** The trunk's path from the pelvis to the chest, sampled at any height.
 *
 * The trunk used to be a rigid rod and nothing else. The chest's orientation was
 * applied at the pelvis, so a sprinter's thirteen degrees of counter-rotation twisted
 * the waistband rather than the ribs; and because the shorts were oriented by the
 * pelvis and the jersey by the chest about that one shared origin, the two
 * cross-sections sheared apart at the seam and the waist opened up.
 *
 * The chord is untouched -- the chest is exactly where the rod put it, so no shoulder,
 * arm or head term moves -- and what this adds is the path between the two ends: a
 * cubic Hermite whose end tangents are the two segments' own up axes, so the curve
 * leaves the pelvis along the pelvis and arrives at the chest along the chest, and the
 * surface stays tangent to both instead of creasing at either.
 *
 * Held as an object rather than a function because the swing/twist split costs more
 * than the sample does, and every ring of a trunk shares one: fourteen athletes with a
 * dozen rings apiece would otherwise decompose the same rotation three hundred times a
 * frame, and allocate four quaternions each time it did. */
export class SpineCurve {
	private readonly pelvis = new V();
	private readonly chest = new V();
	private readonly rise = new V();
	private readonly top = new V();
	private readonly base = new Q();
	private readonly swing = new Q();
	private readonly twist = new Q();
	private readonly bend = new Q();
	private readonly turn = new Q();
	from(pose: Pose): this {
		this.pelvis.copy(pose.pelvis); this.chest.copy(pose.chest);
		this.base.copy(pose.pelvisQuat);
		this.rise.set(0, 1, 0).applyQuaternion(pose.pelvisQuat);
		this.top.set(0, 1, 0).applyQuaternion(pose.chestQuat);
		// Swing/twist about the pelvis' own up axis, so the two halves of the trunk's
		// rotation can be spent up the spine on their own curves.
		const relative = this.base.clone().invert().multiply(pose.chestQuat);
		const along = UP.dot(new V(relative.x, relative.y, relative.z));
		this.twist.set(0, along, 0, relative.w);
		this.twist.lengthSq() < 1e-12 ? this.twist.set(0, 0, 0, 1) : this.twist.normalize();
		this.swing.copy(relative).multiply(this.twist.clone().invert());
		return this;
	}
	/** `height` is metres above the pelvis: 0 at the pelvis, `RIG.torso` at the chest,
	 * negative below the waistband, where the trunk simply continues along the pelvis. */
	at(height: number, point: V, quat: Q): void {
		const t = height / RIG.torso;
		if (t <= 0) { point.copy(this.pelvis).addScaledVector(this.rise, height); quat.copy(this.base); return; }
		if (t >= 1) { point.copy(this.chest).addScaledVector(this.top, height - RIG.torso); quat.copy(this.base).multiply(this.swing).multiply(this.twist); return; }
		quat.copy(this.base)
			.multiply(this.bend.copy(IDENTITY).slerp(this.swing, BEND_ALONG(t)))
			.multiply(this.turn.copy(IDENTITY).slerp(this.twist, TWIST_ALONG(t)));
		const t2 = t * t, t3 = t2 * t;
		point.copy(this.pelvis).multiplyScalar(2 * t3 - 3 * t2 + 1)
			.addScaledVector(this.rise, (t3 - 2 * t2 + t) * RIG.torso)
			.addScaledVector(this.chest, -2 * t3 + 3 * t2)
			.addScaledVector(this.top, (t3 - t2) * RIG.torso);
	}
}
/** One sample, for callers who want a height rather than a whole trunk. `t` is in torso
 * lengths, as the tests and the profiles read more clearly in fractions of a trunk. */
export const spineFrame = (pose: Pose, t: number) => {
	const point = new V(), quat = new Q();
	new SpineCurve().from(pose).at(t * RIG.torso, point, quat);
	return { point, quat };
};
