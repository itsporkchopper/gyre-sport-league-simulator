import { RIG } from "../src/rig/dimensions";
import { describe, expect, it } from "vitest";
import { solvePose } from "../src/rig/pose";
import { ALIGNED, gaitProfile, postureOf, sampleFoot } from "../src/rig/gait";

describe("locomotion contracts",()=>{
 it("keeps fixed-length legs through full walk, jog, run and sprint cycles",()=>{
  let worst=0, where='';
  for(const speed of [.1,.5,1.4,2,2.5,3,4,6,8]) for(let step=0;step<500;step++) {
   const p=solvePose({id:'leg-audit',speed,distance:0,cycle:step/500,time:0,action:'run'});
   for(let i=0;i<2;i++) {
    const error=Math.abs(p.knees[i]!.distanceTo(p.ankles[i]!)-RIG.shin);
    if(error>worst){worst=error;where=`${speed} m/s phase ${p.phase}`;}
   }
  }
  expect(worst,where).toBeLessThan(.001);
 });
 it("uses plausible cadence rather than speeding up short shuffling strides",()=>{
  expect(gaitProfile(1.4).cadence).toBeGreaterThan(95);
  expect(gaitProfile(1.4).cadence).toBeLessThan(130);
  expect(gaitProfile(4).cadence).toBeGreaterThan(140);
  expect(gaitProfile(4).cadence).toBeLessThan(210);
  expect(gaitProfile(8).cadence).toBeLessThan(280);
 });
 it("keeps the swing foot low as it reaches the landing point",()=>{
  // A symmetric arch held the foot a quarter of a metre up while it was already
  // reaching forward, which is a marching step rather than a stride.
  // The bound is inclusive because `archOf` is exactly normalised: the arch reaches its
  // authored amplitude and no more, where the sine-of-a-power it replaced peaked a
  // little under one and left the ceiling looking like slack it never had.
  for(const [speed,ceiling] of [[1.4,.18],[4,.34],[8,.42]] as const) {
   const {duty}=gaitProfile(speed);
   const at=(u:number)=>sampleFoot(duty+(1-duty)*u,speed).lift;
   const peak=Math.max(...Array.from({length:101},(_,i)=>at(i/100)));
   expect(peak,`${speed} m/s peak`).toBeLessThanOrEqual(ceiling);
   expect(at(.85)/peak,`${speed} m/s late swing`).toBeLessThan(.36);
   expect(Math.max(...Array.from({length:35},(_,i)=>at(i/100)))).toBeGreaterThan(peak*.5);
  }
 });
 it("plants a running foot near the hips rather than out in front of them",()=>{
  for(const speed of [4,8]) {
   const {duty}=gaitProfile(speed);
   const ahead=sampleFoot(0,speed).travel, behind=sampleFoot(duty-1e-6,speed).travel;
   expect(ahead,`${speed} m/s plant`).toBeGreaterThan(0);
   expect(ahead,`${speed} m/s overstride`).toBeLessThan(-behind*.75);
  }
  // A walk is lopsided the same way and for the same reason, if less severely. It used
  // to be asserted symmetric about the hips, and symmetric is past what a leg reaches
  // in front: the hips are high at a footfall and low at the drive, so the half of the
  // stance a foot may spend ahead is the smaller one in every gait, not just in a run.
  const walk=gaitProfile(1.4);
  const ahead=sampleFoot(0,1.4).travel, behind=-sampleFoot(walk.duty-1e-6,1.4).travel;
  expect(ahead,"walk plant").toBeLessThan(behind);
  expect(ahead/behind,"walk is not a run").toBeGreaterThan(.65);
 });
 it("drives the hands to chest height at running speed",()=>{
  for(const [speed,height] of [[4,1.20],[8,1.25]] as const) {
   const arc=Array.from({length:120},(_,i)=>solvePose({id:"arm-audit",speed,distance:0,cycle:i/120,time:0,action:"run"}));
   const shoulder=arc[0]!.shoulders[1]!.y;
   // Allow a millimetre at the height boundary; chest stabilization removes the
   // small extra lift the hand previously borrowed from the torso's lateral roll.
   expect(Math.max(...arc.flatMap(p=>p.hands.map(h=>h.y))),`${speed} m/s forward swing`).toBeGreaterThan(height-.001);
   expect(Math.max(...arc.flatMap(p=>p.hands.map(h=>h.y))),`${speed} m/s over the shoulder`).toBeLessThan(shoulder+.10);
   expect(Math.min(...arc.flatMap(p=>p.hands.map(h=>h.y))),`${speed} m/s backswing`).toBeLessThan(.95);
  }
 });
 it("preserves foot velocity at lift-off and contact",()=>{
  for(const speed of [1.4,4,8]) {
   const {duty,stride}=gaitProfile(speed), e=1e-5;
   const derivative=(p:number)=>(sampleFoot(p+e,speed).travel-sampleFoot(p-e,speed).travel)/(2*e);
   expect(derivative(duty)).toBeCloseTo(-stride,2);
   const wrap=(sampleFoot(e,speed).travel-sampleFoot(1-e,speed).travel)/(2*e);
   expect(wrap).toBeCloseTo(-stride,2);
  }
 });
});

