import { RIG } from "../src/rig/dimensions";
import { describe, expect, it } from "vitest";
import { solvePose } from "../src/rig/pose";
import { MotionTrack } from "../src/rig/motion";
import { Vector3 } from "three";

const idle = { id: "player-a", time: 0, speed: 0, action: "idle" as const, distance: 0 };
describe("anatomy and contact", () => {
 it("keeps an upright head and both idle soles on the court", () => {
  const pose = solvePose(idle);
  expect(Math.abs(pose.head.z - pose.pelvis.z)).toBeLessThan(.04);
  for (const foot of pose.feet) expect(foot.y).toBeCloseTo(0, 8);
  expect(pose.head.y).toBeGreaterThan(1.55);
 });
 it("folds knees forward of the hip-to-ankle line while feet remain planted", () => {
  const pose = solvePose({...idle, ball: new Vector3(0,.09,-.4)});
  for (let i=0;i<2;i++) {
   expect(pose.knees[i]!.z).toBeLessThan((pose.hips[i]!.z + pose.ankles[i]!.z)/2);
   expect(pose.feet[i]!.y).toBeCloseTo(0, 8);
  }
 });
 it.each([[0,1.7,0],[0,.09,-.4],[0,.09,-1.145],[.1,1.875,0]])("reaches held/gathered ball (%s,%s,%s) with head clearance", (x,y,z) => {
  const ball = new Vector3(x,y,z), pose=solvePose({...idle, ball});
  for(let i=0;i<2;i++) {
   expect(pose.hands[i]!.distanceTo(pose.handTargets[i]!)).toBeLessThan(.015);
   expect(pose.shoulders[i]!.distanceTo(pose.elbows[i]!)).toBeCloseTo(RIG.upperArm,5);
   expect(pose.elbows[i]!.distanceTo(pose.hands[i]!)).toBeCloseTo(RIG.forearm,5);
  }
  expect(pose.head.distanceTo(ball)).toBeGreaterThan(.235);
 });
 it("uses independent distance-driven strides and lifts only swing feet", () => {
  const a=solvePose({...idle,speed:3,distance:.4}), b=solvePose({...idle,id:"player-b",speed:3,distance:.4});
  expect(a.feet.map(f=>f.toArray())).not.toEqual(b.feet.map(f=>f.toArray()));
  expect(solvePose({...idle,speed:3,distance:.4,time:20}).feet).toEqual(a.feet);
  for(let d=0;d<5;d+=.02) {
   const p=solvePose({...idle,speed:3,distance:d});
   p.feet.forEach((foot,i)=>{ expect(foot.y).toBeGreaterThanOrEqual(0); if(p.contacts[i]) expect(foot.y).toBe(0); });
  }
 });
});
describe("presentation motion history",()=>{
 it("retains distance across duplicate ticks and interpolates rewind without render-rate dependence",()=>{
  const track=new MotionTrack();
  const p={id:"p",pos:{x:0,y:0},visible:true,facing:0};
  const a=track.capture([p],0,1);
  const b=track.capture([{...p,pos:{x:0,y:1}}],1,1);
  const duplicate=track.capture([{...p,pos:{x:0,y:1}}],1,1);
  expect(b.p!.distance).toBe(1); expect(duplicate.p!.distance).toBe(1);
  expect(track.interpolate(a,b,.25).p!.distance).toBe(.25);
  expect(track.interpolate(a,b,.75).p!.distance).toBe(.75);
 });
});

describe("athletic cycle quality", () => {
 it("has running flight and cyclic compression rather than a crouched walk", () => {
  const poses = Array.from({length: 200}, (_, i) => solvePose({...idle, speed:4, distance:i*.02}));
  expect(poses.some(p=>p.contacts.every(c=>!c))).toBe(true);
  expect(poses.some(p=>p.contacts.every(Boolean))).toBe(false);
  expect(Math.max(...poses.map(p=>p.pelvis.y))-Math.min(...poses.map(p=>p.pelvis.y))).toBeGreaterThan(.025);
 });
 it("keeps a lateral gather continuous across a 30 cm reach", () => {
  const a = solvePose({...idle, ball:new Vector3(.3-1e-7,.09,0)});
  const b = solvePose({...idle, ball:new Vector3(.3+1e-7,.09,0)});
  expect(a.head.distanceTo(b.head)).toBeLessThan(.001);
 });
});
