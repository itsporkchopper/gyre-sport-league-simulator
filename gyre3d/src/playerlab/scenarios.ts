import { MathUtils as M, Quaternion, Vector3 as V } from "three";
import { MotionTrack } from "../rig/motion";
import type { MotionSample } from "../rig/motion";
import type { PoseInput } from "../rig/pose";
export const SCENARIOS = {
 steadyWalk:"Match walk",steadyJog:"Match jog",steadyRun:"Match run",steadySprint:"Match sprint",
 accelerate: "Accelerate", brake: "Brake to a stop", startStop: "Start / cruise / stop",
 turnLeft: "Running left turn", turnRight: "Running right turn", carryTurn: "Carry through a turn",
} as const;
interface Frame {time:number;pos:V;motion:MotionSample}
const cache=new Map<string,{track:MotionTrack;frames:Frame[]}>();
const duration=8, hz=60;
function movement(clip:string,t:number,speed:number){
 let pace=speed;
 if(clip==='accelerate')pace*=M.smoothstep(t,.5,3);
 if(clip==='brake')pace*=1-M.smoothstep(t,2,4.5);
 if(clip==='startStop')pace*=M.smoothstep(t,.5,2.5)*(1-M.smoothstep(t,4,6));
 const angle=(clip==='turnLeft' ? -1:clip==='turnRight'||clip==='carryTurn' ? 1:0)*Math.PI/2*M.smoothstep(t,2,4);
 return{velocity:new V(pace*Math.sin(angle),0,-pace*Math.cos(angle)),angle};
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
   const motion=track.capture([{id,pos:{x:pos.x,y:-pos.z},vel:{x:move.velocity.x,y:-move.velocity.z},facing:move.angle*180/Math.PI,visible:true}],t,1);
   frames.push({time:t,pos:pos.clone(),motion});previous=move.velocity;
  }
  saved={track,frames};cache.set(key,saved);if(cache.size>6)cache.delete(cache.keys().next().value!);
 }
 const t=M.clamp(time,0,duration),index=Math.min(duration*hz-1,Math.floor(t*hz));
 const a=saved.frames[index]!,b=saved.frames[index+1]!,alpha=(t-a.time)/(b.time-a.time);
 const motion=saved.track.interpolate(a.motion,b.motion,alpha)[id]!,position=a.pos.clone().lerp(b.pos,alpha);
 const inverse=new Quaternion().setFromAxisAngle(new V(0,1,0),motion.facing*Math.PI/180);
 const held=clip==='carryTurn',ball=held ? new V(0,1.7,0):undefined;
 return{position,heading:motion.facing,ball,held,input:{id,time:t,speed:motion.speed,distance:motion.distance,cycle:motion.cycle,action:held?'carry':'run',ball,
  moveDirection:movement(clip,t,speed).velocity.applyQuaternion(inverse),
  footTargets:motion.feet.map(f=>({point:new V(...f.point).sub(position).applyQuaternion(inverse),pitch:f.pitch,yaw:(motion.facing-f.yaw)*Math.PI/180,contact:f.contact})),
 }};
}