import { sampleScenario, SCENARIOS } from "../src/playerlab/scenarios";
import { CLIPS, sampleClip } from "../src/playerlab/clips";
import { Vector3 } from "three";
describe("upper-body stability during locomotion",()=>{
 it.each([.15,.2,.4,.7,1.4,2.2])("holds a steady crouched press while walking forward at %s m/s",speed=>{
  for(const recorded of [false,true]) {
   const poses=Array.from({length:480},(_,frame)=>{
    const time=2+frame/120;
    const input=sampleClip('press',time,speed,'crouched-walk').input;
    if(recorded) {
     const locomotion=sampleScenario('steadyRun',time,speed,'crouched-walk').input;
     input.footTargets=locomotion.footTargets;
     input.cycle=locomotion.cycle;
    }
    return solvePose(input);
   });
   const forward=poses.map(p=>p.head.z);
   const pitch=poses.map(p=>{
    const up=new Vector3(0,1,0).applyQuaternion(p.chestQuat);
    return Math.atan2(-up.z,up.y);
   });
   const label=recorded?'recorded':'canonical';
   expect(Math.max(...forward)-Math.min(...forward),`${label} repeated forward lunge`).toBeLessThan(.03);
   expect(Math.max(...pitch)-Math.min(...pitch),`${label} trunk rocking`).toBeLessThan(.025);
   // Keep the crouch and forward pressure rather than replacing the pose with idle.
   expect(Math.max(...poses.map(p=>p.pelvis.y)),`${label} crouch`).toBeLessThan(RIG.standHip-.04);
   expect(Math.min(...poses.map(p=>p.pelvis.z-p.chest.z)),`${label} forward lean`).toBeGreaterThan(.08);
  }
 });
 it.each(['mark','guard','press'])("settles standing sway once a slow %s starts stepping forward",clip=>{
  for(const speed of [.15,.2]) {
   const poses=Array.from({length:720},(_,frame)=>{
    const time=2+frame/120;
    const input=sampleClip(clip,time,speed,'slow-crouch').input;
    const locomotion=sampleScenario('steadyRun',time,speed,'slow-crouch').input;
    return solvePose({...input,footTargets:locomotion.footTargets,cycle:locomotion.cycle});
   });
   const range=(values:number[])=>Math.max(...values)-Math.min(...values);
   // Include pelvis translation: measuring only head relative to hips hides idle sway.
   expect(range(poses.map(p=>p.pelvis.x)),`${speed} m/s hip sway`).toBeLessThan(.02);
   expect(range(poses.map(p=>p.head.x)),`${speed} m/s head sway`).toBeLessThan(.04);
  }
 });
 it.each([1.4,2.8,4,8])("keeps the torso from rocking with alternating hip drops at %s m/s",speed=>{
  // Catch the chest inheriting and amplifying each alternating hip drop. Check both
  // preview cycles and the recorded footfalls used by the broadcast.
  for(const recorded of [false,true]) {
   const poses=Array.from({length:360},(_,frame)=>solvePose(recorded
    ? sampleScenario('steadyRun',2+frame/120,speed,'torso-stability').input
    : {id:'torso-stability',speed,distance:0,cycle:frame/120,time:0,action:'run'}));
   const range=(values:number[])=>Math.max(...values)-Math.min(...values);
   const chestRoll=poses.map(p=>{
    // Shoulder endpoints also rise independently with arm swing; measure the torso.
    const axis=new Vector3(1,0,0).applyQuaternion(p.chestQuat);
    return Math.atan2(axis.y,Math.hypot(axis.x,axis.z))*180/Math.PI;
   });
   const label=recorded?'recorded':'canonical';
   expect(range(chestRoll),`${label} chest roll`).toBeLessThan(1);
   // Retain the small travel from turning a forward-leaning trunk with the arms,
   // while rejecting the 13–18 cm sway caused by passing hip roll into the chest.
   expect(range(poses.map(p=>p.head.x-p.pelvis.x)),`${label} head sway`).toBeLessThan(.08);
   // Stabilizing the upper body must still leave an articulated, alternating gait.
   expect(range(poses.map(p=>p.hips[1]!.y-p.hips[0]!.y)),`${label} hip motion`).toBeGreaterThan(.025);
   for(const side of [0,1]) expect(poses.some(p=>p.contacts[side])&&poses.some(p=>!p.contacts[side])).toBe(true);
  }
 });
});

describe("recorded locomotion scenarios",()=>{
 it.each([1.4,4,6,8])("preserves the authored support rhythm in production at %s m/s",speed=>{
  let flight=0, samples=0, landings=0;
  let before=[false,false];
  for(let frame=120;frame<8*120;frame++){
   const sample=sampleScenario('steadyRun',frame/120,speed,'support-rhythm');
   const contacts=sample.input.footTargets!.map(f=>f.contact);
   if(contacts.every(c=>!c))flight++;
   for(let i=0;i<2;i++)if(contacts[i]&&!before[i])landings++;
   before=contacts;samples++;
  }
  expect(flight/samples).toBeCloseTo(Math.max(0,1-2*gaitProfile(speed).duty),1);
  expect(Math.abs(landings/7*60-gaitProfile(speed).cadence)).toBeLessThan(20);
 });
 // Every clip at one speed, including the ones no athlete would run at that speed:
 // a slide at 4 m/s is a gait a body cannot hold, and the rig still may not tear.
 it.each(['startStop','brake','accelerate','turnLeft','turnRight','carryTurn',
  'strafeLeft','strafeRight','slideCut','backpedal','openUp','leap','standingLeap'])("keeps the %s sequence continuous, grounded and anatomically rigid",(clip)=>{
  let previous:ReturnType<typeof solvePose>|undefined,oldPosition=new Vector3(),oldHeading=0;
  for(let f=0;f<=8*120;f++){
   const sampled=sampleScenario(clip,f/120,4,'scenario-test'),p=solvePose(sampled.input);
   for(let i=0;i<2;i++){
    expect(p.feet[i]!.y).toBeGreaterThanOrEqual(-1e-6);
    expect(p.hips[i]!.distanceTo(p.knees[i]!)).toBeCloseTo(RIG.thigh,6);
    expect(p.knees[i]!.distanceTo(p.ankles[i]!)).toBeCloseTo(RIG.shin,6);
    if(previous){
     const before=previous.feet[i]!.clone().applyAxisAngle(new Vector3(0,1,0),-oldHeading*Math.PI/180).add(oldPosition);
     const after=p.feet[i]!.clone().applyAxisAngle(new Vector3(0,1,0),-sampled.heading*Math.PI/180).add(sampled.position);
     expect(after.distanceTo(before)).toBeLessThan(.15);
    }
   }
   previous=p;oldPosition=sampled.position;oldHeading=sampled.heading;
  }
  if(clip==='startStop'||clip==='brake'){
   expect(previous!.contacts).toEqual([true,true]);
   expect(previous!.feet.every(f=>f.y<.001)).toBe(true);
  }
 });
 it("reconstructs the same foot placements after scrubbing backward",()=>{
  const first=sampleScenario('turnLeft',3.45,4,'scrub');
  sampleScenario('turnLeft',7.8,4,'scrub');
  expect(sampleScenario('turnLeft',3.45,4,'scrub')).toEqual(first);
 });
});

