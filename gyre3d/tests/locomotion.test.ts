import { RIG } from "../src/rig/dimensions";
import { describe, expect, it } from "vitest";
import { solvePose } from "../src/rig/pose";
import { gaitProfile, sampleFoot } from "../src/rig/gait";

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
  for(const [speed,ceiling] of [[1.4,.18],[4,.34],[8,.42]] as const) {
   const {duty}=gaitProfile(speed);
   const at=(u:number)=>sampleFoot(duty+(1-duty)*u,speed).lift;
   const peak=Math.max(...Array.from({length:101},(_,i)=>at(i/100)));
   expect(peak,`${speed} m/s peak`).toBeLessThan(ceiling);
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
  const walk=gaitProfile(1.4);
  expect(sampleFoot(0,1.4).travel).toBeCloseTo(-sampleFoot(walk.duty-1e-6,1.4).travel,2);
 });
 it("drives the hands to chest height at running speed",()=>{
  for(const [speed,height] of [[4,1.20],[8,1.25]] as const) {
   const arc=Array.from({length:120},(_,i)=>solvePose({id:"arm-audit",speed,distance:0,cycle:i/120,time:0,action:"run"}));
   const shoulder=arc[0]!.shoulders[1]!.y;
   expect(Math.max(...arc.flatMap(p=>p.hands.map(h=>h.y))),`${speed} m/s forward swing`).toBeGreaterThan(height);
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

import { sampleScenario } from "../src/playerlab/scenarios";
import { Vector3 } from "three";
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
 it.each(['startStop','brake','accelerate','turnLeft','turnRight','carryTurn'])("keeps the %s sequence continuous, grounded and anatomically rigid",(clip)=>{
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
