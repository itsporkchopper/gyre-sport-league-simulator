import { MathUtils as M, Quaternion, Vector3 as V } from "three";
import { advanceStances, interpolateStances, type RecordedStance } from "./stance";
import { isRelease, recordActions, sampleActions, type RecordedActions } from "./actions";
import type { MatchSnapshot } from "../match";
import { ALIGNED, footLead, gaitProfile, leapFoot, phaseOffset, postureOf, sampleFoot, stanceHalfOf, stepLimit, STEP_REACH, TAKEOFF_LIFT, type Posture } from "./gait";
interface TrackedPlayer { id: string; pos: { x: number; y: number }; visible: boolean; facing?: number; action?: string; vel?: { x: number; y: number };
 /** How far the athlete's hips are off their standing height, m: positive through a
  * leap, negative through the crouch that loads it and the absorption that lands it.
  * Absent is an athlete on the floor, and every term keyed on it is an exact no-op
  * there. Upstream owns the curve; the track only keeps the feet honest under it. */
 lift?: number; engage?: { at: { x: number; y: number }; weight: number } | null }
export interface TrackedFoot { point: [number,number,number]; contact: boolean; pitch: number; yaw: number; step: number;
 /** How far the foot is rolled about its own long axis, positive lifting the athlete's
  * right edge of it. The gait gives an inversion -- outside edge down -- which is the
  * same shape on both feet and opposite in world terms, so the side is applied here. */
 roll: number;
 /** Where this foot is in its own cycle, [0,1): nought at the footfall, `duty` at the
  * toe-off, and back round. The planner already knows this exactly -- it is the clock
  * every step is timed on -- and nothing downstream could recover it: the pose's own
  * cycle counter starts wherever the athlete's id hashes to while the planner starts on
  * a binary lead-foot choice, so the two run half a cycle apart as often as not. Every
  * curve keyed on where a foot is in its stride was reading the wrong foot's clock, and
  * the trunk's frontal-plane list -- which was reverse-engineered out of the difference
  * of the two feet's HEIGHTS, a square wave and not a phase -- was the worst of them. */
 phase: number }
export interface MotionFrame { time: number; distance: number; cycle: number; facing: number; speed: number; feet: TrackedFoot[];
 /** Timed actions overlap the changing tactical and locomotion layers. */
 actions?: RecordedActions;
 /** Tactical posture is recorded with the feet, so replay has no render history. */
 stances?: RecordedStance[];
 /** The posture at release, frozen in athlete-local space so turning during the
  * throw cannot switch the carrying hand. Ordinary stances use world-space targets. */
 releaseStances?: RecordedStance[];
 /** Hip height off the standing gait, m, and its rate. A leap is the one part of a
  * body's path the gait curves cannot describe: they are all written against a hip
  * that never leaves its own band, and a stride's flight phase is a consequence of
  * the footfalls rather than a thing an athlete decides to do. */
 lift: number; liftRate: number;
 /** Both feet off the floor because the athlete jumped, which a stride's flight
  * phase is not: there the feet are still running their cycle. */
 airborne: boolean;
 /** Where the travel goes against the way the athlete is facing. */
 posture: Posture;
 /** World-space ground velocity and acceleration, in the viewer's frame (z is -pitch y).
  * The pose solver leans an athlete against its own acceleration -- forward into a
  * sprint start, back into a stop, and into the inside of a turn -- which is the one
  * thing a body on the ground cannot do without, and which nothing upstream carried. */
 velocity: [number,number,number]; accel: [number,number,number] }
export interface PlayerMotion extends MotionFrame { samples?: MotionFrame[] }
export type MotionSample = Record<string,PlayerMotion>;
interface StepPlan { foot: TrackedFoot; from: V; start: number; land: number; next: number; stride: number; duty: number; pace: number; yawFrom: number; pitchFrom: number; rollFrom: number; plantPitch: number; plantRoll: number;
 /** When this stance began and how long it was granted at the pace it began at. A stance
  * is a distance the body covers, not a duration. */
 planted: number; due: number; target: V;
 /** Where this foot and the hips were at the instant the athlete left the floor. A
  * leaping foot has no gait to follow: it holds its place under the body and rides
  * the leap, so it lands in the same relation to the hips it took off in. */
 air: { foot: V; body: V; lift: number; t: number } | null }