describe("the body against its own momentum",()=>{
 const frames=(clip:string,speed:number)=>Array.from({length:6*120},(_,i)=>{
  const sampled=sampleScenario(clip,1+i/120,speed,'dynamics');
  return {sampled,pose:solvePose(sampled.input)};
 });
 it.each([['steadyRun',4],['steadySprint',7]] as const)("carries the hips in phase with the %s footfalls it was given",(clip,speed)=>{
  // The bob used to be a curve in the stride clock while the feet were placed by the
  // step planner, and the two clocks are unrelated: the cycle counter starts wherever
  // the id hashes to and the planner starts a runner on a binary lead-foot choice. They
  // ran about half a cycle apart, so the hips rose through a planted stance and sank
  // through mid-flight. Both are now read off the feet, so the highest the hips ever get
  // with a foot down is the lowest they ever get with both feet up: toe-off.
  const all=frames(clip,speed);
  const heights=all.map(f=>f.pose.pelvis.y);
  const planted=all.filter(f=>f.pose.contacts.some(Boolean)).map(f=>f.pose.pelvis.y);
  const airborne=all.filter(f=>!f.pose.contacts.some(Boolean)).map(f=>f.pose.pelvis.y);
  const mean=(a:number[])=>a.reduce((x,y)=>x+y,0)/a.length;
  expect(airborne.length).toBeGreaterThan(60);
  // Stated as where the extremes ARE rather than as "every planted frame is below every
  // airborne one". That stronger form only held while the crossover sat exactly on the
  // contact flag, and it no longer does: the hips sit into the end of their own push and
  // come back up a few frames into the flight, so the trough is just past the boundary
  // and the frames on the way down to it are planted. What the test is for is the phase,
  // and a curve half a cycle out -- which is what it was written against -- puts the
  // peak in a stance and the trough in mid-flight, and fails both of these outright.
  expect(Math.max(...heights),"the hips are highest off the floor").toBe(Math.max(...airborne));
  expect(Math.min(...heights),"and lowest on it").toBe(Math.min(...planted));
  // And ride higher through a flight than through a stance by a real margin rather than
  // by rounding, over an excursion a running pelvis is measured to have.
  expect(mean(airborne)-mean(planted)).toBeGreaterThan(.006);
  expect(Math.max(...airborne)-Math.min(...planted)).toBeGreaterThan(.07);
 });
 it.each([['steadyJog',2.8],['steadyRun',4],['steadySprint',7]] as const)("lifts the hips of a %s once per step, not twice",(clip,speed)=>{
  // A running pelvis is lowest under the middle of a stance and highest in the middle
  // of the flight, and between one footfall and the next it goes up once and comes
  // down once. Measured, it used to go up twice: a hump at the end of the stance, a dip
  // at the toe-off, and then a forty-millimetre spike in the middle of the flight, over
  // six frames and back -- seven times gravity, for a body that is in the air and under
  // gravity alone. Two rises a step is a hop on every stride.
  const all=frames(clip,speed);
  const falls:number[]=[];
  for(let i=1;i<all.length;i++)for(let k=0;k<2;k++)if(all[i]!.pose.contacts[k]&&!all[i-1]!.pose.contacts[k])falls.push(i);
  expect(falls.length).toBeGreaterThan(8);
  for(let j=1;j<falls.length;j++){
   const y=all.slice(falls[j-1]!,falls[j]!+1).map(f=>f.pose.pelvis.y);
   // A rise is a climb that follows a fall of more than a centimetre from the last
   // peak. The hop this exists to catch fell four between its two humps; the tick the
   // reach relief leaves at a toe-off, which is the seam `docs/animation-research.md`
   // records as a trade, falls under half of one.
   let rises=0,high=y[0]!,fallen=true;
   for(let i=1;i<y.length;i++){
    if(y[i]!>y[i-1]!){ if(fallen){rises++;fallen=false;} high=Math.max(high,y[i]!); }
    else if(high-y[i]!>.010){ fallen=true; high=y[i]!; }
   }
   expect(rises,`${clip} step ${j} at ${(1+falls[j-1]!/120).toFixed(2)}s`).toBe(1);
  }
 });
 it.each([['accelerate',4,4.5],['startStop',4,3.2],['accelerate',7,4.5]] as const)("brings the feet back to half a cycle apart after %s at %s m/s",(clip,speed,from)=>{
  // Each foot used to be timed off its own last landing and nothing else, so whatever
  // offset a standing start or an acceleration left between the two was kept for good:
  // measured over a match, 72% of consecutive running steps differed by more than a
  // third in duration, with the feet anywhere from lock-step to antiphase. That is a
  // gallop, and on a floor where every athlete starts from standing it was every athlete.
  const all=frames(clip,speed);
  // From a second and a half after the pace settles, which is a few strides.
  const settled=all.filter(f=>f.sampled.input.speed>2.5 && 1+all.indexOf(f)/120>from);
  expect(settled.length).toBeGreaterThan(90);
  for(const f of settled){
   const [a,b]=f.sampled.input.footTargets!.map(t=>t.phase!);
   const apart=((b!-a!)%1+1)%1;
   expect(Math.abs(apart-.5),`${clip} at ${(1+all.indexOf(f)/120).toFixed(2)}s`).toBeLessThan(.06);
  }
  // And the steps are even: one footfall to the next takes the same time whichever
  // foot it is.
  const falls:number[]=[];
  for(let i=1;i<all.length;i++)if(1+i/120>from && all[i]!.sampled.input.speed>2.5)for(let k=0;k<2;k++)if(all[i]!.pose.contacts[k]&&!all[i-1]!.pose.contacts[k])falls.push(i);
  for(let j=2;j<falls.length;j++){
   const p=falls[j-1]!-falls[j-2]!,q=falls[j]!-falls[j-1]!;
   expect(Math.max(p,q)/Math.min(p,q),`${clip} steps at ${(1+falls[j-2]!/120).toFixed(2)}s`).toBeLessThan(1.2);
  }
 });
 it.each(['steadyWalk','steadyRun','steadySprint','accelerate','brake','turnLeft','startStop'])("moves the hips of %s at a speed a body could",(clip)=>{
  // A hip that covers five centimetres in a sixtieth of a second is a pop, whatever
  // curve produced it. Everything here is a real take-off or a real landing.
  const all=frames(clip,clip==='steadyWalk'?1.4:5);
  let worst=0;
  for(let i=1;i<all.length;i++)worst=Math.max(worst,Math.abs(all[i]!.pose.pelvis.y-all[i-1]!.pose.pelvis.y)*120);
  expect(worst,`${clip} vertical rate`).toBeLessThan(4.5);
 });
 it("banks into a turn instead of rounding it bolt upright",()=>{
  // Lean is the athlete's own centripetal acceleration, atan(a/g), and a four metre a
  // second bend through ninety degrees in two seconds asks for about seventeen degrees.
  const lean=(clip:string)=>{
   const at=frames(clip,4).filter(f=>f.sampled.input.accel!.length()>2.5);
   expect(at.length,`${clip} has a measured bend`).toBeGreaterThan(60);
   return at.map(f=>f.pose.chest.x-f.pose.pelvis.x);
  };
  expect(Math.min(...lean('turnLeft'))).toBeLessThan(-.10);
  expect(Math.max(...lean('turnRight'))).toBeGreaterThan(.10);
  // A steady run has no bend to lean into, and the gait's own roll is far smaller.
  expect(Math.max(...frames('steadyRun',4).map(f=>Math.abs(f.pose.chest.x-f.pose.pelvis.x)))).toBeLessThan(.08);
 });
 it("drives forward out of a start and sits back into a stop",()=>{
  const trunk=(clip:string,speed:number)=>frames(clip,speed).map(f=>f.pose.chest.z-f.pose.pelvis.z);
  const cruise=trunk('steadyRun',4);
  const settled=(cruise.reduce((a,b)=>a+b,0))/cruise.length;
  expect(Math.min(...trunk('accelerate',5)),"driving out").toBeLessThan(settled-.06);
  expect(Math.max(...trunk('brake',5)),"sitting into the brake").toBeGreaterThan(settled+.10);
 });
});

