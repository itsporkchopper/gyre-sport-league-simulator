import { labFatigue, SCENARIOS, sampleScenario } from "./scenarios";
import { Vector3 } from "three";
import type { PlayerAction } from "../../../src/engine/live";
import { gaitProfile, phaseOffset } from "../rig/gait";
import { BALL_GATHER_SECONDS, BALL_HAND_HEIGHT, CATCH_BOBBLE_GATHER } from "../../../src/engine/positional/constants";
import { sampleGather, sampleTrajectory, trajectorySegment } from "../../../src/engine/positional/ballMotion";
import { catchRead, contestOf } from "../rig/contest";
import { MathUtils as M } from "three";
import type { PoseInput } from "../rig/pose";

interface Clip { label: string; action: PlayerAction; speed: number; duration: number; description: string }
// Exhaustive keys keep every engine action represented as the simulator evolves.
const actions: Record<PlayerAction, Clip> = {
 idle: { label: "Idle", action: "idle", speed: 0, duration: 4, description: "Neutral stance. Check proportions, the waist seam and sole contact." },
 run: { label: "Run cycle", action: "run", speed: 4, duration: 4, description: "Distance-driven stride. The striped surface travels at the athlete's speed." },
 carry: { label: "Carry", action: "carry", speed: 3, duration: 4, description: "Running with the ball. It is tucked to the carrying side and the free arm drives with the gait; sweep the speed to watch the two-handed cradle become a one-armed tuck." },
 hold: { label: "Hold", action: "hold", speed: 0, duration: 4, description: "The engine records possession 1.70 m above the player's position; the rig cradles the ball at the chest. Compare the drawn ball with the possession point." },
 pass: { label: "Pass", action: "pass", speed: 0, duration: 2, description: "Release at 0 s, followed by the production follow-through and recovery." },
 wallPass: { label: "Wall pass", action: "wallPass", speed: 0, duration: 2, description: "Wall-pass release. Shares the broadcast's throwing pose." },
 shot: { label: "Shot", action: "shot", speed: 0, duration: 2, description: "Release at 0 s and the raised shooting follow-through." },
 block: { label: "Block", action: "block", speed: 0, duration: 2, description: "A contested ball crossing the athlete. The near arm leads, the trunk turns into it, then the recoil. Inspect shoulders and elbow bend." },
 releaseRecover: { label: "Roll & recover", action: "releaseRecover", speed: 0, duration: 2, description: "The release-and-recover (3.4): the ball rolled past a defender to be picked up again, the closest thing the game has to a dribble. The hand goes down and forward off the ball, the trunk folds over it and the eyes follow it to the floor. The pickup is the engine's own gather." },
 chase: { label: "Chase", action: "chase", speed: 6, duration: 4, description: "Fast pursuit stride, including flight between foot contacts." },
 procedure: { label: "Gate / procedure", action: "procedure", speed: 1.2, duration: 4, description: "Walking during a gate transition or stopped-clock procedure." },
 off: { label: "Off court", action: "off", speed: 0, duration: 4, description: "Off-court neutral pose, shown here for inspection. Hidden in the broadcast when not visible." },
 mark: { label: "Mark", action: "mark", speed: 0, duration: 4, description: "A shelf marker arriving on his man, two metres ahead. The engagement rises over the first second and holds: the hips sink, the base widens, the trunk comes over the feet and the hands come up where they can play a ball. Before it, this athlete stood like a bystander." },
 close: { label: "Close out", action: "close", speed: 0, duration: 4, description: "The Pivot closing the carrier, a stride and a half ahead and to the right. The set arms go up and wide, the arm on the ball's side higher: a hand between the ball and the Keep." },
 press: { label: "Press", action: "press", speed: 0, duration: 4, description: "Inside a stride of the carrier, where the engine charges the strip hazard. The near hand keeps going for the ball at the carrier's chest and coming back, short of it; the other holds the guard." },
 turned: { label: "Turned", action: "turned", speed: 3, duration: 4, description: "A marker whose man has broken past him and got away: he is recovering, so the clip runs at a jog. The body is the mark's exactly -- the same stand-off, the same stance, the same eyes on the man -- because the engine changed only what it calls him, and it calls him this for a beat after the gap opened rather than for as long as the gap is open. Sweep the speed: nothing switches." },
 guard: { label: "Warden set", action: "guard", speed: 0, duration: 4, description: "The Warden set on the axis with the shooter in the cone: the deepest crouch and the widest base in the rig, both arms up and wide, palms open, where the shot comes at the chest." },
 strip: { label: "Strip", action: "strip", speed: 0, duration: .35, description: "The ball taken off a carrier at arm's length. The engine's own gather brings it into the hands; this is the body that went and got it -- the lunge into the carrier's space, and the pull-in. Both ends are the carry." },
 shield: { label: "Shield", action: "shield", speed: 0, duration: 4, description: "The carrier with a presser inside a stride of him, ahead and to the right. The ball goes to the far hip, the back turns to the presser so the body is between him and the ball, the base widens and sinks, and the free arm is a bent guard across the front -- a straight arm would be a foul (7.3). The eyes are past the presser, on the pass." },
 set: { label: "Set", action: "set", speed: 0, duration: 4, description: "A carrier the engine has decided to hold: he is waiting for the Window, nine metres ahead. The ball comes up cocked at the throwing shoulder with both hands on it, the feet stagger toward the Keep with the weight on the back foot, the throwing shoulder closes, and the eyes leave the hands for the Window." },
 show: { label: "Show", action: "show", speed: 0, duration: 4, description: "A receiver on his point while a teammate carries, four metres ahead and to the left. Both hands come up open in front of the chest to the carrier, the trunk squares up to him and the eyes are on him: a target, which is what a receiver is. Before this he stood exactly as a bystander stands." },
 cut: { label: "Cut", action: "cut", speed: 4, duration: 4, description: "The same receiver running his route. The stride is the stride; the hand on the carrier's side goes up over it, open, and the other arm keeps the gait. The engine changes the word when he breaks for a new point, not when he crosses a speed, and the rig reads the pace rather than the word -- which is why sweeping the speed still switches nothing." },
};
/** A slide is not a run: past about a metre and a half a second an athlete stops
 * sliding and turns to run, so the slide clips are shown at speeds a slide has. */
