import { MathUtils as M, Vector3 as V } from "three";
import { footLead, gaitProfile, phaseOffset, sampleFoot } from "./gait";
interface TrackedPlayer { id: string; pos: { x: number; y: number }; visible: boolean; facing?: number; action?: string; vel?: { x: number; y: number } }
export interface TrackedFoot { point: [number,number,number]; contact: boolean; pitch: number; yaw: number; step: number }
export interface MotionFrame { time: number; distance: number; cycle: number; facing: number; speed: number; feet: TrackedFoot[] }
export interface PlayerMotion extends MotionFrame { samples?: MotionFrame[] }
export type MotionSample = Record<string,PlayerMotion>;
interface StepPlan { foot: TrackedFoot; from: V; start: number; land: number; next: number; stride: number; duty: number; pace: number; yawFrom: number; target: V }
interface History { player: TrackedPlayer; frame: MotionFrame; plans: StepPlan[] }
const up=new V(0,1,0);
const delta=(a:number,b:number)=>((b-a+540)%360)-180;
const cloneFoot=(f:TrackedFoot):TrackedFoot=>({...f,point:[...f.point]});

/** Footsteps have their own immutable liftoff/landing times. A speed change cannot
 * turn an airborne foot into a planted foot. Dense film-time samples make scrubbing
 * independent of render history and prevent future contact events leaking backward. */