describe("carrying does not disturb the gait",()=>{
 const ball=new Vector3(0,1.7,0);
 it("leaves the footfalls of a running athlete where they were",()=>{
  // A ball may not rewrite the stride. What is left is the millimetre the tucked
  // carry costs the pelvis, which reaches the feet only through the overextension
  // correction at the very end of a stride.
  for(const speed of [4,7]) for(let i=0;i<120;i++){
   const base=solvePose({id:"carry-gait",speed,distance:0,cycle:i/120,time:i/120,action:"run"});
   const laden=solvePose({id:"carry-gait",speed,distance:0,cycle:i/120,time:i/120,action:"carry",ball});
   expect(laden.contacts,`${speed} m/s contacts`).toEqual(base.contacts);
   expect(laden.phase,`${speed} m/s phase`).toBe(base.phase);
   for(let f=0;f<2;f++)expect(laden.feet[f]!.distanceTo(base.feet[f]!),`${speed} m/s foot ${f}`).toBeLessThan(.01);
  }
 });
 it("carries a turn without freezing the trunk or the free arm",()=>{
  const poses=Array.from({length:8*120+1},(_,f)=>solvePose(sampleScenario('carryTurn',f/120,4,'carry-turn').input));
  const twist=poses.map(p=>p.chest.x-p.pelvis.x);
  // The reach solve used to assign the trunk outright, so a carrier had no pelvic
  // rotation and no shoulder counter-rotation for the whole clip.
  expect(Math.max(...twist)-Math.min(...twist)).toBeGreaterThan(.04);
  const free=poses[0]!.carry!.x>0 ? 0:1;
  const swing=Math.max(...poses.map(p=>p.hands[free]!.distanceTo(p.shoulders[free]!)));
  expect(swing).toBeGreaterThan(.5);
  for(const p of poses){
   expect(Math.min(...p.hands.map(h=>h.distanceTo(p.carry!)))).toBeLessThan(.16);
   expect(p.head.distanceTo(p.carry!)).toBeGreaterThan(.30);
  }
 });
});