const SCENARIO_SPEED: Record<string, number> = {
 steadyWalk: 1.4, steadyJog: 2.8, steadySprint: 7,
 strafeLeft: 1.3, strafeRight: 1.3, slideCut: 1.4, backpedal: 2.2, openUp: 2.6, standingLeap: 0,
 defensiveFlow: 0, shieldSetFlow: 0,
};
const SCENARIO_NOTE: Record<string, string> = {
 receiverFlow: "Ask for the pass, accelerate into a cut, change signalling hands as the carrier crosses ahead, then slow down and relax. A brief interruption tests how the gesture carries through a changed decision. Uses the broadcast's recorded movement and stance blending.",
 defensiveFlow: "Marking flows into a close-out, a brief press changes back into a mark, then the guard relaxes. Decisions switch instantly; the body carries its current movement into each new stance. Raise movement speed to watch the same transitions over a stride.",
 shieldSetFlow: "Protect the ball at the hip, bring it up to the shoulder, then change your mind mid-transition. Each duty keeps its own target while the posture settles. The final hold releases the stance smoothly.",
 strafeLeft: "A defensive slide with the chest square to what it is guarding. The feet lie on the line of travel and never cross it, the base widens with the push and closes with the recovery, and the arms hold rather than pump.",
 strafeRight: "The same slide the other way. Sweep the speed: the base widens with the step and the cadence rises, and past a slide's own top speed the gait says so.",
 slideCut: "A slide that reverses. Being able to go back the other way on the next step is the whole reason not to turn and run, so this is the clip that says whether a slide was built or a run was rotated.",
 backpedal: "Giving ground with the eyes up. Short steps off the ball of the foot, no heel strike, hips low and the trunk carrying its own deceleration.",
 openUp: "A slide that loses the race and opens the hips into a run. The two gaits have to cross without a pose switch; watch the base, the cadence and the arm swing hand over together.",
 leap: "A leap out of a running stride. The hips take the real parabola for the height, the feet leave from wherever the stride had them and gather under the body, and the landing is a footfall the step planner carries on from.",
 standingLeap: "A standing leap: the crouch that loads it, the ballistic arc, and the absorption that lands it. Every frame of the hips is the arc, not a gait curve.",
};
export const CLIPS: Record<string, Clip> = {
 ...actions,
 ...Object.fromEntries(Object.entries(SCENARIOS).map(([id,label])=>[id,{label,action:"run" as const,speed:SCENARIO_SPEED[id]??4,duration:8,description:SCENARIO_NOTE[id]??"Recorded footstep planning through a changing path. Uses the same locomotion history as a match; speed changes finish each airborne step."}])),
 walk: { ...actions.run, label: "Walk cycle", speed: 1.4 },
 sprint: { ...actions.run, label: "Sprint cycle", speed: 7 },
 lowGather: { ...actions.hold, label: "Low gather", duration: 1, description: "Ground pickup from 9 cm, rising to the normal hold. Pause at the start to inspect the crouch." },
 wideGather: { ...actions.hold, label: "Wide gather", duration: 1, description: "A 1.145 m ground reach observed in foundry-01 at 362.3 s. Ball coordinates stay fixed; the whole body reaches." },
 highGather: { ...actions.hold, label: "High gather", duration: 1, description: "Gather from 1.875 m, matching the high-ball case found in recorded matches." },
 jab: { ...actions.shot, label: "Jab (one point)", description: "A one-point shot from four metres (8.4): a straight push from the chest, the trunk barely in it and the hand stopping short. The published trajectory's range is what tells a jab from a lob; the word is the same." },
 lob: { ...actions.shot, label: "Lob (two points)", description: "A two-point shot from thirteen metres (8.4): the slight upward release with the flat-ish arc, finishing tall with the hand up and out along it and the eyes following the ball over. Same word, same release, different range." },
 setShot: { ...actions.shot, label: "Shot from a set", duration: 2.2, description: "A carrier who gets set and then shoots: the set arrives over the first half second, the ball is pumped at the shoulder while he waits, and at 1.2 s the shot leaves from where the set had the ball. The base he set in is the base he throws from, and it is let go over the throw. Before this the throw started from a chest cradle he was never in." },
 contest: { label: "Contest a ball in flight", action: "idle", speed: 0, duration: 1,
  description: "A ball crossing the athlete at head height, half a metre to one side, arriving at .5 s. The hands go up to meet it and come down after it, read off the published trajectory rather than off the engine's ruling -- which is the only anticipation the engine makes possible, and the reason nobody on the floor used to react to a ball in the air at all." },
 contestRun: { label: "Contest on the move", action: "run", speed: 4, duration: 1,
  description: "The same ball, taken by an athlete already running. The reach has to arrive over the arm swing rather than replace it." },
 bobble: { label: "Bobble", action: "hold", speed: 0, duration: 1.3,
  description: "A catch the engine graded a bobble: the ball pops out of the hands over the gather and comes back, the hands chase it from beneath, open, and close on it as it drops; the eyes go with it and the trunk checks. The gather is the engine's own, longer than a clean one, and the secure that follows is heavier for it." },
 blindCatch: { label: "Over the shoulder", action: "run", speed: 4, duration: 1.4,
  description: "A ball arriving from behind a running receiver, which the engine prices as blind. The trunk opens onto it further than a front catch and the head turns to the neck's limit; then the gather, and the secure of a ball that came in hard." },
 oneHandCatch: { label: "One hand", action: "idle", speed: 0, duration: 1.3,
  description: "A ball wide of the shoulders at the stretch: one hand's. The far arm stays out where it was, for balance, and comes to the ball over the gather once the near hand has it. The engine's posture record says which hand, and the gather is longer for the distance the ball has to be brought in." },
 snatch: { label: "Snatch", action: "idle", speed: 0, duration: 1,
  description: "An interceptor's hand into a lane: the same ball as the contest, taken by the other side. The reach rises in two thirds of the time, the fingers spread and the body sits lower into it -- a lunge at a ball just read, not a receiver's take of one watched all the way." },
 drop: { label: "Drop", action: "idle", speed: 0, duration: 1,
  description: "The contest, and then the engine rules a fumble at the ball: it comes off the hands and falls, and for a third of a second the athlete grabs after it -- hands down after the ball, eyes on it, the trunk a half step over it -- before the ready stance comes back." },
};
/** The lab's own ball for a contest: a pass crossing the athlete at head height and
 * arriving at half a second, in the engine's own frame and read with the engine's own
 * sampler, so the lab and the broadcast are looking at exactly the same thing. */