interface History { player: TrackedPlayer; frame: MotionFrame; plans: StepPlan[] }
/** Acceleration is a difference of differences, so it is the noisiest thing the track
 * publishes: at snapshot rate a single jittery position turns into a body that flinches.
 * This is the time constant that settles it, short enough that a genuine cut still
 * arrives inside a couple of frames. */
const ACCEL_TAU=.13;
/** No athlete accelerates harder than this. Anything above it is a teleport or a
 * turnover of the tracked identity, and leaning into it would be a lurch. */
const ACCEL_LIMIT=26;
/** Lift is differentiated over a snapshot interval, so it carries the same noise the
 * accelerometer does and is settled the same way. */
const LIFT_TAU=.07;
/** No athlete's hips move vertically faster than this. A single sample above it is a
 * step in the height rather than a body, and the filter below would spend a tenth of a
 * second carrying it -- which is long enough to throw an arm, because the pose keys the
 * leap's arms on this rate as well as on the height. */
const LIFT_LIMIT=6;
/** Which way an athlete is travelling relative to their facing is a direction, and a
 * direction is exactly what a velocity does not have when it passes through zero -- and
 * a slide that reverses passes through zero by definition. Read frame by frame,
 * `sideways` went 1, 0, 1 across a hard cut, and the pose answered by dropping a
 * defender's guard and pumping their arms for two frames: nine and a half metres a
 * second of hand, the largest thing in the clip. The gait a body is IN does not change
 * because its velocity crossed the origin, so the posture is settled over about a tenth
 * of a second, which is short enough that opening the hips out of a slide still lands
 * inside a couple of frames. */
const POSTURE_TAU=.10;
/** How many times its own cadence a foot's cycle phase may be wound on in a frame.
 *
 * The phase is a clock, and the things that make the planner re-time a step do not make
 * time move: a stance is re-timed against the pace the athlete has NOW, so an athlete
 * accelerating out of a walk finishes a stance planned at a stroll in seventy
 * milliseconds and the phase covers a third of a cycle in four frames -- twelve times
 * its own cadence, all of it landing in the trunk. A leap is worse: it suspends the gait
 * outright and lands with the feet half a support apart, so the phase has half a cycle
 * to make up whatever the take-off caught it at.
 *
 * The cap is measured against the cadence the athlete has now, which grows with the
 * pace, so it is half again as fast as anything a stride does on its own: a steady gait
 * publishes exactly one and is not touched at any speed. What it costs is a few frames
 * of lag on the transients it does catch, which is what a body carrying its own mass
 * through them looks like anyway. */
const PHASE_RATE=1.6;
/** How much of its own swing a foot may give up, or take on, to land half a cycle from
 * the other foot's landing. A third covers the largest offset an acceleration was
 * measured to leave (.19 of a cycle at a run) in a single step, and keeps every swing
 * at least two thirds of the one the gait wrote. */
const SYNC=.35;
const up=new V(0,1,0);
const delta=(a:number,b:number)=>((b-a+540)%360)-180;
/** The same, in cycles: the short way round from one stride phase to another. */
const cycleDelta=(a:number,b:number)=>((b-a+1.5)%1)-.5;
const wrapCycle=(x:number)=>((x%1)+1)%1;
const cloneFoot=(f:TrackedFoot):TrackedFoot=>({...f,point:[...f.point]});

/** Footsteps have their own immutable liftoff/landing times. A speed change cannot
 * turn an airborne foot into a planted foot. Dense film-time samples make scrubbing
 * independent of render history and prevent future contact events leaking backward. */