describe("travelling somewhere other than straight ahead",()=>{
 const side=(x:number,z:number)=>postureOf(x,z);
 const slide=(speed:number,x=1)=>Array.from({length:240},(_,i)=>solvePose({id:"slide-audit",speed,distance:0,cycle:i/240,time:i/120,action:"run",moveDirection:new Vector3(x,0,0)}));
 it("never swings one foot of a slide through the other, at any speed a slide runs",()=>{
  // The line of travel is the line between the feet, so a slide is the one gait where
  // a swing foot passing its partner passes through it. Nothing else in the rig stops it.
  for(const speed of [.4,.8,1.2,1.8,2.5,4]) for(const x of [1,-1]) {
   let closest=Infinity;
   for(const p of slide(speed,x)) closest=Math.min(closest,p.feet[1]!.x-p.feet[0]!.x);
   expect(closest,`${speed} m/s slide`).toBeGreaterThan(.10);
  }
 });
 it("keeps a foot on the floor through a slide and a backpedal",()=>{
  // A slide with a flight phase is a run being played sideways: the whole point of it
  // is that the athlete can go back the other way on the step they are standing on.
  for(const [direction,speed] of [[new Vector3(1,0,0),1.2],[new Vector3(-1,0,0),1.2],[new Vector3(0,0,1),2.2]] as const) {
   const cycle=Array.from({length:240},(_,i)=>solvePose({id:"support-audit",speed,distance:0,cycle:i/240,time:0,action:"run",moveDirection:direction}));
   expect(cycle.filter(p=>!p.contacts.some(Boolean)).length,`${direction.toArray()} at ${speed}`).toBe(0);
  }
  expect(gaitProfile(1.2,side(1,0)).duty).toBeGreaterThan(.5);
  expect(gaitProfile(2.2,side(0,1)).duty).toBeGreaterThan(.5);
 });
 it("holds a slide to a base a hip opens rather than to a split",()=>{
  // A slide answers more speed with cadence, because its step length and its base are
  // the same measurement. Without that bound the base grows without limit and the legs
  // stop reaching the floor long before the gait stops being asked for.
  for(const speed of [1,2,3,5]) {
   const widest=Math.max(...slide(speed).map(p=>p.feet[1]!.x-p.feet[0]!.x));
   expect(widest,`${speed} m/s base`).toBeLessThan(1.45);
   for(const p of slide(speed)) for(let i=0;i<2;i++)
    expect(p.hips[i]!.distanceTo(p.ankles[i]!),`${speed} m/s reach`).toBeLessThan(RIG.thigh+RIG.shin);
  }
 });
 it("keeps the shoulders square through a slide and the arms out of the run's swing",()=>{
  // Counter-rotation is what a stride does to stay balanced against its own legs. A
  // slide has no such legs, and a chest that turns off what it is guarding has given
  // up the only thing the gait was chosen for. Measured between the shoulder line and
  // the hip line, which is the twist itself rather than a consequence of it.
  const yawOf=(a:Vector3,b:Vector3)=>Math.atan2(b.x-a.x,b.z-a.z);
  const cycle=(direction:Vector3|undefined,speed:number)=>Array.from({length:120},(_,i)=>
   solvePose({id:"guard-audit",speed,distance:0,cycle:i/120,time:0,action:"run",...(direction?{moveDirection:direction}:{})}));
  const twist=(direction:Vector3|undefined,speed:number)=>{
   const turns=cycle(direction,speed).map(p=>yawOf(p.shoulders[0]!,p.shoulders[1]!)-yawOf(p.hips[0]!,p.hips[1]!));
   return Math.max(...turns)-Math.min(...turns);
  };
  expect(twist(new Vector3(1,0,0),1.2),"a slide holds its chest on what it is guarding").toBeLessThan(twist(undefined,1.2)*.4);
  expect(twist(new Vector3(0,0,1),1.2),"a backpedal keeps some of it").toBeLessThan(twist(undefined,1.2)*.75);
  // A defender holds the hands where they can play a ball; a runner drives them past
  // the hips. Both hands, so this is the carriage and not one arm caught mid-swing.
  const held=cycle(new Vector3(1,0,0),1.2), pumping=cycle(undefined,1.2);
  for(let i=0;i<2;i++){
   expect(Math.min(...held.map(p=>p.hands[i]!.y)),"the hands are never dropped").toBeGreaterThan(Math.min(...pumping.map(p=>p.hands[i]!.y))+.05);
   // The swing itself, not where the hands sit: a guard carries them out in front,
   // which is further from the shoulder than a jogger's hands ever get, and holds
   // them there. What separates the two gaits is how much they move over a cycle.
   const range=(poses:typeof held)=>{const z=poses.map(p=>p.hands[i]!.z-p.shoulders[i]!.z);return Math.max(...z)-Math.min(...z);};
   expect(range(held),"and not pumped").toBeLessThan(range(pumping)*.4);
  }
 });
 it("lands a backpedal on the ball of the foot rather than the heel",()=>{
  // Positive pitch raises the toe. A backpedal that heel-strikes is a run played in
  // reverse, and it is the first thing that reads wrong on a marker giving ground.
  const back=side(0,1);
  for(const speed of [1.4,2.4]) {
   expect(sampleFoot(0,speed,back).pitch,`${speed} m/s contact`).toBeLessThanOrEqual(0);
   expect(sampleFoot(0,speed).pitch,`${speed} m/s a stride still does`).toBeGreaterThan(0);
  }
 });
 it("is the gait it always was for an athlete running where they look",()=>{
  // Every posture term is keyed on a number that is zero straight ahead, so a forward
  // gait has to come out bit-identical to the gait before a slide was expressible.
  for(const speed of [0,.5,1.4,4,8]) for(let i=0;i<50;i++) {
   expect(sampleFoot(i/50,speed,ALIGNED)).toEqual(sampleFoot(i/50,speed));
   expect(gaitProfile(speed,ALIGNED)).toEqual(gaitProfile(speed));
  }
  for(const speed of [0,1.4,4,7]) for(let i=0;i<40;i++) {
   const shape={id:"aligned-audit",speed,distance:0,cycle:i/40,time:i/40,action:"run"} as const;
   expect(solvePose({...shape,moveDirection:new Vector3(0,0,-1)})).toEqual(solvePose(shape));
   expect(solvePose({...shape,lift:0,liftRate:0})).toEqual(solvePose(shape));
  }
 });
});