export class MotionTrack {
 private previous=new Map<string,History>();
 private time=-Infinity;
 private turn=-1;
 private last:MotionSample={};
 capture(players:TrackedPlayer[],time:number,turn:number):MotionSample {
  if(time===this.time && turn===this.turn)return this.last;
  const result:MotionSample={};
  for(const p of players){
   const old=this.previous.get(p.id),dt=time-this.time;
   const travel=old ? Math.hypot(p.pos.x-old.player.pos.x,p.pos.y-old.player.pos.y):0;
   const continuous=!!old && dt>0 && dt<2 && turn===this.turn && p.visible && old.player.visible && travel<=Math.max(.5,dt*12);
   const speed=continuous ? travel/dt:Math.hypot(p.vel?.x??0,p.vel?.y??0);
   let cycle=old?.frame.cycle??0,facing=continuous ? old.frame.facing:p.facing??0;
   const count=continuous ? Math.max(1,Math.ceil(dt*120)):1, subDt=continuous ? dt/count:0;
   const samples:MotionFrame[]=continuous ? [{...old.frame,feet:old.frame.feet.map(cloneFoot)}]:[];
   const plans:StepPlan[]=continuous ? old.plans:[];
   for(let j=1;j<=count;j++){
    const a=j/count,t=continuous ? this.time+dt*a:time;
    const pace=continuous ? M.lerp(old.frame.speed,speed,a):speed;
    const pos=new V(continuous ? M.lerp(old.player.pos.x,p.pos.x,a):p.pos.x,0,-(continuous ? M.lerp(old.player.pos.y,p.pos.y,a):p.pos.y));
    const velocity=continuous ? new V((p.pos.x-old.player.pos.x)/dt,0,-(p.pos.y-old.player.pos.y)/dt):new V(p.vel?.x??0,0,-(p.vel?.y??0));
    if(continuous){facing+=M.clamp(delta(facing,p.facing??facing),-360*subDt,360*subDt);cycle+=(travel/count)/gaitProfile(pace).stride;}
    const direction=velocity.lengthSq()>.001 ? velocity.clone().normalize():new V(0,0,-1).applyAxisAngle(up,-facing*Math.PI/180);
    const profile=gaitProfile(pace),period=profile.stride/Math.max(.15,pace);
    // Planting both feet under the hips is not a phase of any running gait.
    // Below a half duty the trailing foot is dragged up by the overextension
    // rule before its scheduled lift, and because each foot then keeps its own
    // period that startup error never washes out: the two feet stay a fraction
    // of a cycle apart for the whole run. Start a runner in the only antiphase
    // arrangement a sub-half duty allows, the leading foot at the end of its
    // stance and the trailing foot in mid-swing. A walker or a standing player
    // keeps the planted start, where both feet in contact is a real phase.
    if(!plans.length){
     const first=phaseOffset(p.id)>.5?1:0, running=profile.run>.5 && pace>.5;
     // Shared with the pose solver: a running foot is planted close to underneath.
     const reach=Math.min(.48,profile.stride*profile.duty*footLead(profile.run));
     for(let i=0;i<2;i++){
      const lateral=new V(i ? .09:-.09,0,0).applyAxisAngle(up,-facing*Math.PI/180);
      const leads=(i+first)%2===0;
      if(!running){
       const point=lateral.clone().add(pos);
       plans.push({foot:{point:point.toArray(),contact:true,pitch:0,yaw:facing,step:0},from:point,start:t,land:t,next:t+(leads?0:period*.5),stride:profile.stride,duty:profile.duty,pace,yawFrom:facing,target:point.clone()});
      }else if(leads){
       const point=pos.clone().add(lateral).addScaledVector(direction,-reach);
       plans.push({foot:{point:point.toArray(),contact:true,pitch:sampleFoot(profile.duty,pace).pitch,yaw:facing,step:0},from:point.clone(),start:t,land:t,next:t,stride:profile.stride,duty:profile.duty,pace,yawFrom:facing,target:point.clone()});
      }else{
       // Half a period from its next lift, so it touches down in period*(.5-duty).
       const settle=period*(.5-profile.duty), u=M.clamp(.5/(1-profile.duty),0,1), phase=profile.duty+(1-profile.duty)*u;
       const from=pos.clone().add(lateral).addScaledVector(velocity,-period*.5).addScaledVector(direction,-reach);
       const target=pos.clone().add(lateral).addScaledVector(velocity,settle).addScaledVector(direction,reach);
       const point=from.clone().lerp(target,M.smoothstep(u,0,1));
       point.y=sampleFoot(phase,pace).lift;
       plans.push({foot:{point:point.toArray(),contact:false,pitch:sampleFoot(phase,pace).pitch,yaw:facing,step:0},from,start:t-period*.5,land:t+settle,next:t+period*.5,stride:profile.stride,duty:profile.duty,pace,yawFrom:facing,target});
      }
     }
    }
    for(let i=0;i<2;i++){
     const plan=plans[i]!,foot=plan.foot,other=plans[1-i]!;
     const lateral=new V(i ? .09:-.09,0,0).applyAxisAngle(up,-facing*Math.PI/180);
     const overextended=new V(...foot.point).distanceTo(pos)>.60;
     if(foot.contact && ((pace>.12 && t>=plan.next) || overextended) && (profile.run>.5 || other.foot.contact || overextended)){
      const recovering=pace<=.12,stepProfile=recovering ? gaitProfile(1):profile,stepPeriod=recovering ? .7:period;
      plan.from.set(...foot.point);plan.start=t;plan.stride=stepProfile.stride;plan.duty=stepProfile.duty;plan.pace=recovering ? 1:pace;plan.land=t+stepPeriod*(1-stepProfile.duty);plan.yawFrom=foot.yaw;foot.contact=false;foot.step++;plan.target=pos.clone().add(lateral).addScaledVector(velocity,plan.land-t).addScaledVector(direction,Math.min(.48,plan.stride*plan.duty*footLead(stepProfile.run))*M.smoothstep(pace,0,.3));
     }
     if(!foot.contact){
      const u=M.clamp((t-plan.start)/(plan.land-plan.start),0,1);
      const remaining=Math.max(0,plan.land-t);
      const lead=Math.min(.48,plan.stride*plan.duty*footLead(gaitProfile(plan.pace).run))*M.smoothstep(pace,0,plan.pace);
      const desired=pos.clone().add(lateral).addScaledVector(velocity,remaining).addScaledVector(direction,lead);
      // Retarget early swing continuously; the final approach has a fixed endpoint.
      if(u<.8){const change=desired.sub(plan.target);const limit=subDt*5;if(change.length()>limit)change.setLength(limit);plan.target.add(change);}
      // An abrupt turn may invalidate the frozen approach. Move the landing back
      // into the support area before allowing contact, while retaining the foot's velocity bound.
      const landingRoot=pos.clone().addScaledVector(velocity,remaining);
      const relative=plan.target.clone().sub(landingRoot).sub(lateral);
      if(relative.length()>.60 && u>.65)plan.target.copy(landingRoot).add(lateral).add(relative.setLength(.48));
      const target=plan.target;
      const blend=M.smoothstep(u,0,1),point=plan.from.clone().lerp(target,blend);
      const cyclePhase=plan.duty+(1-plan.duty)*u;
      point.y=sampleFoot(cyclePhase,plan.pace).lift;
      const movement=point.clone().sub(new V(...foot.point)),limit=subDt*Math.max(8,plan.pace*2.5+4);
      if(subDt && movement.length()>limit) point.copy(new V(...foot.point).add(movement.setLength(limit)));
      foot.point=point.toArray();foot.pitch=sampleFoot(cyclePhase,plan.pace).pitch;
      foot.yaw=plan.yawFrom+delta(plan.yawFrom,facing)*blend;
      if(u===1 && point.distanceTo(target)<.00001){foot.contact=true;foot.point[1]=0;plan.next=t+(plan.stride/Math.max(.15,plan.pace))*plan.duty;}
     }else{
      const stance=M.clamp(1-(plan.next-t)/Math.max(.001,(plan.stride/Math.max(.15,plan.pace))*plan.duty),0,1);
      foot.pitch=pace<.12 ? 0:sampleFoot(stance*plan.duty,plan.pace).pitch;
     }
    }
    samples.push({time:t,distance:(old?.frame.distance??0)+(continuous?travel*a:0),cycle,facing,speed:pace,feet:plans.map(p=>cloneFoot(p.foot))});
   }
   const end=samples.at(-1)!;result[p.id]={...end,samples};this.previous.set(p.id,{player:{...p,pos:{...p.pos}},frame:end,plans});
  }
  this.time=time;this.turn=turn;return this.last=result;
 }
 interpolate(a:MotionSample,b:MotionSample,alpha:number):MotionSample {
  if(alpha<=0)return a;if(alpha>=1)return b;
  return Object.fromEntries(Object.entries(a).map(([id,p])=>{
   const next=b[id]??p,time=M.lerp(p.time,next.time,alpha),samples=next.samples??[p,next];
   let hi=1;while(hi<samples.length-1 && samples[hi]!.time<time)hi++;
   const x=samples[Math.max(0,hi-1)]!,y=samples[Math.min(hi,samples.length-1)]!;
   const u=y.time>x.time ? M.clamp((time-x.time)/(y.time-x.time),0,1):0;
   const feet=x.feet.map((foot,i)=>{const after=y.feet[i]!;return{point:new V(...foot.point).lerp(new V(...after.point),u).toArray(),contact:foot.contact && after.contact,pitch:M.lerp(foot.pitch,after.pitch,u),yaw:foot.yaw+delta(foot.yaw,after.yaw)*u,step:u===1?after.step:foot.step};});
   return[id,{time,distance:M.lerp(p.distance,next.distance,alpha),cycle:M.lerp(x.cycle,y.cycle,u),facing:x.facing+delta(x.facing,y.facing)*u,speed:M.lerp(x.speed,y.speed,u),feet}];
  }));
 }
}