// In FRONT of the athlete: the lab's athlete faces engine +y, and a lane at -y crossed
// behind their back -- and the rig, which had no idea where a shoulder stops, reached
// straight through the trunk for it.
const CONTEST_LANE = [trajectorySegment({ x: 3, y: .55 }, { x: -3, y: .55 }, 0, 1, 1.75, 1.55, 0)];
/** The lanes the catch clips are taken on, and the catch the engine ruled on each: a
 * bobbled chest ball from ahead; a ball from behind a receiver running +y, arriving over
 * the shoulder; a ball wide of the right shoulder at the stretch. */
const CATCH_LANE: Record<string, ReturnType<typeof trajectorySegment>[]> = {
 // Each lane ends at the catch, a little ahead of the body: a lane through the athlete's
 // own axis puts the closest approach ON it, where a look has no bearing to hold.
 bobble: [trajectorySegment({ x: .08, y: 6.3 }, { x: .08, y: .35 }, 0, .5, 1.75, 1.42, 0)],
 blindCatch: [trajectorySegment({ x: .12, y: -5.94 }, { x: .12, y: .06 }, 0, .5, 1.9, 1.62, 0)],
 oneHandCatch: [trajectorySegment({ x: 4, y: .72 }, { x: -3.2, y: .72 }, 0, .9, 1.9, 1.62, 0)],
};
const CATCH_RECORD: Record<string, { grade: "clean" | "bobble"; extension: number; side: number; blind: number; hands: 1 | 2; relSpeed: number }> = {
 bobble: { grade: "bobble", extension: .12, side: 0, blind: 0, hands: 2, relSpeed: 12.5 },
 blindCatch: { grade: "clean", extension: .25, side: .15, blind: 1, hands: 2, relSpeed: 9 },
 oneHandCatch: { grade: "clean", extension: .92, side: .9, hands: 1, blind: 0, relSpeed: 8 },
};
/** The ball off the hands after the fumble: launched from the contact, forward and down. */
const SPILL_LANE = [trajectorySegment({ x: 0, y: .55 }, { x: -1.4, y: .95 }, .5, 1.0, 1.65, .09, 9.81)];
export function sampleClip(clipId: string, time: number, speed: number, id: string): { input: PoseInput; ball?: Vector3; held: boolean; position?: Vector3; heading?: number } {
 if(clipId in SCENARIOS)return sampleScenario(clipId,time,speed,id);
 const clip = CLIPS[clipId] ?? CLIPS.idle!;
 const input: PoseInput = { id, time, speed, distance: speed * time, action: clip.action, actionTime: time, fatigue: labFatigue() };
 let ball: Vector3 | undefined;
 let held = ["carry", "hold", "shield", "set"].includes(clip.action);
 if (held) ball = new Vector3(0, 1.7, 0);
 if (clipId.endsWith("Gather")) {
  const sampled=sampleGather({from:{x:clipId === "highGather" ? .1:0,y:clipId === "wideGather" ? 1.145:clipId === "lowGather" ? .4:0},height:clipId === "highGather" ? 1.875:.09,startedT:0,durationSec:BALL_GATHER_SECONDS},{pos:{x:0,y:0},vel:{x:0,y:0}},time);
  ball=new Vector3(sampled.pos!.x,sampled.height,-sampled.pos!.y);
  // The ball is exactly where the engine's gather says at the catch; the carry offset
  // arrives with the gather rather than snatching the ball out of it. See rig/carry.ts.
  input.gather=Math.min(1,time/BALL_GATHER_SECONDS);
 }
 if (clipId === "contest" || clipId === "contestRun" || clipId === "snatch") {
  // Read exactly as the broadcast reads it: `contestOf` off the published trajectory,
  // with the athlete at the origin of the engine's own frame.
  const found = contestOf(CONTEST_LANE, time, { x: 0, y: 0 }, { snatch: clipId === "snatch" });
  const at = sampleTrajectory(CONTEST_LANE, Math.min(1, Math.max(0, time)));
  ball = new Vector3(at.pos.x, at.height, -at.pos.y);
  if (found) { input.contest = found.reach; input.contact = new Vector3(found.at.x, found.height, -found.at.y); input.catch = { ...catchRead(found, { pos: { x: 0, y: 0 }, vel: { x: 0, y: 0 } }), snatch: clipId === "snatch" }; }
  input.lookAt = ball;
 }
 if (clipId === "bobble" || clipId === "blindCatch" || clipId === "oneHandCatch") {
  // The catch the engine ruled, and its gather. The lane before it is read as the
  // broadcast reads one; the gather after it is the engine's own, with the posture the
  // resolver recorded on it, and the ball the engine's own sampler puts in the hands.
  const lane = CATCH_LANE[clipId]!, caughtAt = .5;
  const contact = sampleTrajectory(lane, caughtAt);
  const vel = clipId === "blindCatch" ? { x: 0, y: speed } : { x: 0, y: 0 };
  if (time < caughtAt) {
   held = false;
   const found = contestOf(lane, time, { x: 0, y: 0 });
   const at = sampleTrajectory(lane, Math.max(0, time));
   ball = new Vector3(at.pos.x, at.height, -at.pos.y);
   if (found) { input.contest = found.reach; input.contact = new Vector3(found.at.x, found.height, -found.at.y); input.catch = catchRead(found, { pos: { x: 0, y: 0 }, vel }); }
   input.lookAt = ball;
  } else {
   const record = CATCH_RECORD[clipId]!;
   const durationSec = (record.grade === "bobble" ? CATCH_BOBBLE_GATHER : BALL_GATHER_SECONDS) + .12 * record.extension;
   const sampled = sampleGather({ from: contact.pos, height: contact.height, startedT: caughtAt, durationSec, catch: record }, { pos: { x: 0, y: 0 }, vel: { x: 0, y: 0 } }, time);
   ball = new Vector3(sampled.pos!.x, sampled.height, -sampled.pos!.y);
   input.ball = ball; held = true;
   input.gather = (time - caughtAt) / durationSec;
   input.catch = record;
   input.contact = ball;
   // The reach hands over to the gather on the mirror of the curve that brings the carry in.
   const progress = Math.min(1, input.gather);
   const ease = (x: number) => x * x * (3 - 2 * x);
   input.contest = ease(Math.max(0, 1 - progress / .46)) || undefined;
  }
 }
 if (clipId === "drop") {
  // The contest, then the fumble: the engine rules it at the ball and launches the loose
  // flight off the hands, stamped with the spill; the reach after it is read off that
  // flight exactly as a reach is read off any other.
  const spiltAt = .5;
  if (time < spiltAt) {
   const found = contestOf(CONTEST_LANE, time, { x: 0, y: 0 });
   const at = sampleTrajectory(CONTEST_LANE, Math.max(0, time));
   ball = new Vector3(at.pos.x, at.height, -at.pos.y);
   if (found) { input.contest = found.reach; input.contact = new Vector3(found.at.x, found.height, -found.at.y); input.catch = catchRead(found, { pos: { x: 0, y: 0 }, vel: { x: 0, y: 0 } }); }
  } else {
   const found = contestOf(SPILL_LANE, time, { x: 0, y: 0 });
   const at = sampleTrajectory(SPILL_LANE, Math.min(SPILL_LANE[0]!.endT, time));
   ball = new Vector3(at.pos.x, at.height, -at.pos.y);
   // The reach after it is read off the spilled ball exactly as the broadcast reads
   // one, posture and all: the eyes stay on the ball that got away.
   if (found) { input.contest = found.reach; input.catch = catchRead(found, { pos: { x: 0, y: 0 }, vel: { x: 0, y: 0 } }); }
   input.contact = ball;
   input.spill = time - spiltAt;
  }
  input.lookAt = ball;
 }
 if (clip.action === "block") {
  // A block is a play on a particular ball, so the lab has to show one. It crosses the
  // athlete from their right at the height the engine allows a contest, and it arrives
  // there at the top of the contest rather than at the frame the engine ruled it: the
  // arms take the first half of the window to get up, so a ball that was already past
  // by then is a clip of an athlete reaching for a ball that has gone.
  ball = new Vector3(.28, 1.94, -.34).addScaledVector(new Vector3(-.62, -1.9, 1.7), time - .12);
  input.contact = ball;
 }
 // The defensive duties. The engine fades the engagement over the metres of approach;
 // here it rises over the first second of the clip and holds, so the settle into the
 // stance and the stance itself are both on the sheet. The man is where the engine
 // would put him: a mark at the stand-off, a carrier a stride and a half off for the
 // close, inside a stride for the press, the shooter well out on the axis for the Warden.
 if (["mark", "close", "press", "guard", "turned"].includes(clip.action)) {
  const at = clip.action === "mark" ? new Vector3(0, 0, -2.2) : clip.action === "close" ? new Vector3(.6, 0, -2.0)
   : clip.action === "press" ? new Vector3(.25, 0, -.95) : clip.action === "turned" ? new Vector3(0, 0, -2.9) : new Vector3(0, 0, -6);
  input.engage = { at, weight: M.smoothstep(time, 0, 1.0) };
  // The ball is on the man for all but the mark and the turn, where it is with a carrier off to the side.
  ball = clip.action === "mark" || clip.action === "turned" ? new Vector3(-3, 1.7, -1.5) : at.clone().setY(1.7);
  input.lookAt = ball;
 }
 // The attack the engine names. The shield and the set hold the ball; the show and the
 // cut are played against a carrier who has it, so the ball is drawn in his hands.
 if (clipId === "setShot") {
  const keep = new Vector3(0, 0, -9);
  if (time < 1.2) {
   input.action = "set"; input.actionTime = undefined;
   input.engage = { at: keep, weight: M.smoothstep(time, 0, .5) };
   input.lookAt = keep.clone().setY(1.5);
   ball = new Vector3(0, BALL_HAND_HEIGHT, 0); held = true;
  } else {
   const age = time - 1.2;
   input.action = age >= .35 ? "idle" : "shot"; input.actionTime = age;
   input.releaseOrigin = new Vector3(0, BALL_HAND_HEIGHT, 0); input.releaseDirection = new Vector3(0, .3, -1).normalize();
   input.releaseRange = 9; input.releaseSet = 1;
   ball = new Vector3(0, BALL_HAND_HEIGHT + age * 2.6 - 4.9 * age * age, -age * 8);
   input.lookAt = ball;
  }
  if (held) input.ball = ball;
  return { input, ball, held };
 }
 if (clip.action === "shield" || clip.action === "set") {
  const at = clip.action === "shield" ? new Vector3(.35, 0, -.9) : new Vector3(0, 0, -9);
  input.engage = { at, weight: M.smoothstep(time, 0, clip.action === "shield" ? .8 : .5) };
  input.lookAt = clip.action === "shield" ? new Vector3(-2.5, 1.6, -6) : at.clone().setY(1.5);
 }
 if (clip.action === "show" || clip.action === "cut") {
  const at = clip.action === "show" ? new Vector3(-3, 0, -4) : new Vector3(-4, 0, -2.5);
  // Both gestures arrive, hold and recover. Starting cut fully raised and looping
  // show from full engagement back to zero made the preview snap on every repeat.
  const duration = clipDuration(clipId, speed);
  input.engage = { at, weight: M.smootherstep(time, .1, 1.3) * (1 - M.smootherstep(time, duration - 1.5, duration - .15)) };
  ball = at.clone().setY(1.7);
  input.lookAt = ball;
 }
 if (clip.action === "strip") {
  // The engine's gather from where the ball was taken, and what is left of the window.
  const taken = { x: .55, y: .95 };
  const sampled = sampleGather({ from: taken, height: 1.45, startedT: 0, durationSec: BALL_GATHER_SECONDS }, { pos: { x: 0, y: 0 }, vel: { x: 0, y: 0 } }, Math.min(time, BALL_GATHER_SECONDS));
  ball = new Vector3(sampled.pos!.x, sampled.height, -sampled.pos!.y);
  input.ball = ball; held = true;
  input.gather = Math.min(1, time / BALL_GATHER_SECONDS);
  input.engage = { at: new Vector3(taken.x, 0, -taken.y), weight: Math.max(0, 1 - time / .35) };
 }
 if (["pass", "wallPass", "shot", "releaseRecover"].includes(clip.action)) {
  held = false;
  input.releaseOrigin=new Vector3(0,BALL_HAND_HEIGHT,0);
  ball=new Vector3(0,BALL_HAND_HEIGHT+(clip.action === "shot" ? time*1.3:0),-time*4);
  // A jab and a lob are one word told apart by the range the engine publishes; the
  // ball here is the arc of each. A roll is the engine's own recover: the ball dropped
  // at the feet, to be gathered from the floor.
  if (clipId === "jab") { input.releaseRange = 4; input.releaseDirection = new Vector3(0, .05, -1).normalize(); ball = new Vector3(0, BALL_HAND_HEIGHT + time * .3, -time * 6); }
  if (clipId === "lob") { input.releaseRange = 13; input.releaseDirection = new Vector3(0, .45, -1).normalize(); ball = new Vector3(0, BALL_HAND_HEIGHT + time * 4.2 - 4.9 * time * time, -time * 9); }
  if (clip.action === "releaseRecover") {
   input.releaseDirection = new Vector3(0, -1, 0);
   const drop = Math.min(1, time / .43), rise = Math.max(0, Math.min(1, (time - .43) / .42));
   // The engine drops it on the athlete's own axis; the lab draws it a step ahead so
   // the drop and the bounce can be seen past the body.
   ball = new Vector3(0, drop < 1 ? BALL_HAND_HEIGHT - (BALL_HAND_HEIGHT - .09) * drop * drop : .09 + (.75 - .09) * (1 - (1 - rise) * (1 - rise)), -.35 - .4 * time);
  }
  if(time>=.35) input.action="idle";
 }
 if (held) input.ball = ball;
 return { input, ball, held };
}