describe("leaving the floor",()=>{
 const frames=(clip:string,speed:number)=>Array.from({length:8*120+1},(_,i)=>{
  const sampled=sampleScenario(clip,i/120,speed,'leap-audit');
  return {sampled,pose:solvePose(sampled.input)};
 });
 it.each([['leap',4],['standingLeap',0]] as const)("takes the %s off the floor and puts it back without a jump",(clip,speed)=>{
  const all=frames(clip,speed);
  const air=all.filter(f=>f.sampled.input.footTargets!.every(t=>!t.contact) && (f.sampled.input.lift??0)>.05);
  expect(air.length,"there is a flight").toBeGreaterThan(50);
  expect(Math.max(...all.map(f=>f.sampled.input.lift??0)),"it clears the floor").toBeGreaterThan(.45);
  let previous:ReturnType<typeof solvePose>|undefined,oldPosition=new Vector3(),oldHeading=0;
  for(const {sampled,pose} of all){
   for(let i=0;i<2;i++){
    expect(pose.feet[i]!.y).toBeGreaterThanOrEqual(-1e-6);
    expect(pose.hips[i]!.distanceTo(pose.knees[i]!)).toBeCloseTo(RIG.thigh,6);
    expect(pose.knees[i]!.distanceTo(pose.ankles[i]!)).toBeCloseTo(RIG.shin,6);
    if(previous){
     const before=previous.feet[i]!.clone().applyAxisAngle(new Vector3(0,1,0),-oldHeading*Math.PI/180).add(oldPosition);
     const after=pose.feet[i]!.clone().applyAxisAngle(new Vector3(0,1,0),-sampled.heading*Math.PI/180).add(sampled.position);
     expect(after.distanceTo(before),"foot continuity through the leap").toBeLessThan(.15);
    }
   }
   previous=pose;oldPosition=sampled.position;oldHeading=sampled.heading;
  }
  // And it ends back on the floor: standing, with both feet down; out of a run, with
  // the stride resumed -- each foot has landed again inside the last second, which a
  // run at four metres a second does twice, and the hips are off the arc. The running
  // clip used to be asked for both feet down as well, and got them, because the two
  // stances overlapped: that was the gallop, not a landing.
  expect(all.at(-1)!.sampled.input.lift??0,"the hips are off the arc").toBeLessThan(.001);
  if(speed<.5)expect(all.at(-1)!.pose.contacts,"and it ends on the floor").toEqual([true,true]);
  else{
   const last=all.slice(-120);
   for(let k=0;k<2;k++)expect(last.some((f,i)=>i>0&&f.pose.contacts[k]&&!last[i-1]!.pose.contacts[k]),`foot ${k} lands again`).toBe(true);
  }
 });
 it("carries the hips on the arc rather than on a stride clock",()=>{
  // Every hip curve in the gait is written against a stance the athlete no longer has,
  // so a leap has to leave all of them behind and take the parabola instead.
  const all=frames('standingLeap',0).filter(f=>(f.sampled.input.lift??0)>.10);
  expect(all.length).toBeGreaterThan(40);
  for(const {sampled,pose} of all) expect(pose.pelvis.y-sampled.input.lift!).toBeCloseTo(RIG.standHip,2);
 });
 it("puts both arms up on the way and the feet under the hips at the top",()=>{
  const all=frames('standingLeap',0);
  const top=all.reduce((best,f)=>(f.sampled.input.lift??0)>(best.sampled.input.lift??0)?f:best);
  const stood=all[0]!.pose;
  for(let i=0;i<2;i++){
   expect(top.pose.hands[i]!.y,"hands up").toBeGreaterThan(stood.hands[i]!.y+.30);
   expect(top.pose.feet[i]!.y,"feet folded under the hips").toBeGreaterThan(top.sampled.input.lift!);
  }
 });
});

