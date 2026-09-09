import { MathUtils as M, Quaternion, Vector3 as V } from "three";
import { MotionTrack } from "../rig/motion";
import type { MotionSample } from "../rig/motion";
import type { PoseInput } from "../rig/pose";
import { localStances } from "../rig/stance";

export const SCENARIOS = {
 steadyWalk:"Match walk",steadyJog:"Match jog",steadyRun:"Match run",steadySprint:"Match sprint",
 accelerate: "Accelerate", brake: "Brake to a stop", startStop: "Start / cruise / stop",
 turnLeft: "Running left turn", turnRight: "Running right turn", carryTurn: "Carry through a turn",
 strafeLeft: "Slide left", strafeRight: "Slide right", slideCut: "Slide and reverse",
 backpedal: "Backpedal", openUp: "Slide, then open up and run",
 leap: "Leap out of a run", standingLeap: "Standing leap",
 defensiveFlow: "Mark / close / press / recover", shieldSetFlow: "Shield / set / change mind",
 receiverFlow: "Show / cut / recover",
} as const;
/** How tired the lab poses its athlete, from `?fatigue=`. The engine supplies this in a
 * match; the lab has no match, and a carriage that only shows in the last minutes of a
 * Turn is one nobody can inspect. Read off the query string rather than threaded through
 * the lab's own state because it is an inspection knob and nothing else: undefined, and
 * therefore an exact no-op, everywhere a query string does not say otherwise. */
export const labFatigue = (): number | undefined => {
 if (typeof location === "undefined") return undefined;
 const raw = Number(new URLSearchParams(location.search).get("fatigue"));
 return Number.isFinite(raw) && raw > 0 ? Math.min(1, raw) : undefined;
};
interface Frame {time:number;pos:V;motion:MotionSample}
const cache=new Map<string,{track:MotionTrack;frames:Frame[]}>();
const duration=8, hz=60;
const GRAVITY=9.81;
const receiverCarrier = (t: number) => {
 const angle = M.lerp(-.65, .65, M.smootherstep(t, 2.8, 4.8));
 return new V(Math.sin(angle) * 6, 1.7, -Math.cos(angle) * 6);
};
/** Deliberately abrupt decisions, including an interruption before the body settles.
 * The same recorded blend as a match must make these continuous. */
function tacticalIntent(clip: string, t: number): { action: PoseInput["action"]; engage?: { at: { x: number; y: number }; weight: number } } | undefined {
 if (clip === "receiverFlow") {
  const action = t < .6 || t >= 6.4 || (t >= 4 && t < 4.15) ? "idle" : t < 2 || t >= 5 ? "show" : "cut";
  const at = receiverCarrier(t);
  return { action, ...(action !== "idle" ? { engage: { at: { x: at.x, y: -at.z }, weight: 1 } } : {}) };
 }
 if (clip === "defensiveFlow") {
  const action = t < 1 ? "idle" : t < 2.2 ? "mark" : t < 3.4 ? "close" : t < 3.52 ? "press" : t < 4.5 ? "mark" : t < 6 ? "guard" : "idle";
  return { action, ...(action !== "idle" ? { engage: { at: { x: action === "guard" ? -.6 : .5, y: action === "press" ? .95 : 2.2 }, weight: 1 } } : {}) };
 }
 if (clip === "shieldSetFlow") {
  const action = t < 1 ? "hold" : t < 2.2 ? "shield" : t < 3.4 ? "set" : t < 3.52 ? "shield" : t < 4.5 ? "set" : t < 6 ? "shield" : "hold";
  return { action, ...(action !== "hold" ? { engage: { at: action === "set" ? { x: -.6, y: 9 } : { x: .5, y: .95 }, weight: 1 } } : {}) };
 }
 return undefined;
}
/** A leap as a hip height: the crouch that loads it, the ballistic arc itself, and the
 * absorption that lands it. Zero everywhere else, and continuous at every boundary, so
 * the track differentiates it into a rate without a step in it. The arc is the real
 * parabola for the height asked -- a leap is the one part of a body's path that is
 * pure ballistics, and faking its timing would be visible immediately. */
const leapLift=(t:number,at:number,height:number)=>{
 const v0=Math.sqrt(2*GRAVITY*height), air=2*v0/GRAVITY;
 if(t<at-.30||t>at+air+.34)return 0;
 // The exponent used to sit inside the sine and below one, which makes the curve
 // leave the floor with an unbounded slope: the hips have a finite height at every
 // instant, and an infinite vertical speed at one of them. Outside it and above one,
 // the crouch starts and ends at rest, which is what a crouch does.
 if(t<at)return -.20*Math.sin(Math.PI*M.clamp((t-(at-.30))/.30,0,1))**1.55;
 if(t<=at+air){const e=t-at;return v0*e-GRAVITY*e*e/2;}
 return -.18*Math.sin(Math.PI*M.clamp((t-(at+air))/.34,0,1))**1.2;
};
/** Every clip is a velocity, a facing and a hip height, and the three are independent
 * on purpose: a slide is exactly a velocity that has stopped agreeing with the facing,
 * and a leap is exactly a hip height that has stopped agreeing with the floor. */