export const loops = (id:string) => !(id in SCENARIOS) && !["pass","wallPass","shot","jab","lob","setShot","releaseRecover","block","strip","lowGather","wideGather","highGather","bobble","blindCatch","oneHandCatch","snatch","drop"].includes(id);
export const clipDuration = (id:string,speed:number) => {
 if (id === "show" || id === "cut") {
  // Leave room for the gesture at any pace, and wrap on a complete stride.
  const stride = speed > .01 ? gaitProfile(speed).stride / speed : 0;
  return stride ? Math.ceil(6 / stride) * stride : 6;
 }
 return loops(id) && speed>.01 ? 4*gaitProfile(speed).stride/speed : CLIPS[id]!.duration;
};
export function keyframes(id:string,speed:number,player=""):{label:string;time:number}[] {
 if(id === "receiverFlow")return [{label:"Ready",time:.3},{label:"Showing",time:1.8},{label:"Cutting",time:3.5},{label:"Changing hands",time:4.3},{label:"Recovering",time:6.8}];
 if(id === "show" || id === "cut")return [{label:"Arriving",time:.65},{label:"Holding",time:2},{label:"Recovering",time:clipDuration(id,speed)-.8}];
 if(id==="defensiveFlow"||id==="shieldSetFlow")return [{label:"Ready",time:.8},{label:"First stance",time:1.8},{label:"Handover",time:2.35},{label:"Interrupted",time:3.6},{label:"Recover",time:6.2},{label:"Settled",time:7.5}];
 if(id in SCENARIOS)return [{label:"Start",time:0},{label:"Build / enter",time:2},{label:"Cruise / exit",time:4},{label:"Settle",time:6},{label:"Finish",time:8}];
 if(id.endsWith("Gather")) return [{label:"Contact",time:0},{label:"Absorb",time:BALL_GATHER_SECONDS*.4},{label:"Hold",time:BALL_GATHER_SECONDS}];
 if(id==="setShot") return [{label:"Arriving",time:.25},{label:"Set",time:.9},{label:"Release",time:1.2},{label:"Follow-through",time:1.32},{label:"Ready",time:1.55}];
 if(["pass","wallPass","shot","jab","lob","releaseRecover"].includes(id)) return [{label:"Release",time:0},{label:"Follow-through",time:.12},{label:"Recover",time:.25},{label:"Ready",time:.35}];
 if(id==="block") return [{label:"Contact",time:0},{label:"Recoil",time:.1},{label:"Ready",time:.25}];
 if(id==="strip") return [{label:"Taken",time:0},{label:"Lunge",time:.10},{label:"Pull-in",time:.22},{label:"Carry",time:.35}];
 if(["mark","close","press","guard","turned","shield","set","show"].includes(id)) return [{label:"Arriving",time:.4},{label:"Set",time:1.2},{label:"Holding",time:3}];
 if(id==="contest"||id==="contestRun"||id==="snatch") return [{label:"Reads it",time:.26},{label:"Reaching",time:.40},{label:"At the ball",time:.50},{label:"Gone",time:.62},{label:"Ready",time:.75}];
 if(id==="bobble") return [{label:"Reaching",time:.35},{label:"Contact",time:.5},{label:"Popped",time:.5+CATCH_BOBBLE_GATHER*.5},{label:"Back in",time:.5+CATCH_BOBBLE_GATHER},{label:"Secured",time:.5+CATCH_BOBBLE_GATHER*1.6}];
 if(id==="blindCatch"||id==="oneHandCatch") return [{label:"Reads it",time:.28},{label:"Reaching",time:.42},{label:"Contact",time:.5},{label:"Gathered",time:.5+BALL_GATHER_SECONDS},{label:"Secured",time:.5+BALL_GATHER_SECONDS*1.6}];
 if(id==="drop") return [{label:"Reaching",time:.40},{label:"At the ball",time:.50},{label:"Spilled",time:.58},{label:"Grabbing",time:.70},{label:"Ready",time:.95}];
 if(speed<.01) return [{label:"Neutral",time:0}];
 const {stride,duty,run}=gaitProfile(speed), period=stride/speed;
 const marks=run>.5 ? [["Left contact",0],["Compression",duty/2],["Toe-off",duty],["Flight",(duty+.5)/2],["Right contact",.5]] as const : [["Left contact",0],["Loading",.08],["Passing",.3],["Right contact",.5],["Toe-off",duty]] as const;
 return marks.map(([label,phase])=>({label,time:((phase-phaseOffset(player)+1)%1)*period})).sort((a,b)=>a.time-b.time);
}