describe("nothing moves faster than a body can",()=>{
 // Every other test here asks whether a pose is right. This one asks whether the poses
 // are a motion: a joint that covers a quarter of a metre between two frames is a cut,
 // and the pictures are the only other thing that can see one. Measured against the
 // athlete's own pelvis, because the body's travel is not a pop -- a sprinter's hand
 // really does do seventeen metres a second past a fixed camera -- and every bound here
 // is what a limb of that mass actually reaches, with a fifth left over.
 //
 // Three were found this way and none of them by anything else. A leap keyed its arms on
 // the same eleven-centimetre band of hip height the feet are on, and a body arrives at
 // the floor doing three and a half metres a second, so a metre and a third of arm was
 // asked for in four frames: seventy metres a second. A slide clip reversed its velocity
 // between two frames, which no athlete does. And a foot planted at a standstill kept
 // the pace it was planted at, so it lay flat through its whole stance and then took a
 // fifty-degree push-off on the frame it lifted, snapping the knee through the
 // hip-to-ankle line with it on the first stride out of every start.
 const LIMITS: [string, (p:ReturnType<typeof solvePose>)=>Vector3[], number][] = [
  ["trunk", p=>[p.chest,p.head], 9],
  ["elbow", p=>p.elbows, 13],
  ["knee", p=>p.knees, 19],
  ["ankle", p=>p.ankles, 20],
  ["hand", p=>p.hands, 23],
 ];
 const SPEED: Record<string,number> = { steadyWalk:1.4, steadyJog:2.8, steadySprint:7, strafeLeft:1.3,
  strafeRight:1.3, slideCut:1.4, backpedal:2.2, openUp:2.6, standingLeap:0 };
 // The same question of the actions the engine rules, which are not gaits and are a
 // good deal more explosive: a contest goes up and comes down inside a quarter of a
 // second, and a floor gather takes a metre of head and shoulders in the same. Their own
 // bounds, because a bound loose enough to cover a block would not see a walk.
 const ACTION_LIMITS: [string, (p:ReturnType<typeof solvePose>)=>Vector3[], number][] = [
  ["trunk", p=>[p.chest,p.head], 11],
  ["knee", p=>p.knees, 16],
  ["ankle", p=>p.ankles, 21],
  ["hand", p=>p.hands, 20],
  // The free arm unwinding out of a throw is the fastest thing in the rig, and it is a
  // whip rather than a jump: eight, eleven, fourteen, nineteen, twenty-three, nineteen,
  // twelve metres a second on consecutive frames. The engine gives the whole release
  // .35 s and the unwind is the last .15 of it.
  ["elbow", p=>p.elbows, 30],
 ];
 it.each(["block","pass","shot","wallPass","releaseRecover","lowGather","wideGather","highGather",
  "hold","carry","walk","sprint","chase","procedure","mark","close","press","guard","turned","strip","shield","set","show","cut","jab","lob","setShot"])("keeps every joint of the %s action inside one too",clip=>{
  // Several athletes, because which arm throws is drawn off the id and the traits that
  // set the swing are too: one id exercises one half of every branch here.
  for(const who of ['action-audit','p-1','p-2','p-3','p-4']){
   let previous:Vector3[][]|undefined;
   for(let f=0;f<=2*120;f++){
    const p=solvePose(sampleClip(clip,f/120,CLIPS[clip]!.speed,who).input);
    const now=ACTION_LIMITS.map(([,pick])=>pick(p).map(j=>j.clone().sub(p.pelvis)));
    if(previous)ACTION_LIMITS.forEach(([name,,limit],k)=>{
     for(let i=0;i<now[k]!.length;i++)
      expect(now[k]![i]!.distanceTo(previous![k]![i]!)*120,`${clip} ${who} ${name} ${i} at ${(f/120).toFixed(2)}s`).toBeLessThan(limit);
    });
    previous=now;
   }
  }
 });
  // Points alone do not see a segment turning on the spot. A head is a sphere on the end
 // of a neck: it can spin through a half-turn without its centre travelling far enough
 // for any speed bound above to notice, and a high gather had one doing a thousand
 // degrees a second -- nearly three revolutions -- while its centre moved two
 // centimetres. Pelvic and thoracic axial rotation peak near 400 deg/s in a sprint and
 // higher in a throw, where the thorax is the whip; a head turns to look at something at
 // 500 to 700, and past that it is not looking, it is being spun.
 const TURNS: [string, (p:ReturnType<typeof solvePose>)=>Quaternion, number][] = [
  ["pelvis", p=>p.pelvisQuat, 450], ["chest", p=>p.chestQuat, 700], ["head", p=>p.headQuat, 650],
 ];
 const spin = (a:Quaternion,b:Quaternion) => 2*Math.acos(Math.min(1,Math.abs(a.dot(b))))*120*180/Math.PI;
 // The same for the angles that are carried as numbers rather than as frames. A foot's
 // push-off is genuinely the fastest rotation in the rig -- fifty-four degrees in fifty
 // milliseconds at a sprint, and in thirty out of a stride the athlete is accelerating
 // hard through, which is where its bound comes from and it is a smooth bell four frames
 // wide -- so that bound is high; what these caught was not a push-off but a seam. A step launched early by a foot the stride had left behind took
 // the whole push-off in one frame, and the grip a throw opens held the throw's palm to
 // the last frame of the engine's window and then snapped back onto the idle carriage on
 // the frame after it.
 const turn = (x:number,y:number) => Math.abs(((x-y+Math.PI*3)%(Math.PI*2)-Math.PI))*120*180/Math.PI;
 const ANGLES: [string, (p:ReturnType<typeof solvePose>)=>number[], (x:number,y:number)=>number, number][] = [
  ["foot pitch", p=>p.footPitch, turn, 2700], ["foot yaw", p=>p.footYaw, turn, 300],
  ["foot roll", p=>p.footRoll, turn, 450], ["hand roll", p=>p.handRoll, turn, 900],
  ["hand curl", p=>p.handCurl, (x,y)=>Math.abs(x-y)*120, 10],
 ];
 it("turns no segment faster than the joint under it can",()=>{
  const seen = (get:(t:number)=>ReturnType<typeof solvePose>, from:number, to:number, tag:(t:number)=>string) => {
   let previous:ReturnType<typeof solvePose>|undefined;
   for(let f=from;f<=to;f++){
    const p=get(f/120);
    if(previous){
     for(const [name,pick,limit] of TURNS)
      expect(spin(pick(p),pick(previous)),`${tag(f/120)} ${name}`).toBeLessThan(limit);
     for(const [name,pick,rate,limit] of ANGLES) for(let i=0;i<2;i++)
      expect(rate(pick(p)[i]!,pick(previous)[i]!),`${tag(f/120)} ${name} ${i}`).toBeLessThan(limit);
    }
    previous=p;
   }
  };
  for(const who of ['turn-audit','p-1','p-2','p-4']){
   for(const clip of Object.keys(SCENARIOS))
    seen(t=>solvePose(sampleScenario(clip,t,SPEED[clip]??4,who).input),60,8*120,t=>`${clip} ${who}@${t.toFixed(2)}`);
   for(const clip of Object.keys(CLIPS)) if(!(clip in SCENARIOS))
    seen(t=>solvePose(sampleClip(clip,t,CLIPS[clip]!.speed,who).input),0,2*120,t=>`${clip} ${who}@${t.toFixed(2)}`);
  }
 });
 it.each(Object.keys(SCENARIOS))("keeps every joint of %s inside a limb's own top speed",clip=>{
  const speed=SPEED[clip]??4;
  // From half a second in. The track seeds its step plans on the first frame it sees an
  // athlete, and settling into the cycle from that seed takes a frame or two; in the
  // broadcast that is a body appearing on camera, not a body moving.
  let previous:Vector3[][]|undefined;
  for(let f=60;f<=8*120;f++){
   const p=solvePose(sampleScenario(clip,f/120,speed,'pace-audit').input);
   const now=LIMITS.map(([,pick])=>pick(p).map(j=>j.clone().sub(p.pelvis)));
   if(previous)LIMITS.forEach(([name,,limit],k)=>{
    for(let i=0;i<now[k]!.length;i++)
     expect(now[k]![i]!.distanceTo(previous![k]![i]!)*120,`${clip} ${name} ${i} at ${(f/120).toFixed(2)}s`).toBeLessThan(limit);
   });
   previous=now;
  }
 });
});

