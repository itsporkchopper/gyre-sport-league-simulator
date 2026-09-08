/** What a body yields to: neighbours, the coping and the line of the ball.
 *
 * The engine keeps athletes apart as 0.68 m discs and never lets them touch, which is
 * the right law for a resolver and left the picture with arms swinging through the
 * ribs of a marker standing exactly where the engine said he could. The rig had no
 * idea anything was there. A defender on the Verge swung an elbow through the coping
 * for the same reason, and an athlete the engine ruled had missed a ball was drawn
 * with the ball going through their chest, because a miss is a hand that did not get
 * there and a chest is not a thing the engine models.
 *
 * This reads the snapshot and says, for one athlete, how crowded each side is and
 * which way the trunk should give. It moves nothing the engine owns: the ball stays
 * on its trajectory, the feet stay where the planner put them, and no contact is
 * claimed. An athlete the engine says does not touch the ball is drawn getting out
 * of the way of it, which is what a body that is not going to catch a ball does.
 * Pure in its inputs, so the live feed and the replay inset agree frame for frame.
 */
import { Vector3 } from "three";
import { PITCH_RADIUS_M } from "../../../src/geometry/constants";
import { sampleTrajectory } from "../../../src/engine/positional/ballMotion";
import type { MatchSnapshot } from "../match";
import { SHOULDER_HALF } from "./bodies";
import { AVOID_AHEAD, AVOID_MARGIN, AVOID_RECOVER, BALL_RADIUS, CROWD_CONTACT, CROWD_RANGE } from "./constants";

type Player = MatchSnapshot["players"][number];

export interface CrowdInput { left: number; right: number; yield: Vector3 }
export const emptyCrowd = (): CrowdInput => ({ left: 0, right: 0, yield: new Vector3() });

/** The trunk the ball is tested against, in the engine's own frame: a vertical capsule
 * from the hip to the collarbone and a head above it, at the athlete's published
 * position. The solved pose sways a little either side of this, and the margin covers
 * it; reading the pose itself would make the frame depend on the previous one. */
const TRUNK_LOW = .90, TRUNK_HIGH = 1.50, TRUNK_R = .19, HEAD_HEIGHT = 1.72, HEAD_R = .10;
/** How hard the trunk leans off a neighbour at contact, m of chest, and how much
 * closing adds to it. */
const LEAN_STILL = .03, LEAN_CLOSING = .03;
/** The most the trunk is ever asked to give, m. */
const MAX_YIELD = .12;
const STEP = .01;
/** How long the trunk takes to start moving once the engine says the athlete has read
 * the ball, s: the same order as a hand's own travel in `rig/contest.ts`. */
const REACT_RISE = .12;

const smooth = (x: number) => { const u = Math.max(0, Math.min(1, x)); return u * u * (3 - 2 * u); };
const local = new Vector3();

/** Rotate an engine-frame offset (dx, dy) into the athlete's own frame, viewer axes. */
const toLocal = (dx: number, dy: number, facingDeg: number, out: Vector3): Vector3 => {
	const a = facingDeg * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
	// Viewer axes first (x, -y), then the inverse of the root's own turn.
	const x = dx, z = -dy;
	return out.set(x * c + z * s, 0, -x * s + z * c);
};

const crowdSides = (out: CrowdInput, dir: Vector3, c: number): void => {
	const len = dir.length();
	const across = len > 1e-9 ? dir.x / len : 0;
	out.right += c * (.5 + .5 * across); out.left += c * (.5 - .5 * across);
};

