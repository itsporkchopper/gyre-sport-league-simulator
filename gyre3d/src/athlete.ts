import * as T from "three";
import { label, mesh } from "./arena";
import { toWorld } from "./playback";
import { catchRead, contestOf } from "./rig/contest";
import type { MatchSnapshot } from "./match";
import type { MotionSample } from "./rig/motion";
import { localStances } from "./rig/stance";
import { localActions } from "./rig/actions";
import { PlayerModel } from "./rig/model";
import type { Squad } from "./rig/squad";
import type { Kit } from "./kit";
import type { CrowdInput } from "./soft/crowd";
import type { SoftBody, SoftFrame } from "./soft/world";

/**
 * The layer the athletes' picking proxies live on. The body itself is drawn by the
 * squad's shared meshes, which hang off the scene and not off the athlete, so a click
 * has nothing under the athlete's root to hit; the proxy is a capsule the camera never
 * renders -- no camera looks at this layer -- and the raycaster looks only at it.
 */
export const PICK_LAYER = 1;

export class Athlete implements SoftBody {
 root = new T.Group();
 readonly model: PlayerModel;
 private number: T.Sprite;
 private marker: T.Mesh;
 /** World-space offset from the engine's ball point to where this athlete holds it. */
 ballShift: T.Vector3 | null = null;
 /** The body as `soft/world.ts` sees it: where the root is, which way it turns, the
  * pose it solved, and the soft pass it takes after every athlete has posed. */
 get position(): T.Vector3 { return this.root.position; }
 get yaw(): number { return this.root.rotation.y; }
 get visible(): boolean { return this.root.visible; }
 get pose() { return this.model.pose; }
 deform(soft: SoftFrame) { this.model.deform(soft); }
 constructor(readonly id: string, kit: Kit, number: number, squad?: Squad) {
  this.model = new PlayerModel(kit, number, squad); this.root.add(this.model.root);
  const proxy = new T.Mesh(new T.CylinderGeometry(.42, .42, 2.0, 8), new T.MeshBasicMaterial());
  proxy.position.y = 1; proxy.layers.set(PICK_LAYER); this.root.add(proxy);
  // The floating number is the club's, not the side's: two salmon-and-blue sprites
  // told a viewer which end the athlete defended and nothing about who they play for.
  this.number = label(String(number), kit.label, .95); this.number.position.y = 2.22; this.root.add(this.number);
  this.marker = mesh(new T.RingGeometry(.38, .44, 40), new T.MeshBasicMaterial({ color: 0xffe49d, side: T.DoubleSide }), this.root, [0, .04, 0]); this.marker.rotation.x = -Math.PI / 2;
  this.root.userData.playerId = id;
 }
 update(p: MatchSnapshot["players"][number], snapshot: MatchSnapshot & { motion?: MotionSample }, selected: boolean, numbers: boolean, crowd?: CrowdInput) {
  this.root.visible = p.visible;
  // A hidden subtree still has every matrix in it recomputed by the scene each render;
  // forty pieces of an athlete nobody can see, twice a frame with the inset open.
  this.root.matrixWorldAutoUpdate = p.visible;
  // An athlete on the bench is not drawn, so nothing is solved for one: the pose is a
  // closed-form reading of the frame and the soft pass skips hidden bodies, so the
  // first frame back on the floor is solved whole, with nothing to catch up on.
  if (!p.visible) { this.ballShift = null; this.model.collapse(); return; }
  const motion = snapshot.motion?.[p.id];
  const facing = motion?.facing ?? p.facing;
  this.root.position.set(...toWorld(p.pos, 0)); this.root.rotation.y = -facing * Math.PI / 180;
  this.number.visible = numbers || selected; this.marker.visible = selected;
  const inverse = new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 1, 0), facing * Math.PI / 180);
  const ball = snapshot.ball.carrier === p.id && snapshot.ball.pos ? new T.Vector3(...toWorld(snapshot.ball.pos, snapshot.ball.height)).sub(this.root.position).applyQuaternion(inverse) : undefined;
  const gather = snapshot.ball.gather;
  const flight = snapshot.ball.flight;
  const flightTime = flight?.timeBase === "elapsed" ? snapshot.elapsedSec : snapshot.t;
  const released = flight?.by === p.id;
  const firstLeg = flight?.trajectory?.[0];
  const releaseOrigin = released && firstLeg ? new T.Vector3(...toWorld(firstLeg.from, firstLeg.startHeight)).sub(this.root.position).applyQuaternion(inverse) : undefined;
  const releaseDirection = released && firstLeg ? new T.Vector3(firstLeg.to.x-firstLeg.from.x, firstLeg.endHeight-firstLeg.startHeight, -(firstLeg.to.y-firstLeg.from.y)).applyQuaternion(inverse).normalize() : undefined;
  // How far the release travels in plan, off the same published leg: a four-metre jab
  // and a thirteen-metre lob are one word, and this is what tells them apart.
  const releaseRange = released && firstLeg ? Math.hypot(firstLeg.to.x-firstLeg.from.x, firstLeg.to.y-firstLeg.from.y) : undefined;
  // The play the carry was in when it let go, so the throw starts from it.
  const releaseSet = released ? flight?.releasePlay?.set : undefined;
  const actionTime = p.action === "block" && flight?.touch ? flightTime-flight.touch.atT : released ? flightTime-flight!.releaseT : undefined;
  // A block is posed against the ball being contested, not as a generic raise.
  // Where the play is. Every athlete with nothing nearer to look at watches it, which
  // is what turns fourteen bodies pointed down their own headings into a floor of
  // athletes; the pose solver clamps it to a neck's range and drops it at pace.
  const watching = snapshot.ball.visible && snapshot.ball.pos ? new T.Vector3(...toWorld(snapshot.ball.pos, snapshot.ball.height)).sub(this.root.position).applyQuaternion(inverse) : undefined;
  // A ball in the air on its way to this athlete, which is the only anticipation the
  // engine makes possible: nothing about the touch is decided at release, but the
  // trajectory is analytic and published, so the presentation can read where the ball
  // will be exactly as the engine reads it. Nobody reacted to a ball in flight before
  // this -- the contest pose is keyed on the ruled touch, which begins AT the contact,
  // so the arms went up over the tenth of a second after the ball had gone.
  //
  // Not for an athlete already holding the ball, throwing it, or off the floor; and not
  // before the engine says this athlete's hand may move, which `flight.hands` carries
  // as their own reaction time. The path is untouched and no contact is claimed: an
  // athlete who reaches and misses is drawn reaching and missing.
  const reads = flight?.hands?.[p.id];
  const busy = snapshot.ball.carrier === p.id || released || p.action === "off" || p.action === "procedure";
  // A defender's hand into a lane is a snatch, not a receiver's take: the other side
  // from the thrower on a pass. A loose ball is anybody's and nobody's snatch.
  const thrower = flight ? snapshot.players.find(x => x.id === flight.by) : undefined;
  const snatch = !!flight && (flight.purpose === "pass" || flight.purpose === "wallPass") && thrower !== undefined && thrower.side !== p.side;
  const contest = !busy && flight?.trajectory && reads !== undefined && flightTime >= reads
   ? contestOf(flight.trajectory, flightTime, p.pos, { snatch }) : null;
  // The catch. After the contact it is the engine's own record on the gather -- the grade
  // and the posture the resolver ruled it in; before it, the same posture read off the
  // closest approach the reach is going to, so the two agree at the handover. Absent on
  // anyone with no ball coming and none just caught.
  const ruled = gather?.catch && snapshot.ball.carrier === p.id ? gather.catch : undefined;
  const caught = ruled ? { blind: ruled.blind, side: ruled.side, extension: ruled.extension, hands: ruled.hands, relSpeed: ruled.relSpeed, grade: ruled.grade }
   : contest ? { ...catchRead(contest, p), snatch } : undefined;
  // A ball that just left these hands against their will: the engine stamps the spill
  // on the loose flight it launched, and the grab after it lasts under half a second.
  const spill = flight?.touch?.kind === "fumble" && flight.touch.by === p.id && flightTime - flight.touch.atT < .5 ? flightTime - flight.touch.atT : undefined;
  // And it does not stop at the catch, it hands over to it. A gather begins from the
  // pose the athlete was already in, which for anyone who was not reaching is the free
  // one -- and an athlete who WAS reaching had their hands on the ball on the frame
  // before. Faded out on the mirror of the curve that brings the carry in, the two
  // cross over on the ball itself instead of the hands leaving it and coming back.
  const settling = gather && snapshot.ball.carrier === p.id
   ? Math.max(0, 1 - (snapshot.t - gather.startedT) / gather.durationSec / .46) : 0;
  const reaching = Math.max(contest?.reach ?? 0, settling * settling * (3 - 2 * settling));
  // A spilled ball is grabbed after where it IS, not at the closest approach the reach
  // would otherwise go to, which for a ball leaving the hands is the hands.
  const atBall = !contest || spill !== undefined;
  const contact = snapshot.ball.pos && (p.action === "block" || reaching > 0 || spill !== undefined)
   ? new T.Vector3(...toWorld(atBall ? snapshot.ball.pos : contest.at, atBall ? snapshot.ball.height : contest.height)).sub(this.root.position).applyQuaternion(inverse)
   : undefined;
  // What an action is played against, in this athlete's own frame: the man a defender
  // is on, the presser a carrier shields from, the Keep a set carrier reads, the carrier
  // a receiver shows to. The engine fades the weight over the approach, so the stance
  // arrives with the athlete.
  const engage = p.engage ? { at: new T.Vector3(...toWorld(p.engage.at, 0)).sub(this.root.position).applyQuaternion(inverse), weight: p.engage.weight } : undefined;
  const pose = this.model.update({ id: p.id, time: snapshot.elapsedSec, speed: motion?.speed ?? Math.hypot(p.vel.x, p.vel.y), action: p.action, engage,
   actions: motion?.actions ? localActions(motion.actions, snapshot.elapsedSec, this.root.position, inverse) : undefined,
   stances: motion?.stances ? localStances(motion.stances, this.root.position, inverse) : undefined,
   releaseStances: motion?.releaseStances?.map(s => ({ action: s.action, weight: s.weight, at: new T.Vector3(...s.at) })),
   distance: snapshot.motion?.[p.id]?.distance ?? 0, cycle: snapshot.motion?.[p.id]?.cycle, ball, actionTime, releaseOrigin, releaseDirection, releaseRange, releaseSet, contact,
   gather: gather && snapshot.ball.carrier === p.id ? (snapshot.t - gather.startedT) / gather.durationSec : undefined,
   moveDirection: new T.Vector3(p.vel.x, 0, -p.vel.y).applyQuaternion(inverse),
   // A leap the engine ruled, drawn as one. The root stays on the floor and the pose
   // carries the arc, so the athlete's own position record is never a lie about height.
   lift: motion?.lift, liftRate: motion?.liftRate,
   accel: motion ? new T.Vector3(...motion.accel).applyQuaternion(inverse) : undefined, lookAt: watching,
   // Which gait this is, settled: the raw velocity has no direction at all on the frame
   // it passes through zero, which is exactly what a hard cut does. See `rig/motion.ts`.
   posture: motion?.posture, contest: reaching || undefined, catch: caught, spill,
   // How tired, as the body shows it: the fatigue speed cap already reaches the picture
   // through the gait, and this is what a tired athlete does that a slow one does not.
   fatigue: p.fatigue,
   // What is pressing on the body -- a neighbour, the coping, a ball on its line --
   // from `soft/crowd.ts`. Absent when the soft pass is off, which is the pose it was.
   crowd,
   footTargets: motion?.feet.map(foot=>({point:new T.Vector3(...foot.point).sub(this.root.position).applyQuaternion(inverse),contact:foot.contact,pitch:foot.pitch,roll:foot.roll,yaw:(facing-foot.yaw)*Math.PI/180,phase:foot.phase})),
  }, p.isWarden);
  // Where the drawn ball has to go to stay in the hands that hold it. The engine's own
  // point is a possession record; see `rig/carry.ts`. A release keeps the shift for the
  // launch window, so the ball leaves the hand along its trajectory instead of jumping
  // to the throw's origin at the release frame.
  const release = motion?.actions?.release;
  const sameRelease = released && (!motion?.actions || release?.releaseT === flight?.releaseT && release?.timeBase === flight?.timeBase);
  this.ballShift = ball || sameRelease ? pose.ballShift?.clone().applyQuaternion(inverse.clone().invert()) ?? null : null;
 }
}