function movement(clip:string,t:number,speed:number){
 let pace=speed;
 if(clip==='accelerate')pace*=M.smoothstep(t,.5,3);
 if(clip==='brake')pace*=1-M.smoothstep(t,2,4.5);
 if(clip==='startStop')pace*=M.smoothstep(t,.5,2.5)*(1-M.smoothstep(t,4,6));
 if(clip==='receiverFlow')pace*=M.smootherstep(t,2,3.5)*(1-M.smootherstep(t,4.8,6));
 if(clip==='standingLeap')pace=0;
 const angle=(clip==='turnLeft' ? -1:clip==='turnRight'||clip==='carryTurn' ? 1:0)*Math.PI/2*M.smoothstep(t,2,4);
 // Where the athlete goes, in their own frame: -z is where they are looking.
 const travel=new V(0,0,-1);
 if(clip==='strafeLeft')travel.set(-1,0,0);
 if(clip==='strafeRight')travel.set(1,0,0);
 // A slide that reverses. The whole value of not turning to run is being able to do
 // this, so it is the clip that says whether a slide was built or a run was rotated.
 if(clip==='slideCut')travel.set(-Math.tanh((t-4)/.10),0,0);
 if(clip==='backpedal')travel.set(0,0,1);
 // A defender beaten sideways stops sliding and opens the hips. The gait has to cross
 // from one to the other without a pose switch, so the clip crosses slowly.
 if(clip==='openUp'){const u=M.smoothstep(t,3,5);travel.set(Math.cos(u*Math.PI/2),0,-Math.sin(u*Math.PI/2));}
 if(clip==='slideCut')pace=speed*(1-.7*Math.exp(-(((t-4)/.45)**2)));
 const velocity=travel.multiplyScalar(pace).applyAxisAngle(new V(0,1,0),-angle);
 const lift=clip==='leap' ? leapLift(t,3,.52):clip==='standingLeap' ? leapLift(t,3,.60):0;
 return{velocity,angle,lift};
}
export function sampleScenario(clip:string,time:number,speed:number,id:string):{input:PoseInput;ball?:V;held:boolean;position:V;heading:number}{
 const key=`${clip}:${speed}:${id}`;
 let saved=cache.get(key);
 if(!saved){
  const track=new MotionTrack(),frames:Frame[]=[],pos=new V();
  let previous=movement(clip,0,speed).velocity;
  for(let i=0;i<=duration*hz;i++){
   const t=i/hz,move=movement(clip,t,speed);
   if(i)pos.addScaledVector(previous.clone().add(move.velocity),.5/hz);
   const tactical=tacticalIntent(clip,t);
   const engage=tactical?.engage ? {weight:tactical.engage.weight,at:{x:pos.x+tactical.engage.at.x,y:-pos.z+tactical.engage.at.y}}:undefined;
   const motion=track.capture([{id,pos:{x:pos.x,y:-pos.z},vel:{x:move.velocity.x,y:-move.velocity.z},facing:move.angle*180/Math.PI,lift:move.lift,visible:true,action:tactical?.action,engage}],t,1);
   frames.push({time:t,pos:pos.clone(),motion});previous=move.velocity;
  }
  saved={track,frames};cache.set(key,saved);if(cache.size>6)cache.delete(cache.keys().next().value!);
 }
 const t=M.clamp(time,0,duration),index=Math.min(duration*hz-1,Math.floor(t*hz));
 const a=saved.frames[index]!,b=saved.frames[index+1]!,alpha=(t-a.time)/(b.time-a.time);
 const motion=saved.track.interpolate(a.motion,b.motion,alpha)[id]!,position=a.pos.clone().lerp(b.pos,alpha);
 const inverse=new Quaternion().setFromAxisAngle(new V(0,1,0),motion.facing*Math.PI/180);
 const held=clip==='carryTurn'||clip==='shieldSetFlow',ball=held ? new V(0,1.7,0):clip==='receiverFlow' ? receiverCarrier(t):undefined;
 const tactical=tacticalIntent(clip,t);
 return{position,heading:motion.facing,ball,held,input:{id,time:t,speed:motion.speed,distance:motion.distance,cycle:motion.cycle,action:tactical?.action??(held?'carry':'run'),ball:held ? ball:undefined,
  ...(tactical ? {stances:localStances(motion.stances??[],position,inverse),lookAt:clip==='receiverFlow' ? ball:new V(0,1.6,-5)}:{}),
  lift:motion.lift,liftRate:motion.liftRate,
  moveDirection:movement(clip,t,speed).velocity.applyQuaternion(inverse),
  accel:new V(...motion.accel).applyQuaternion(inverse),posture:motion.posture,fatigue:labFatigue(),
  footTargets:motion.feet.map(f=>({point:new V(...f.point).sub(position).applyQuaternion(inverse),pitch:f.pitch,roll:f.roll,yaw:(motion.facing-f.yaw)*Math.PI/180,contact:f.contact,phase:f.phase})),
 }};
}