import { SpineCurve } from "../src/rig/pose";
import { JERSEY } from "../src/rig/trunk";
import { Quaternion } from "three";
describe("the body does not pass through itself",()=>{
 // Bone lengths, the floor and per-frame speed are all checked above; none of them can
 // see a limb inside the trunk. A forearm nine tenths buried in the chest through the
 // middle of every pass -- fingers out through the shirt, the arm gone from some angles
 // -- passed every other assertion in this file.
 const jerseyAt=(h:number)=>{
  let k=1; while(k<JERSEY.length-1 && JERSEY[k]![0]<h) k++;
  const a=JERSEY[k-1]!, b=JERSEY[k]!, u=Math.max(0,Math.min(1,(h-a[0])/(b[0]-a[0])));
  return [a[1]+(b[1]-a[1])*u, (a[2]??.66)+((b[2]??.66)-(a[2]??.66))*u] as const;
 };
 const spine=new SpineCurve(), point=new Vector3(), quat=new Quaternion();
 /** How far inside the jersey a point is, as a share of the ring's own radius. */
 const buried=(p:ReturnType<typeof solvePose>,at:Vector3)=>{
  spine.from(p);
  // The nearest ring, by search: a leaning trunk's rings are nowhere near the heights
  // they sit at, so a world height is not a spine parameter.
  let best=9, where=0;
  for(let k=0;k<=30;k++){
   const h=.02+k/30*.53; spine.at(h,point,quat);
   const d=point.distanceTo(at); if(d<best){best=d;where=h;}
  }
  spine.at(where,point,quat);
  const off=at.clone().sub(point).applyQuaternion(quat.clone().invert());
  if(Math.abs(off.y)>.05) return -1;
  const [r,flat]=jerseyAt(where);
  return 1-Math.hypot(off.x/r,off.z/(r*flat));
 };
 const SPEED: Record<string,number> = { steadyWalk:1.4, steadyJog:2.8, steadySprint:7, strafeLeft:1.3,
  strafeRight:1.3, slideCut:1.4, backpedal:2.2, openUp:2.6, standingLeap:0 };
 /** The closest the two segments come, which for two limbs at different angles is not
  * at the same height on each of them. */
 const clamp=(x:number)=>Math.max(0,Math.min(1,x));
 const between=(a0:Vector3,a1:Vector3,b0:Vector3,b1:Vector3)=>{
  const u=a1.clone().sub(a0), v=b1.clone().sub(b0), w=a0.clone().sub(b0);
  const a=u.dot(u), b=u.dot(v), c=v.dot(v), d=u.dot(w), e=v.dot(w), det=a*c-b*b;
  let s=det>1e-12 ? clamp((b*e-c*d)/det):0;
  let t=(b*s+e)/c;
  if(t<0){t=0;s=clamp(-d/a);}else if(t>1){t=1;s=clamp((b-d)/a);}
  return a0.clone().addScaledVector(u,s).distanceTo(b0.clone().addScaledVector(v,t));
 };
 const audit=(p:ReturnType<typeof solvePose>,tag:string,holding=true)=>{
  for(let i=0;i<2;i++) for(const u of [0,.25,.5,.75,1])
   expect(buried(p,p.elbows[i]!.clone().lerp(p.hands[i]!,u)),`${tag} forearm ${i} at ${u}`).toBeLessThan(0);
  // Two shoes are twelve centimetres wide. Feet both on the floor may not share ground,
  // and a foot swinging over another has to clear it rather than pass through it.
  // And no arm may pass through the athlete's own skull. Pushing the HAND out of it is
  // not enough on its own: the arm behind the hand cuts the corner, and a release point
  // level with the head is exactly where a throw sends both. The bound is the skull's
  // core rather than its surface -- a forearm brushing the widest point of the head is
  // a graze, and a shot used to put one four centimetres from the centre of it.
  for(let i=0;i<2;i++) for(const u of [.4,.6,.8,1])
   expect(p.elbows[i]!.clone().lerp(p.hands[i]!,u).distanceTo(p.head),`${tag} forearm ${i} to the head at ${u}`).toBeGreaterThan(.13);
  const plan=Math.hypot(p.feet[0]!.x-p.feet[1]!.x,p.feet[0]!.z-p.feet[1]!.z);
  if(p.contacts[0] && p.contacts[1]) expect(plan,`${tag} planted feet`).toBeGreaterThan(.14);
  expect(plan+Math.abs(p.feet[0]!.y-p.feet[1]!.y),`${tag} shoes`).toBeGreaterThan(.06);
  // Nor may the legs above them meet. Clearing the shoes says nothing about the shins:
  // a slide that reversed used to put its step down across the standing foot and finish
  // the cut with the legs crossed, two shins two millimetres apart, while the shoes
  // themselves stayed a comfortable twelve centimetres apart and said nothing about it.
  // The measure is the true distance between the two segments and not the distance
  // between points at the same height on each -- legs at different angles are nearest
  // each other at different heights, and sampling both at one height reported five
  // centimetres of daylight through a pair of shins that were touching.
  expect(between(p.knees[0]!,p.ankles[0]!,p.knees[1]!,p.ankles[1]!),`${tag} shins`).toBeGreaterThan(.10);
  expect(between(p.hips[0]!,p.knees[0]!,p.hips[1]!,p.knees[1]!),`${tag} thighs`).toBeGreaterThan(.10);
  // And the ball the athlete is holding is not inside their head. The engine's held-ball
  // point is on the athlete's own vertical axis and a high catch arrives on that axis
  // above the head, so the line from one to the other runs through the skull: the drawn
  // ball spent a tenth of a second inside it while the neck tried to duck out from under
  // a ball it could not get out from under. See `rig/carry.ts`.
  // Only where the ball is still in the hands: through a release `carry` is where it
  // was at the release frame, and the ball itself has left along its own trajectory.
  if(p.carry && holding) expect(p.carry.distanceTo(p.head),`${tag} held ball to the head`).toBeGreaterThan(.20);
 };
 it.each(Object.keys(SCENARIOS))("keeps %s out of itself",clip=>{
  for(const who of ['solid','p-2','p-5'])
   for(let f=60;f<=8*120;f+=3)
    audit(solvePose(sampleScenario(clip,f/120,SPEED[clip]??4,who).input),`${clip} ${who}@${(f/120).toFixed(2)}`);
 });
 it.each(["block","pass","shot","wallPass","releaseRecover","lowGather","wideGather","highGather","hold","carry","walk","sprint","chase","mark","close","press","guard","turned","strip","shield","set","show","cut","jab","lob","setShot"])(
  "keeps the %s action out of itself",clip=>{
  for(const who of ['solid','p-2','p-5'])
   for(let f=0;f<=2*120;f+=2)
    audit(solvePose(sampleClip(clip,f/120,CLIPS[clip]!.speed,who).input),`${clip} ${who}@${(f/120).toFixed(2)}`,
     !["pass","shot","jab","lob","setShot","wallPass","releaseRecover"].includes(clip));
 });
});