export class MotionTrack {
 private previous=new Map<string,History>();
 private time=-Infinity;
 private turn=-1;
 private last:MotionSample={};
 capture(players:TrackedPlayer[],time:number,turn:number,context?:Pick<MatchSnapshot,"ball"|"t"|"elapsedSec">):MotionSample {
  if(time===this.time && turn===this.turn)return this.last;
  const result:MotionSample={};
  for(const p of players){
   const old=this.previous.get(p.id),dt=time-this.time;
   const travel=old ? Math.hypot(p.pos.x-old.player.pos.x,p.pos.y-old.player.pos.y):0;
   const continuous=!!old && dt>0 && dt<2 && turn===this.turn && p.visible && old.player.visible && travel<=Math.max(.5,dt*12);
   const speed=continuous ? travel/dt:Math.hypot(p.vel?.x??0,p.vel?.y??0);
   let cycle=old?.frame.cycle??0,facing=continuous ? old.frame.facing:p.facing??0;
   let posture:Posture=continuous ? old.frame.posture:ALIGNED;
   const count=continuous ? Math.max(1,Math.ceil(dt*120)):1, subDt=continuous ? dt/count:0;
   const samples:MotionFrame[]=continuous ? [{...old.frame,feet:old.frame.feet.map(cloneFoot)}]:[];
   // The engine's own velocity where it exists: differentiating position twice over a
   // snapshot interval is a far worse estimate than differentiating an exact velocity once.
   const worldVel=p.vel ? new V(p.vel.x,0,-p.vel.y):(continuous ? new V((p.pos.x-old!.player.pos.x)/dt,0,-(p.pos.y-old!.player.pos.y)/dt):new V());
   const instant=continuous && dt>0 ? worldVel.clone().sub(new V(...old!.frame.velocity)).divideScalar(dt):new V();
   if(instant.length()>ACCEL_LIMIT)instant.setLength(ACCEL_LIMIT);
   const accel=continuous ? new V(...old!.frame.accel):new V();
   const oldLift=continuous ? old.frame.lift:0, newLift=p.lift??0;
   const liftInstant=M.clamp(continuous && dt>0 ? (newLift-oldLift)/dt:0,-LIFT_LIMIT,LIFT_LIMIT);
   let liftRate=continuous ? old.frame.liftRate:0;
   const plans:StepPlan[]=continuous ? old.plans:[];
   let stances=continuous ? old.frame.stances??[]:advanceStances(undefined,p,0);
   for(let j=1;j<=count;j++){
    const a=j/count,t=continuous ? this.time+dt*a:time;
    // A new action becomes known at this capture's endpoint. Carry the previous
    // intent through the interval so future tactical choices cannot leak backward.
    if(continuous)stances=advanceStances(stances,old.player,subDt);
    const pace=continuous ? M.lerp(old.frame.speed,speed,a):speed;
    const pos=new V(continuous ? M.lerp(old.player.pos.x,p.pos.x,a):p.pos.x,0,-(continuous ? M.lerp(old.player.pos.y,p.pos.y,a):p.pos.y));
    const velocity=continuous ? new V((p.pos.x-old.player.pos.x)/dt,0,-(p.pos.y-old.player.pos.y)/dt):new V(p.vel?.x??0,0,-(p.vel?.y??0));
    if(continuous)facing+=M.clamp(delta(facing,p.facing??facing),-360*subDt,360*subDt);
    const yaw=-facing*Math.PI/180;
    const forwardAxis=new V(0,0,-1).applyAxisAngle(up,yaw), rightAxis=new V(1,0,0).applyAxisAngle(up,yaw);
    const direction=velocity.lengthSq()>.001 ? velocity.clone().normalize():forwardAxis.clone();
    // Where the travel goes against the way the athlete is facing. A defender holding
    // an angle travels sideways with the chest square, and the gait that answers that
    // is a slide, not a run laid along the line of travel.
    const instantPosture=postureOf(direction.dot(rightAxis),-direction.dot(forwardAxis));
    const settle=continuous ? 1-Math.exp(-subDt/POSTURE_TAU):1;
    posture={sideways:M.lerp(posture.sideways,instantPosture.sideways,settle),
     backward:M.lerp(posture.backward,instantPosture.backward,settle)};
    if(continuous)accel.lerp(instant,1-Math.exp(-subDt/ACCEL_TAU));
    const lift=continuous ? M.lerp(oldLift,newLift,a):newLift;
    if(continuous)liftRate+=(liftInstant-liftRate)*(1-Math.exp(-subDt/LIFT_TAU));
    const aloft=lift>TAKEOFF_LIFT;
    const profile=gaitProfile(pace,posture),period=profile.stride/Math.max(.15,pace);
    // A slide holds the feet as far apart as one of them travels against the hips, so
    // every distance the planner measures off the body has to widen with it: a foot
    // parked at a slide's own base is not an overextended foot.
    const half=stanceHalfOf(pace,posture,.09);
   // Which way an inversion goes in the world: the outside edge of the right foot is on
   // the athlete's right and of the left foot on their left, so one curve serves both.
   // A slide is played on the edges too, but for a different reason -- the push is across
   // the body -- so that part is a fact about the direction of travel, not about phase.
   const edge=(i:number)=>i?-1:1;
   const slideRoll=-Math.sign(direction.dot(rightAxis))*posture.sideways*.20*M.smoothstep(pace,.2,1.4);
    const reachCap=M.lerp(STEP_REACH,Math.max(STEP_REACH,half),posture.sideways);
    // A slide's foot reaches the base plus its own excursion from the hips -- the base
    // IS the excursion plus a margin -- so a foot at full stretch is twice the base
    // out. Judged against a runner's .60 m it is overextended on nearly every frame,
    // and the rule that exists to drag a stranded foot home instead pulls both feet up
    // at once: a slide with no support phase, running a cadence a fifth too fast.
    const limit=stepLimit(profile.run);
    const overCap=M.lerp(limit,Math.max(limit,half*2+.02),posture.sideways);
    if(continuous)cycle+=(travel/count)/profile.stride;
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
     // Two feet on the floor at once is a real phase of a walk and of a slide, but not
     // the same phase for both, so each is seeded where its own stance has it -- in time
     // AND in place, which is the part that was missing. A walker used to be started
     // abreast, on the grounds that a walker's feet straddle the line of travel and so
     // starting them level costs nothing. It costs the gait: a foot the clock says is a
     // step behind, standing where the clock says it is a step in front, spends its whole
     // first stance walking backwards through two steps' worth of floor. It runs out of
     // reach before the clock lets it go, the overextension rule drags it up early, and
     // because each foot then keeps its own period from there that startup error never
     // washes out -- measured, a walker's two feet sat .36 and .64 of a cycle apart for
     // the rest of the clip instead of half and half. That is a limp, and it is what a
     // walk read as. The same trap the antiphase runner start below exists to avoid.
     const stancePhase=(leading:boolean)=>leading ? Math.max(0,profile.duty-.06):.06;
     // Shared with the pose solver: a running foot is planted close to underneath.
     const reach=Math.min(reachCap,profile.stride*profile.duty*footLead(profile.run,posture));
     for(let i=0;i<2;i++){
      const lateral=rightAxis.clone().multiplyScalar(i ? half:-half);
      const leads=(i+first)%2===0;
      if(!running){
       // How much of its own stance this foot has left, which is what makes the two lift
       // half a period apart: the leading foot is .06 of a cycle from its toe-off and the
       // trailing one a whole stance less that. A standing athlete's travel is nought at
       // every phase, so they still start abreast, exactly as they did.
       const at=stancePhase(leads),left=period*Math.max(0,profile.duty-at);
       const point=lateral.clone().add(pos).addScaledVector(direction,sampleFoot(at,pace,posture).travel);
       plans.push({foot:{point:point.toArray(),contact:true,pitch:0,yaw:facing,roll:0,step:0,phase:at},from:point,start:t,land:t,next:t+left,planted:t,due:left,stride:profile.stride,duty:profile.duty,pace,yawFrom:facing,pitchFrom:0,rollFrom:0,plantPitch:0,plantRoll:0,target:point.clone(),air:null});
      }else if(leads){
       const point=pos.clone().add(lateral).addScaledVector(direction,-reach);
       plans.push({foot:{point:point.toArray(),contact:true,pitch:sampleFoot(profile.duty,pace,posture).pitch,yaw:facing,roll:edge(i)*sampleFoot(profile.duty,pace,posture).roll,step:0,phase:profile.duty},from:point.clone(),start:t,land:t,next:t,planted:t,due:0,stride:profile.stride,duty:profile.duty,pace,yawFrom:facing,pitchFrom:0,rollFrom:0,plantPitch:0,plantRoll:0,target:point.clone(),air:null});
      }else{
       // Half a period from its next lift, so it touches down in period*(.5-duty).
       const settle=period*(.5-profile.duty), u=M.clamp(.5/(1-profile.duty),0,1), phase=profile.duty+(1-profile.duty)*u;
       const sampled=sampleFoot(phase,pace,posture);
       const from=pos.clone().add(lateral).addScaledVector(velocity,-period*.5).addScaledVector(direction,-reach);
       const target=pos.clone().add(lateral).addScaledVector(velocity,settle).addScaledVector(direction,reach);
       const point=from.clone().lerp(target,M.smoothstep(u,0,1));
       point.y=sampled.lift;
       plans.push({foot:{point:point.toArray(),contact:false,pitch:sampled.pitch,yaw:facing,roll:edge(i)*sampled.roll,step:0,phase},from,start:t-period*.5,land:t+settle,next:t+period*.5,planted:t,due:period*.5,stride:profile.stride,duty:profile.duty,pace,yawFrom:facing,pitchFrom:sampled.pitch,rollFrom:edge(i)*sampled.roll,plantPitch:0,plantRoll:0,target,air:null});
      }
     }
    }
    for(let i=0;i<2;i++){
     const plan=plans[i]!,foot=plan.foot,other=plans[1-i]!;
     const lateral=rightAxis.clone().multiplyScalar(i ? half:-half);
     // Where this foot is in its own cycle, wound on the short way round and no faster
     // than a stride ever turns. Every branch below reports where it thinks the foot is;
     // this is what the frame actually publishes.
     const advance=(wanted:number)=>{
      if(!subDt){foot.phase=wrapCycle(wanted);return;}
      const cap=subDt*PHASE_RATE*Math.max(.4,Math.max(.15,pace)/Math.max(.3,profile.stride));
      foot.phase=wrapCycle(foot.phase+M.clamp(cycleDelta(foot.phase,wanted),-cap,cap));
     };
     // A leap suspends the gait rather than bending it. There is no step to plan while
     // the hips are off their band: both feet hold the place under the body they left
     // the floor in, ride the arc, and land in that same relation to the hips -- which
     // is what makes the landing a footfall the planner can carry on from rather than
     // a pair of feet reappearing wherever a stride clock thought they should be.
     if(aloft){
      if(!plan.air)plan.air={foot:new V(...foot.point),body:pos.clone(),lift,t};
      const airborneFoot=leapFoot(Math.max(0,lift-plan.air.lift),liftRate);
      // A leap can begin on any frame of a stride, so a foot may be halfway through a
      // swing and a third of a metre off the floor when it goes. It leaves from exactly
      // where it was and gathers under the hips over the first tenth of the flight,
      // which is both what a leaping athlete does with a trailing leg and what keeps
      // the take-off frame continuous with the step it interrupted.
      const gather=M.smoothstep(t-plan.air.t,0,.14);
      const point=pos.clone().add(new V().lerpVectors(plan.air.foot.clone().sub(plan.air.body),lateral,gather));
      point.y=plan.air.foot.y*(1-gather)+airborneFoot.lift;
      foot.point=point.toArray();foot.contact=false;
      foot.pitch=M.lerp(foot.pitch,airborneFoot.pitch,gather);foot.yaw=facing;foot.roll=M.lerp(foot.roll,0,gather);
      // And it gathers in its own cycle as well as under the body, onto the phase the
      // landing will read -- which is not a footfall for both of them: the planner puts
      // the feet down half a support apart so the first step out of a leap is a step and
      // not a hop, so the stance that follows reads the trailing foot at half its duty.
      // A leap can begin on any frame of a stride; left frozen wherever the take-off
      // caught it, the phase then had up to half a cycle to make up on the single landing
      // frame, and the trunk answered with four hundred metres per second squared of
      // head. The rate cap holds what is left of it to a walk-in over a few frames.
      advance(i ? 0:profile.duty*.5);
      continue;
     }
     if(plan.air){
      // Landing keeps the attitude it came down in. Forcing the foot flat and then
      // handing it to the stance curve on the next frame put six degrees of roll into one
      // of them; a foot lands the way it was held in the air and settles from there.
      plan.air=null;foot.point[1]=0;foot.contact=true;foot.yaw=facing;
      plan.plantPitch=foot.pitch;plan.plantRoll=foot.roll;
      // Land, then let the gait start again from the feet the landing actually left,
      // half a support apart so the first step out of it is a step and not a hop.
      plan.from.set(...foot.point);plan.target.set(...foot.point);plan.start=t;plan.land=t;plan.yawFrom=facing;plan.pitchFrom=foot.pitch;plan.rollFrom=foot.roll;
      plan.stride=profile.stride;plan.duty=profile.duty;plan.pace=pace;
      plan.next=t+(profile.stride/Math.max(.15,pace))*profile.duty*(i?1:.5);plan.planted=t;plan.due=plan.next-t;
     }
     // Nor may a step be planned onto the other foot. A slide's feet lie on the line of
     // travel, so a reversal has them trade sides, and the foot coming across has to be
     // put down beside the one already there rather than on top of it. Continuous in the
     // gap, and zero once there is a shoe's width of it, which a stride always has.
     const clearOf=(target:V)=>{
      const away=target.clone().sub(new V(...other.foot.point));away.y=0;
      const gap=away.length();
      if(gap>1e-4 && gap<.20)target.add(away.setLength(.20-gap));
      // Nor onto the far side of it. A slide's feet lie on the line of travel, so a
      // reversal aims the swinging foot at where the body is going -- which is past the
      // foot already standing there. The step landed across it, and the athlete finished
      // the cut standing with its legs crossed: two shins two millimetres apart, held for
      // a tenth of a second, while the shoes themselves stayed a comfortable twelve
      // centimetres apart and said nothing about it. A reversal does not trade the feet
      // over; it trades which of them leads. The left one stays left of the right one,
      // and only a slide is held to it -- a stride's feet straddle the line of travel and
      // are never asked.
      const keep=.12*posture.sideways;
      const across=target.clone().sub(new V(...other.foot.point)).dot(rightAxis)*(i ? 1:-1);
      if(across<keep)target.addScaledVector(rightAxis,(i ? 1:-1)*(keep-across));
      return target;
     };
     const overextended=new V(...foot.point).distanceTo(pos)>overCap;
     // A foot may leave before its partner is down only if this gait HAS a flight phase.
     // Keyed on `run` instead, a slide -- whose duty cycle leaves no airtime at all --
     // was allowed the occasional single frame with both feet up, and the pose read that
     // frame as a stance ending: forty-five millimetres of pelvis up and back down again
     // inside three frames, which is the largest thing in a defensive clip.
     const airtime=1-2*profile.duty;
     if(foot.contact && ((pace>.12 && t>=plan.next) || overextended) && (airtime>.02 || other.foot.contact || overextended)){
      const recovering=pace<=.12,stepProfile=recovering ? gaitProfile(1,posture):profile,stepPeriod=recovering ? .7:period;
      // When this foot lands: its own swing, pulled towards half a cycle from the OTHER
      // foot's landing -- the one it has just made, or the one it is about to make.
      // Each foot used to be timed off nothing but its own last footfall, and the two
      // clocks had no reason to agree: a standing start lifts the second foot when the
      // first one lands, an acceleration shortens every stance against the pace the
      // athlete has NOW while the swing already in the air keeps the length it was
      // planned with, and each of those leaves the feet somewhere other than half a
      // cycle apart -- for good, because from there each foot keeps its own period.
      // Measured over a match, 72% of consecutive running steps differed by more than
      // a third in duration and the two feet sat anywhere from lock-step to antiphase.
      // That is a gallop, and on a floor where everyone starts from standing it was
      // everyone. A body cannot do this: the swing leg lands off the support leg's
      // push, so the landing is timed against the other foot, and one step is enough
      // to put a stride back in phase. The correction is bounded so a swing is never
      // asked to be less than two thirds of itself, which a leg cannot do either.
      const swing=stepPeriod*(1-stepProfile.duty);
      const anchored=other.foot.contact ? t-other.planted<stepPeriod:true;
      const wanted=(other.foot.contact ? other.planted:other.land)+stepPeriod*.5;
      const landing=t+swing+(anchored ? M.clamp(wanted-t-swing,-SYNC*swing,SYNC*swing):0);
      plan.from.set(...foot.point);plan.start=t;plan.stride=stepProfile.stride;plan.duty=stepProfile.duty;plan.pace=recovering ? 1:pace;plan.land=landing;plan.yawFrom=foot.yaw;plan.pitchFrom=foot.pitch;plan.rollFrom=foot.roll;foot.contact=false;foot.step++;plan.target=clearOf(pos.clone().add(lateral).addScaledVector(velocity,plan.land-t).addScaledVector(direction,Math.min(reachCap,plan.stride*plan.duty*footLead(stepProfile.run,posture))*M.smoothstep(pace,0,.3)));
     }
     if(!foot.contact){
      const u=M.clamp((t-plan.start)/(plan.land-plan.start),0,1);
      const remaining=Math.max(0,plan.land-t);
      const lead=Math.min(reachCap,plan.stride*plan.duty*footLead(gaitProfile(plan.pace,posture).run,posture))*M.smoothstep(pace,0,plan.pace);
      const desired=pos.clone().add(lateral).addScaledVector(velocity,remaining).addScaledVector(direction,lead);
      // Retarget early swing continuously; the final approach has a fixed endpoint.
      if(u<.8){const change=clearOf(desired).sub(plan.target);const limit=subDt*5;if(change.length()>limit)change.setLength(limit);clearOf(plan.target.add(change));}
      // An abrupt turn may invalidate the frozen approach. Move the landing back
      // into the support area before allowing contact, while retaining the foot's velocity bound.
      const landingRoot=pos.clone().addScaledVector(velocity,remaining);
      const relative=plan.target.clone().sub(landingRoot).sub(lateral);
      if(relative.length()>overCap && u>.65)plan.target.copy(landingRoot).add(lateral).add(relative.setLength(reachCap));
      const target=plan.target;
      const blend=M.smoothstep(u,0,1),point=plan.from.clone().lerp(target,blend);
      const cyclePhase=plan.duty+(1-plan.duty)*u;
      point.y=sampleFoot(cyclePhase,plan.pace,posture).lift;
      // A swing foot passing close to the other one goes over it rather than through it.
      // What a slide leaves for it to pass is a centimetre and a half of skim, and two
      // shoes are twelve centimetres wide; a stride's feet straddle the line of travel
      // and never come near enough to need it.
      const beside=Math.hypot(point.x-other.foot.point[0],point.z-other.foot.point[2]);
      point.y=Math.max(point.y,.075*(1-M.smoothstep(beside,.06,.19)));
      const movement=point.clone().sub(new V(...foot.point)),limit=subDt*Math.max(8,plan.pace*2.5+4);
      if(subDt && movement.length()>limit) point.copy(new V(...foot.point).add(movement.setLength(limit)));
      // The arc is the one the step was launched with -- a speed change may not turn an
      // airborne foot into a planted one -- but how the foot is HELD is a fact about the
      // athlete now, so the pitch and the roll are sampled at the current pace. A foot
      // planted at a standstill kept the pace it was planted at, so it lay flat through
      // its whole stance and then took a fifty-degree push-off on the frame it lifted:
      // ten centimetres of ankle in one frame, and a knee that snapped through the
      // hip-to-ankle line with it, on the first stride out of every start.
      foot.point=point.toArray();
      // And it leaves the floor pointed the way it was ON the floor. The swing curve
      // starts at the toe-off angle, which is where a stance that ran its course leaves
      // the foot -- but a step can be launched early, by a foot the stride has left
      // behind rather than by the clock, and then the foot was still flat. It answered
      // by taking the whole fifty-four degrees in one frame: six thousand degrees a
      // second, on the stride out of every leap landing. The yaw has always been carried
      // across this seam; the pitch and the roll are the same fact about the same foot.
      // The one number the pose cannot work out for itself. A swing is a Hermite that is
      // fast through the middle and slow at both ends, and it runs BACKWARDS over its
      // first sixth and overshoots its landing over its last eighth, so a phase read off
      // where the foot is stalls either side of every footfall. Here it is simply the
      // clock the step is being played on.
      advance(cyclePhase);
      const held=sampleFoot(cyclePhase,pace,posture),leaving=M.smoothstep(u,0,.16);
      foot.pitch=M.lerp(plan.pitchFrom,held.pitch,leaving);
      foot.roll=M.lerp(plan.rollFrom,edge(i)*held.roll+slideRoll,leaving);
      foot.yaw=plan.yawFrom+delta(plan.yawFrom,facing)*blend;
      if(u===1 && point.distanceTo(target)<.00001){foot.contact=true;foot.point[1]=0;plan.next=t+(plan.stride/Math.max(.15,plan.pace))*plan.duty;plan.planted=t;plan.due=plan.next-t;
       plan.plantPitch=foot.pitch;plan.plantRoll=foot.roll;}
     }else{
      // A stance is a distance the body covers, not a duration. A foot planted at a
      // stroll and left down on a clock set at that pace is still down when the athlete
      // has accelerated a metre and a half past it: the planner then drags it home on
      // the overextension rule and the pose solver skids it six centimetres getting
      // there. What is left of the stance is re-timed against the pace the athlete has
      // NOW. Only ever shorter -- a foot that slows down is a foot pushing off, not one
      // glued to the floor -- and at a steady pace this is the number it always was.
      const sooner=Math.min(1,plan.pace/Math.max(.15,pace));
      plan.next=plan.planted+plan.due*sooner;
      const stance=M.clamp(1-(plan.next-t)/Math.max(.001,(plan.stride/Math.max(.15,plan.pace))*plan.duty*sooner),0,1);
      // Against the duty the athlete has NOW, not the one the step was planned with. A
      // stance is a fraction of a cycle and the cycle changes shape as the pace does: a
      // foot planted at a walk's .62 and still down at a run's .34 was sampling a sixth
      // of a metre PAST the toe-off, on the swing half of the curve, and came back up
      // twenty degrees while it was still on the floor.
      advance(stance*profile.duty);
      const planted=sampleFoot(stance*profile.duty,pace,posture),settled=M.smoothstep(stance,0,.14);
      foot.pitch=M.lerp(plan.plantPitch,planted.pitch,settled);
      foot.roll=M.lerp(plan.plantRoll,edge(i)*planted.roll+slideRoll,settled);
     }
    }
    samples.push({time:t,distance:(old?.frame.distance??0)+(continuous?travel*a:0),cycle,facing,speed:pace,feet:plans.map(p=>cloneFoot(p.foot)),
     lift,liftRate,airborne:aloft,posture,stances,releaseStances:continuous?old.frame.releaseStances:undefined,
     actions:sampleActions(continuous?old.frame.actions:undefined,t),
     velocity:(continuous ? new V(...old!.frame.velocity).lerp(worldVel,a):worldVel).toArray(),accel:accel.toArray()});
   }
   const end=samples.at(-1)!;
   if(isRelease(p.action)) {
    const flight=context?.ball.flight, lastRelease=continuous?old.frame.actions?.release:undefined;
    const newFlight=flight?.by===p.id && (flight.releaseT!==lastRelease?.releaseT || flight.timeBase!==lastRelease?.timeBase);
    if(continuous && (!isRelease(old.player.action) || old.player.action!==p.action || newFlight)) {
     const inverse=new Quaternion().setFromAxisAngle(up,end.facing*Math.PI/180),position=new V(p.pos.x,0,-p.pos.y);
     end.releaseStances=stances.map(s=>({...s,at:new V(...s.at).sub(position).applyQuaternion(inverse).toArray()}));
    }
   } else end.releaseStances=undefined;
   end.actions=recordActions(continuous?old.frame.actions:undefined,p,continuous?old.player.action:undefined,time,end.releaseStances,context);
   result[p.id]={...end,samples};this.previous.set(p.id,{player:{...p,pos:{...p.pos},engage:p.engage?{weight:p.engage.weight,at:{...p.engage.at}}:undefined},frame:end,plans});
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
   const feet=x.feet.map((foot,i)=>{const after=y.feet[i]!;return{point:new V(...foot.point).lerp(new V(...after.point),u).toArray(),contact:foot.contact && after.contact,pitch:M.lerp(foot.pitch,after.pitch,u),roll:M.lerp(foot.roll,after.roll,u),yaw:foot.yaw+delta(foot.yaw,after.yaw)*u,step:u===1?after.step:foot.step,
    // A cycle wraps at the footfall, so it is carried across the seam the way the yaw is
    // rather than averaged through it: a plain lerp over a footfall runs the phase
    // backwards through the whole stride in one frame.
    phase:wrapCycle(foot.phase+cycleDelta(foot.phase,after.phase)*u)};});
   const pair=(a:[number,number,number],b:[number,number,number]):[number,number,number]=>[M.lerp(a[0],b[0],u),M.lerp(a[1],b[1],u),M.lerp(a[2],b[2],u)];
   return[id,{time,distance:M.lerp(p.distance,next.distance,alpha),cycle:M.lerp(x.cycle,y.cycle,u),facing:x.facing+delta(x.facing,y.facing)*u,speed:M.lerp(x.speed,y.speed,u),feet,
    lift:M.lerp(x.lift,y.lift,u),liftRate:M.lerp(x.liftRate,y.liftRate,u),
    // Airborne is a fact about the feet, not a number to average: an athlete is off
    // the floor only while both of the frames either side of this one say so.
    airborne:x.airborne && y.airborne,
    posture:{sideways:M.lerp(x.posture.sideways,y.posture.sideways,u),backward:M.lerp(x.posture.backward,y.posture.backward,u)},
    stances:interpolateStances(x.stances??[],y.stances??[],u),
    releaseStances:u===1?y.releaseStances:x.releaseStances,
    actions:sampleActions(u===1?y.actions:x.actions,time),
    velocity:pair(x.velocity,y.velocity),accel:pair(x.accel,y.accel)}];
  }));
 }
}