export const crowdOf = (me: Player, others: readonly Player[], ball: MatchSnapshot["ball"], flightTime: number, out: CrowdInput): CrowdInput => {
	out.left = 0; out.right = 0; out.yield.set(0, 0, 0);
	if (!Number.isFinite(me.pos.x) || !Number.isFinite(me.pos.y)) return out;
	for (const other of others) {
		if (other.id === me.id || !other.visible || !other.onPitch) continue;
		const dx = other.pos.x - me.pos.x, dy = other.pos.y - me.pos.y, d = Math.hypot(dx, dy);
		if (!(d < CROWD_RANGE) || d < 1e-6) continue;
		const c = smooth((CROWD_RANGE - d) / (CROWD_RANGE - CROWD_CONTACT));
		toLocal(dx, dy, me.facing, local);
		crowdSides(out, local, c);
		// Closing speed along the line between them, positive when it is shrinking.
		const closing = -((other.vel.x - me.vel.x) * dx + (other.vel.y - me.vel.y) * dy) / d;
		const lean = c * (LEAN_STILL + LEAN_CLOSING * smooth(closing / 2));
		out.yield.addScaledVector(local.normalize(), -lean);
	}
	// The coping. Its crowding band is a shoulder's half-width: a Verge player leans on it.
	const r = Math.hypot(me.pos.x, me.pos.y), gap = PITCH_RADIUS_M - r;
	if (gap < CROWD_RANGE && r > 1e-6) {
		const c = smooth((CROWD_RANGE - gap) / (CROWD_RANGE - SHOULDER_HALF));
		crowdSides(out, toLocal(me.pos.x / r, me.pos.y / r, me.facing, local), c);
	}
	avoid(me, ball, flightTime, out);
	out.left = Math.min(1, out.left); out.right = Math.min(1, out.right);
	const len = out.yield.length();
	if (!Number.isFinite(len)) out.yield.set(0, 0, 0); else if (len > MAX_YIELD) out.yield.multiplyScalar(MAX_YIELD / len);
	return out;
};

/** The trunk off the line of a ball on its way through it. Gated exactly as the
 * contest reach is (`athlete.ts`): not for the carrier, the thrower, an athlete off
 * the floor or in a procedure, and not before the engine's own reaction instant. */
const avoid = (me: Player, ball: MatchSnapshot["ball"], now: number, out: CrowdInput): void => {
	const flight = ball.flight, trajectory = flight?.trajectory;
	if (!flight || !trajectory?.length) return;
	if (ball.carrier === me.id || flight.by === me.id || me.action === "off" || me.action === "procedure") return;
	const reads = flight.hands?.[me.id];
	if (reads === undefined || !(now >= reads)) return;
	const end = trajectory[trajectory.length - 1]!.endT;
	const from = Math.max(trajectory[0]!.startT, now - AVOID_RECOVER), to = Math.min(end, now + AVOID_AHEAD);
	if (!(to >= from)) return;
	// The closest the ball comes to the trunk and to the head inside the window.
	let bestT = from, best = Number.POSITIVE_INFINITY, bx = 0, by = 0, bz = 0;
	for (let t = from; t <= to + 1e-9; t += STEP) {
		const s = sampleTrajectory(trajectory, Math.min(t, to));
		const dx = s.pos.x - me.pos.x, dy = s.pos.y - me.pos.y, plan = Math.hypot(dx, dy);
		const h = s.height - me.lift;
		const trunk = Math.hypot(plan, Math.max(0, TRUNK_LOW - h, h - TRUNK_HIGH)) - TRUNK_R;
		const head = Math.hypot(plan, h - HEAD_HEIGHT) - HEAD_R;
		const d = Math.min(trunk, head);
		if (d < best) { best = d; bestT = t; bx = dx; by = dy; bz = h; }
	}
	const clear = BALL_RADIUS + AVOID_MARGIN;
	if (!(best < clear)) return;
	// Coming: rise over the approach. Gone: recover. Both are 1 at the closest instant.
	// And nothing at all on the reaction instant itself: a body starts from zero there.
	const ramp = (bestT >= now ? smooth(1 - (bestT - now) / AVOID_AHEAD) : 1 - smooth((now - bestT) / AVOID_RECOVER))
		* smooth((now - reads) / REACT_RISE);
	if (ramp <= 0) return;
	// Away from the ball in plan; a ball dead on the axis goes forward to backward.
	const plan = Math.hypot(bx, by);
	const ax = plan > 1e-6 ? -bx / plan : 0, ay = plan > 1e-6 ? -by / plan : -1;
	void bz;
	const give = Math.min(MAX_YIELD, clear - best) * ramp;
	out.yield.add(toLocal(ax, ay, me.facing, local).multiplyScalar(give));
};
