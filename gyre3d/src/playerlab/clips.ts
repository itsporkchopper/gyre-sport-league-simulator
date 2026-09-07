import { labFatigue, SCENARIOS, sampleScenario } from "./scenarios";
import { Vector3 } from "three";
import type { PlayerAction } from "../../../src/engine/live";
import { gaitProfile, phaseOffset } from "../rig/gait";
import { BALL_GATHER_SECONDS, BALL_HAND_HEIGHT } from "../../../src/engine/positional/constants";
import { sampleGather, sampleTrajectory, trajectorySegment } from "../../../src/engine/positional/ballMotion";
import { contestOf } from "../rig/contest";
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
 releaseRecover: { label: "Release & recover", action: "releaseRecover", speed: 1.5, duration: 2, description: "Recovery release with the athlete continuing to move." },
 chase: { label: "Chase", action: "chase", speed: 6, duration: 4, description: "Fast pursuit stride, including flight between foot contacts." },
 procedure: { label: "Gate / procedure", action: "procedure", speed: 1.2, duration: 4, description: "Walking during a gate transition or stopped-clock procedure." },
 off: { label: "Off court", action: "off", speed: 0, duration: 4, description: "Off-court neutral pose, shown here for inspection. Hidden in the broadcast when not visible." },
};
/** A slide is not a run: past about a metre and a half a second an athlete stops
 * sliding and turns to run, so the slide clips are shown at speeds a slide has. */
const SCENARIO_SPEED: Record<string, number> = {
 steadyWalk: 1.4, steadyJog: 2.8, steadySprint: 7,
 strafeLeft: 1.3, strafeRight: 1.3, slideCut: 1.4, backpedal: 2.2, openUp: 2.6, standingLeap: 0,
};
const SCENARIO_NOTE: Record<string, string> = {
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
 contest: { label: "Contest a ball in flight", action: "idle", speed: 0, duration: 1,
  description: "A ball crossing the athlete at head height, half a metre to one side, arriving at .5 s. The hands go up to meet it and come down after it, read off the published trajectory rather than off the engine's ruling -- which is the only anticipation the engine makes possible, and the reason nobody on the floor used to react to a ball in the air at all." },
 contestRun: { label: "Contest on the move", action: "run", speed: 4, duration: 1,
  description: "The same ball, taken by an athlete already running. The reach has to arrive over the arm swing rather than replace it." },
};
/** The lab's own ball for a contest: a pass crossing the athlete at head height and
 * arriving at half a second, in the engine's own frame and read with the engine's own
 * sampler, so the lab and the broadcast are looking at exactly the same thing. */
const CONTEST_LANE = [trajectorySegment({ x: 3, y: -.55 }, { x: -3, y: -.55 }, 0, 1, 1.75, 1.55, 0)];
export function sampleClip(clipId: string, time: number, speed: number, id: string): { input: PoseInput; ball?: Vector3; held: boolean; position?: Vector3; heading?: number } {
 if(clipId in SCENARIOS)return sampleScenario(clipId,time,speed,id);
 const clip = CLIPS[clipId] ?? CLIPS.idle!;
 const input: PoseInput = { id, time, speed, distance: speed * time, action: clip.action, actionTime: time, fatigue: labFatigue() };
 let ball: Vector3 | undefined;
 let held = ["carry", "hold"].includes(clip.action);
 if (held) ball = new Vector3(0, 1.7, 0);
 if (clipId.endsWith("Gather")) {
  const sampled=sampleGather({from:{x:clipId === "highGather" ? .1:0,y:clipId === "wideGather" ? 1.145:clipId === "lowGather" ? .4:0},height:clipId === "highGather" ? 1.875:.09,startedT:0,durationSec:BALL_GATHER_SECONDS},{pos:{x:0,y:0},vel:{x:0,y:0}},time);
  ball=new Vector3(sampled.pos!.x,sampled.height,-sampled.pos!.y);
  // The ball is exactly where the engine's gather says at the catch; the carry offset
  // arrives with the gather rather than snatching the ball out of it. See rig/carry.ts.
  input.gather=Math.min(1,time/BALL_GATHER_SECONDS);
 }
 if (clipId === "contest" || clipId === "contestRun") {
  // Read exactly as the broadcast reads it: `contestOf` off the published trajectory,
  // with the athlete at the origin of the engine's own frame.
  const found = contestOf(CONTEST_LANE, time, { x: 0, y: 0 });
  const at = sampleTrajectory(CONTEST_LANE, Math.min(1, Math.max(0, time)));
  ball = new Vector3(at.pos.x, at.height, -at.pos.y);
  if (found) { input.contest = found.reach; input.contact = new Vector3(found.at.x, found.height, -found.at.y); }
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
 if (["pass", "wallPass", "shot", "releaseRecover"].includes(clip.action)) {
  held = false;
  input.releaseOrigin=new Vector3(0,BALL_HAND_HEIGHT,0);
  ball=new Vector3(0,BALL_HAND_HEIGHT+(clip.action === "shot" ? time*1.3:0),-time*4);
  if(time>=.35) input.action="idle";
 }
 if (held) input.ball = ball;
 return { input, ball, held };
}

export const loops = (id:string) => !(id in SCENARIOS) && !["pass","wallPass","shot","releaseRecover","block","lowGather","wideGather","highGather"].includes(id);
export const clipDuration = (id:string,speed:number) => loops(id) && speed>.01 ? 4*gaitProfile(speed).stride/speed : CLIPS[id]!.duration;
export function keyframes(id:string,speed:number,player=""):{label:string;time:number}[] {
 if(id in SCENARIOS)return [{label:"Start",time:0},{label:"Build / enter",time:2},{label:"Cruise / exit",time:4},{label:"Settle",time:6},{label:"Finish",time:8}];
 if(id.endsWith("Gather")) return [{label:"Contact",time:0},{label:"Absorb",time:BALL_GATHER_SECONDS*.4},{label:"Hold",time:BALL_GATHER_SECONDS}];
 if(["pass","wallPass","shot","releaseRecover"].includes(id)) return [{label:"Release",time:0},{label:"Follow-through",time:.12},{label:"Recover",time:.25},{label:"Ready",time:.35}];
 if(id==="block") return [{label:"Contact",time:0},{label:"Recoil",time:.1},{label:"Ready",time:.25}];
 if(id==="contest"||id==="contestRun") return [{label:"Reads it",time:.26},{label:"Reaching",time:.40},{label:"At the ball",time:.50},{label:"Gone",time:.62},{label:"Ready",time:.75}];
 if(speed<.01) return [{label:"Neutral",time:0}];
 const {stride,duty,run}=gaitProfile(speed), period=stride/speed;
 const marks=run>.5 ? [["Left contact",0],["Compression",duty/2],["Toe-off",duty],["Flight",(duty+.5)/2],["Right contact",.5]] as const : [["Left contact",0],["Loading",.08],["Passing",.3],["Right contact",.5],["Toe-off",duty]] as const;
 return marks.map(([label,phase])=>({label,time:((phase-phaseOffset(player)+1)%1)*period})).sort((a,b)=>a.time-b.time);
}
