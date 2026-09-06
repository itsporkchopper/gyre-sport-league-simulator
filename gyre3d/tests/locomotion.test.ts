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
