import * as T from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { PlayerModel } from "../rig/model";
import { kitFor } from "../kit";
import type { Kit } from "../kit";
import type { Pose, PoseInput } from "../rig/pose";
import { material, mesh } from "../arena";
import { BODY_PARTS, emptyBody } from "../soft/bodies";
import type { BodyCapsule } from "../soft/bodies";
import type { Collider } from "../soft/collide";
import { BALL_RADIUS, GRIP_FORCE_N } from "../soft/constants";
import { BallSurface } from "../soft/deform";
import { squashAt } from "../soft/pneumatic";

export const CAMERAS = { quarter: "Three-quarter", front: "Front", side: "Side", rear: "Rear", feet: "Feet", top: "Overhead" } as const;
export type CameraName = keyof typeof CAMERAS;
export class LabStage {
 readonly renderer: T.WebGLRenderer;
 readonly scene = new T.Scene();
 model = new PlayerModel(kitFor({ name: "Harbour Gyre" }, "home"), 7);
 private perspective = new T.PerspectiveCamera(34, 1, .01, 100);
 private ortho = new T.OrthographicCamera(-2, 2, 2, -2, .01, 100);
 private camera: T.Camera = this.perspective;
 private controls: OrbitControls;
 private shot: CameraName = "quarter";
 private ball: T.Mesh;
 private subject=new T.Group();
 private motionPosition:T.Vector3|undefined;
 private grid = new T.Group();
 private skeleton = new T.Group();
 private bones: T.LineSegments;
 private dots: T.Mesh[] = [];
 private contacts: T.Mesh[] = [];
 private paths: T.Line[] = [];
 /** The body's capsules, drawn as wire hoops: what `soft/` presses against. */
 private colliders = new T.Group();
 private hoops: T.LineSegments[] = [];
 private capsules: BodyCapsule[] = emptyBody();
 private ballSurface: BallSurface;
 private observer: ResizeObserver;
 constructor(private host: HTMLElement) {
  this.renderer = new T.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  this.renderer.shadowMap.enabled = true; this.renderer.shadowMap.type = T.PCFSoftShadowMap;
  this.renderer.toneMapping = T.ACESFilmicToneMapping; this.renderer.toneMappingExposure = 1.1;
  this.renderer.domElement.setAttribute("aria-label", "Interactive player model. Drag to orbit; scroll to zoom.");
  this.renderer.domElement.tabIndex = 0; host.prepend(this.renderer.domElement);
  this.scene.background = new T.Color(0x526772); this.scene.fog = new T.Fog(0x526772, 12, 28);
  this.scene.add(new T.HemisphereLight(0xe7f2ff, 0x627176, 2));
  const key = new T.DirectionalLight(0xfff2dd, 3.2); key.position.set(-3, 6, -4); key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048); key.shadow.camera.left = -4; key.shadow.camera.right = 4; key.shadow.camera.top = 4; key.shadow.camera.bottom = -4; key.shadow.bias = -.0002;
  // The kit encloses the top of the thigh and the top of the arm, so without a normal
  // bias the shadow map has the enclosed geometry shadowing the shell over it: hard
  // angular patches on the shorts and the sleeve that move with the light, not the leg.
  key.shadow.normalBias = .030;
  this.scene.add(key);
  const rim = new T.DirectionalLight(0xb5d9ff, 2); rim.position.set(3, 3, 4); this.scene.add(rim);
  const floor = mesh(new T.PlaneGeometry(100, 100), material(0x526772), this.scene, [0, -.003, 0]); floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true;
  const pad = mesh(new T.PlaneGeometry(3.2, 12), material(0x435b66), this.scene, [0, -.001, 0]); pad.rotation.x = -Math.PI / 2;
  this.scene.add(this.grid);
  for (let z = -7; z <= 7; z++) {
   const line = mesh(new T.PlaneGeometry(3.2, .014), material(0x8ca0a9), this.grid, [0, .001, z]); line.rotation.x = -Math.PI / 2;
  }
  for (const x of [-1.6, 1.6]) { const line = mesh(new T.PlaneGeometry(.018, 12), material(0x9eadb4), this.scene, [x, .002, 0]); line.rotation.x = -Math.PI / 2; }
  this.scene.add(this.subject);this.subject.add(this.model.root,this.skeleton);
  this.ball = mesh(new T.SphereGeometry(BALL_RADIUS, 32, 24), material(0xf1d58b, { roughness: .55 }), this.subject);
  this.ballSurface = new BallSurface(this.ball.geometry);
  this.subject.add(this.colliders);
  for (let i = 0; i < BODY_PARTS.length; i++) {
   const hoop = new T.LineSegments(new T.BufferGeometry(), new T.LineBasicMaterial({ color: 0xffb3c6, depthTest: false, transparent: true, opacity: .8 }));
   hoop.renderOrder = 13; this.colliders.add(hoop); this.hoops.push(hoop);
  }
  const seam = mesh(new T.TorusGeometry(.0903, .002, 6, 48), material(0x775d2e), this.ball); seam.rotation.x = Math.PI / 2;
  this.bones = new T.LineSegments(new T.BufferGeometry(), new T.LineBasicMaterial({ color: 0xd9f5ff, depthTest: false }));
  this.bones.renderOrder = 10; this.skeleton.add(this.bones);
  for (let i = 0; i < 17; i++) {
   const dot = mesh(new T.SphereGeometry(.017, 10, 8), new T.MeshBasicMaterial({ color: 0xe6f5ff, depthTest: false }), this.skeleton); dot.renderOrder = 11; this.dots.push(dot);
  }
  for (let i = 0; i < 2; i++) {
   const ring = mesh(new T.RingGeometry(.11, .14, 32), new T.MeshBasicMaterial({ color: 0x97e3b1, side: T.DoubleSide, depthTest: false }), this.subject); ring.rotation.x = -Math.PI / 2; ring.renderOrder = 12; this.contacts.push(ring);
   const path = new T.Line(new T.BufferGeometry(), new T.LineBasicMaterial({ color: i ? 0xf5cc85 : 0xaad9ff, depthTest: false, transparent: true, opacity: .7 })); path.renderOrder = 9; this.subject.add(path); this.paths.push(path);
  }
  this.controls = new OrbitControls(this.camera, this.renderer.domElement);
  this.controls.enableDamping = true; this.controls.minDistance = .65; this.controls.maxDistance = 12;
  this.controls.maxPolarAngle = Math.PI * .49;
  this.observer = new ResizeObserver(() => this.resize()); this.observer.observe(host);
  this.setCamera("quarter");
 }
 /** How far the stage has already ridden up with the athlete's hips. */
 private followed = 0;
 setMotion(position:T.Vector3|undefined,heading=0){this.motionPosition=position;this.subject.rotation.y=-heading*Math.PI/180;}
 setPlayer(kit: Kit, number: number) { this.model.dispose(); this.model = new PlayerModel(kit, number); this.subject.add(this.model.root); }
 setCamera(shot: CameraName) {
  this.shot = shot;
  this.camera = ["side", "feet", "top", "front", "rear"].includes(shot) ? this.ortho : this.perspective;
  const target = new T.Vector3(0, shot === "feet" ? .32 : .86, 0);
  const positions: Record<CameraName, [number, number, number]> = { quarter: [2.9, 2.15, -4.8], front: [0, 1, -6], side: [6, .86, 0], rear: [0, 1, 6], feet: [4, .65, -.6], top: [0, 7, .001] };
  this.camera.position.set(...positions[shot]); this.camera.lookAt(target);
  this.ortho.zoom = 1;
  this.followed = 0;
  this.controls.object = this.camera; this.controls.target.copy(target); this.controls.update(); this.resize();
 }
 private resize() {
  const width = this.host.clientWidth, height = this.host.clientHeight, aspect = width / Math.max(1, height);
  this.renderer.setSize(width, height);
  this.perspective.aspect = aspect; this.perspective.updateProjectionMatrix();
  const span = (this.shot === "feet" ? .66 : this.shot === "top" ? 1.8 : 1.28) * Math.max(1, .9 / aspect);
  this.ortho.left = -span * aspect; this.ortho.right = span * aspect; this.ortho.top = span; this.ortho.bottom = -span; this.ortho.updateProjectionMatrix();
 }
 update(input: PoseInput, ball: T.Vector3 | undefined, options: { skeleton: boolean; contacts: boolean; wireframe: boolean; treadmill: boolean; warden: boolean; trails: boolean; colliders: boolean; soft: boolean }, history: Pose[]): Pose {
  const pose = this.model.update(input, options.warden); this.model.setWireframe(options.wireframe);
  // The soft pass, with the one collider the lab has: the ball, in the hands or not.
  // Off, the body is the body the rig drew, which is what the lab is for comparing.
  const held = ball ? ball.clone().add(pose.ballShift ?? new T.Vector3()) : null;
  const gripped = held && pose.carry && Math.max(...pose.handCurl) > .5;
  if (options.soft) {
   const colliders: Collider[] = held ? [{ kind: "sphere", sphere: { c: held, r: BALL_RADIUS } }] : [];
   this.model.deform({ colliders, tissue: null });
   this.model.capsules(this.capsules);
   const onBall: Collider[] = [];
   if (held) for (const c of this.capsules) if (c.a.clone().lerp(c.b, .5).distanceTo(held) < c.r + BALL_RADIUS + c.a.distanceTo(c.b) / 2)
    onBall.push({ kind: "capsule", capsule: { a: c.a.clone().sub(held), b: c.b.clone().sub(held), r: c.r } });
   const grip = gripped ? [{ t: 0, normal: [0, 0, 1] as [number, number, number], speed: 0, force: GRIP_FORCE_N }] : [];
   this.ballSurface.apply(squashAt(grip, 1), onBall, held ?? new T.Vector3());
  } else this.ballSurface.restore();
  this.colliders.visible = options.colliders;
  if (options.colliders) { this.model.capsules(this.capsules); this.capsules.forEach((c, i) => this.hoops[i]!.geometry.setFromPoints(hoopPoints(c))); }
  // A leap takes the athlete half a metre out of a frame built around a standing one.
  // The stage rides with the hips: the orbit target and the camera move together, so
  // the angle and the distance the operator chose are untouched and only the height
  // follows the body.
  const follow = Math.max(0, input.lift ?? 0);
  if (Math.abs(follow - this.followed) > 1e-6) {
   this.camera.position.y += follow - this.followed;
   this.controls.target.y += follow - this.followed;
   this.followed = follow;
  }
  // Shifted into the hands that hold it, never left at the engine's possession point
  // -- and shifted, not replaced, so a thrown ball still flies. See `rig/carry.ts`.
  this.ball.visible = !!ball; if (ball) { this.ball.position.copy(ball); if (pose.ballShift) this.ball.position.add(pose.ballShift); }
  this.grid.visible = options.treadmill; this.grid.position.z = options.treadmill ? (this.motionPosition ? -this.motionPosition.z : input.distance) % 1 : 0;this.grid.position.x=this.motionPosition ? -this.motionPosition.x%1:0;
  this.skeleton.visible = options.skeleton;
  const joints = [pose.pelvis, pose.chest, pose.head, ...pose.hips, ...pose.knees, ...pose.ankles, ...pose.shoulders, ...pose.elbows, ...pose.hands, ...pose.feet];
  this.dots.forEach((dot, i) => dot.position.copy(joints[i]!));
  const segments = [pose.pelvis, pose.chest, pose.chest, pose.head];
  for (let i = 0; i < 2; i++) segments.push(pose.pelvis, pose.hips[i]!, pose.hips[i]!, pose.knees[i]!, pose.knees[i]!, pose.ankles[i]!, pose.chest, pose.shoulders[i]!, pose.shoulders[i]!, pose.elbows[i]!, pose.elbows[i]!, pose.hands[i]!);
  this.bones.geometry.setFromPoints(segments);
  this.contacts.forEach((ring, i) => { ring.visible = options.contacts; ring.position.copy(pose.feet[i]!).setY(.007); (ring.material as T.MeshBasicMaterial).color.set(pose.contacts[i] ? 0x97e3b1 : 0xf5bb78); });
  this.paths.forEach((path, i) => { path.visible = options.trails; if (options.trails) path.geometry.setFromPoints(history.map(p => p.feet[i]!)); });
  this.controls.update(); this.renderer.render(this.scene, this.camera);
  return pose;
 }
 screenshot() { return this.renderer.domElement.toDataURL("image/png"); }
 dispose() { this.observer.disconnect(); this.controls.dispose(); this.model.dispose(); this.renderer.dispose(); }
}
/** A capsule as line segments: a hoop at each end, and four rails between them. */
function hoopPoints(c: BodyCapsule): T.Vector3[] {
 const axis = c.b.clone().sub(c.a); const len = axis.length();
 const along = len > 1e-6 ? axis.divideScalar(len) : new T.Vector3(0, 1, 0);
 const u = Math.abs(along.y) < .9 ? new T.Vector3(0, 1, 0).cross(along).normalize() : new T.Vector3(1, 0, 0).cross(along).normalize();
 const v = along.clone().cross(u);
 const points: T.Vector3[] = [];
 for (const centre of [c.a, c.b]) for (let i = 0; i < 16; i++) {
  const a0 = i / 16 * Math.PI * 2, a1 = (i + 1) / 16 * Math.PI * 2;
  points.push(centre.clone().addScaledVector(u, Math.cos(a0) * c.r).addScaledVector(v, Math.sin(a0) * c.r), centre.clone().addScaledVector(u, Math.cos(a1) * c.r).addScaledVector(v, Math.sin(a1) * c.r));
 }
 for (let i = 0; i < 4; i++) { const a = i / 4 * Math.PI * 2; const off = u.clone().multiplyScalar(Math.cos(a) * c.r).addScaledVector(v, Math.sin(a) * c.r); points.push(c.a.clone().add(off), c.b.clone().add(off)); }
 return points;
}
