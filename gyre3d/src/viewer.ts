/** Broadcast camera direction and rendering consume snapshots without changing them. */
import * as T from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { createArena, material, mesh, palette } from "./arena";
import { Athlete } from "./athlete";
import { toWorld } from "./playback";
import { BALL_DIAMETER_M, KEEP_RADIUS_M, KEEP_ROOF_HEIGHT_M } from "../../src/geometry/constants";
import { CAMERA_LABELS, Director, chaseHeadingOf, frameShot, sceneOf, subjectOf } from "./camera";
import type { CameraMode, DirectorStyle, ReplayRequest, Shot } from "./camera";
import type { MatchEvent, MatchSnapshot, MatchSpec } from "./match";

export type { CameraMode, DirectorStyle, ReplayRequest, Shot };
const ZERO = new T.Vector3();
/** What the director needs beyond the snapshot: the event history, the replay state and what the host can do. */
export interface RenderContext {
	events?: readonly MatchEvent[];
	/** The viewer has rewound; the director covers from replay angles. */
	replay?: boolean;
	/** The host can play a slow-motion replay package right now. */
	allowReplay?: boolean;
	/** The host is playing a replay package: frame this shot and leave the director's timeline alone. */
	forcedShot?: Shot;
	forcedLabel?: string;
}
export class Viewer {
	private scene = new T.Scene();
	private camera = new T.PerspectiveCamera(40, 1, 0.1, 160);
	private renderer: T.WebGLRenderer;
	private controls: OrbitControls;
	private arena: ReturnType<typeof createArena>;
	private athletes = new Map<string, Athlete>();
	private ball: T.Mesh;
	private ballMarker: T.Mesh;
	private trail: T.Line;
	private trailPoints: T.Vector3[] = [];
	private lastTrailTime = -1;
	private resize: ResizeObserver;
	private target = new T.Vector3();
	private ray = new T.Raycaster();
	private lastTime = 0;
	private disposed = false;
	private director = new Director();
	private pendingCut = true;
	private lastShot: Shot | null = null;
	private lastFocus: string | null = null;
	/** The chase camera's look bearing, eased across frames so a turning subject does not swing the lens. */
	private chaseHeading = Number.NaN;
	mode: CameraMode = "auto";
	/** The shot currently on air and its label, for the on-air note. */
	shot: Shot = "broadcast";
	shotLabel: string = CAMERA_LABELS.auto;
	selected: string | null = null;
	/** The director asked for a slow-motion replay package; the host decides whether to play it. */
	onReplay: (request: ReplayRequest) => void = () => {};
	get directorStyle(): DirectorStyle { return this.director.style; }
	set directorStyle(style: DirectorStyle) { this.director.style = style; }
	numbers = false;
	guide = false;
	showTrail = true;
	onSelect: (id: string) => void = () => {};
	onContextLost: () => void = () => {};
	constructor(private element: HTMLElement) {
		this.renderer = new T.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
		this.renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75));
		this.renderer.shadowMap.enabled = true; this.renderer.shadowMap.type = T.PCFSoftShadowMap;
		this.renderer.toneMapping = T.ACESFilmicToneMapping; this.renderer.toneMappingExposure = 1.25;
		this.renderer.domElement.setAttribute("aria-label", "Live three-dimensional Gyre arena. Select a player using the match center, or drag in orbit camera.");
		this.renderer.domElement.setAttribute("role", "img");
		element.append(this.renderer.domElement);
		this.scene.background = new T.Color(0x142731); this.scene.fog = new T.Fog(0x142731, 72, 145);
		this.scene.add(new T.HemisphereLight(0xd7efff, 0x4d4433, 2.2));
		const key = new T.DirectionalLight(0xfff0db, 3.4); key.position.set(-12, 30, 9); key.castShadow = true;
		Object.assign(key.shadow.camera, { left: -24, right: 24, top: 24, bottom: -24, near: 1, far: 80 });
		key.shadow.mapSize.set(2048, 2048); key.shadow.bias = -0.0004; key.shadow.normalBias = 0.02; this.scene.add(key);
		const fill = new T.DirectionalLight(0xc8e8ff, 1.6); fill.position.set(18, 20, -20); this.scene.add(fill);
		this.arena = createArena(this.scene);
		this.ball = mesh(new T.SphereGeometry(BALL_DIAMETER_M / 2, 20, 12), material(0xfffce6, { roughness: 0.35, emissive: 0x827b49, emissiveIntensity: 0.3 }), this.scene);
		this.ballMarker = mesh(new T.RingGeometry(0.14, 0.21, 32), new T.MeshBasicMaterial({ color: 0xffed9c, transparent: true, opacity: 0.7, side: T.DoubleSide }), this.scene); this.ballMarker.rotation.x = -Math.PI / 2;
		this.trail = new T.Line(new T.BufferGeometry(), new T.LineBasicMaterial({ color: 0xffe5a5, transparent: true, opacity: 0.55 })); this.scene.add(this.trail);
		this.camera.position.set(36, 29, 40);
		this.controls = new OrbitControls(this.camera, this.renderer.domElement);
		this.controls.enableDamping = true; this.controls.maxPolarAngle = Math.PI / 2.1; this.controls.minDistance = 5; this.controls.maxDistance = 78; this.controls.enabled = false;
		this.resize = new ResizeObserver(() => this.fit()); this.resize.observe(element); this.fit();
		let downX = 0, downY = 0;
		this.renderer.domElement.addEventListener("pointerdown", e => { downX = e.clientX; downY = e.clientY; });
		this.renderer.domElement.addEventListener("pointerup", e => {
			if (Math.hypot(e.clientX - downX, e.clientY - downY) > 5) return;
			const rect = this.element.getBoundingClientRect();
			this.ray.setFromCamera(new T.Vector2((e.clientX - rect.left) / rect.width * 2 - 1, -(e.clientY - rect.top) / rect.height * 2 + 1), this.camera);
			const roots = [...this.athletes.values()].map(a => a.root).filter(r => r.visible);
			const hit = this.ray.intersectObjects(roots, true)[0]; let node = hit?.object;
			while (node && !node.userData.playerId) node = node.parent ?? undefined;
			if (node) this.onSelect(node.userData.playerId);
		});
		this.renderer.domElement.addEventListener("webglcontextlost", e => { e.preventDefault(); this.onContextLost(); });
	}
	private fit() {
		const { width, height } = this.element.getBoundingClientRect();
		this.camera.aspect = width / Math.max(1, height); this.camera.updateProjectionMatrix(); this.renderer.setSize(width, height);
	}
	setMatch(spec: MatchSpec) {
		for (const athlete of this.athletes.values()) { this.scene.remove(athlete.root); disposeObject(athlete.root); }
		this.athletes.clear(); this.trailPoints = []; this.selected = null;
		this.director = new Director(this.director.style); this.pendingCut = true;
		for (const side of ["home", "away"] as const) for (const p of spec.request[side].roster) {
			const athlete = new Athlete(p.playerId, side, p.number!); this.athletes.set(p.playerId, athlete); this.scene.add(athlete.root);
		}
	}
	setCamera(mode: CameraMode) {
		if (mode !== this.mode) this.pendingCut = true;
		this.mode = mode; this.controls.enabled = mode === "orbit";
		this.shotLabel = CAMERA_LABELS[mode];
		if (mode === "orbit") { this.controls.target.copy(this.target); this.controls.update(); }
	}
	/** Resolve the shot on air, then either cut to its framing or ease toward it. */
	private direct(snapshot: MatchSnapshot, dt: number, context: RenderContext) {
		let shot: Shot, focus: string | null, cut = this.pendingCut;
		if (context.forcedShot) {
			shot = context.forcedShot; focus = this.selected;
			this.shotLabel = context.forcedLabel ?? CAMERA_LABELS[shot];
		} else if (this.mode === "auto") {
			const decision = this.director.update({ snapshot, events: context.events ?? [], replay: !!context.replay, selected: this.selected, allowReplay: !!context.allowReplay });
			shot = decision.shot; focus = decision.focusId ?? this.selected; cut ||= decision.cut;
			this.shotLabel = `${CAMERA_LABELS.auto} · ${decision.label}`;
			if (decision.replay) this.onReplay(decision.replay);
		} else {
			shot = this.mode as Shot; focus = this.selected;
			if ((shot === "player" || shot === "chase") && focus !== this.lastFocus) cut = true;
		}
		if (shot !== this.lastShot) cut = true;
		this.lastShot = shot; this.lastFocus = focus; this.pendingCut = false; this.shot = shot;
		const scene = sceneOf(snapshot, this.camera.aspect < 1, focus);
		if (shot === "chase") {
			const subject = subjectOf(scene);
			if (subject) {
				const desired = chaseHeadingOf(subject);
				if (cut || !Number.isFinite(this.chaseHeading)) this.chaseHeading = desired;
				else { const delta = ((desired - this.chaseHeading + 540) % 360) - 180; this.chaseHeading += delta * (1 - Math.exp(-dt * 1.6)); }
				scene.chaseHeading = this.chaseHeading;
			}
		} else this.chaseHeading = Number.NaN;
		const framing = frameShot(shot, scene);
		const position = new T.Vector3(...framing.position), target = new T.Vector3(...framing.target);
		// No shot places the lens inside the Keep or under the court; this guards the eased path between two shots.
		if (position.y < 0.3) position.y = 0.3;
		const axial = Math.hypot(position.x, position.z), clearance = KEEP_RADIUS_M + 0.12;
		if (axial < clearance && position.y < KEEP_ROOF_HEIGHT_M + 0.05) { const k = clearance / Math.max(axial, 0.001); position.x *= k; position.z *= k; }
		if (cut) { this.camera.position.copy(position); this.target.copy(target); this.camera.fov = framing.fov; }
		else {
			const smoothing = 1 - Math.exp(-dt * framing.stiffness);
			this.target.lerp(target, smoothing); this.camera.position.lerp(position, smoothing);
			this.camera.fov += (framing.fov - this.camera.fov) * smoothing;
		}
		this.camera.up.set(0, 1, 0); this.camera.lookAt(this.target); this.camera.updateProjectionMatrix();
	}
	render(snapshot: MatchSnapshot, now: number, context: RenderContext = {}) {
		if (this.disposed) return;
		const dt = Math.min(0.1, (now - this.lastTime) / 1000); this.lastTime = now;
		this.arena.keep.rotation.y = -snapshot.heading * Math.PI / 180;
		this.arena.guide.visible = this.guide; this.arena.cone.rotation.z = -snapshot.heading * Math.PI / 180;
		for (const p of snapshot.players) this.athletes.get(p.id)?.update(p, snapshot, p.id === this.selected, this.numbers);
		this.ball.visible = snapshot.ball.visible && !!snapshot.ball.pos; this.ballMarker.visible = this.ball.visible;
		if (snapshot.ball.pos) {
			// The engine's held-ball point is a possession record on the carrier's own axis,
			// not a hand position, so a ball drawn there floats beside the carrier's ear.
			// The athlete publishes where it is really held, and keeps publishing it through
			// a throw's launch window so the ball leaves the hand instead of teleporting to
			// the release origin. See `rig/carry.ts`.
			const holder = snapshot.ball.carrier ?? snapshot.ball.flight?.by ?? null;
			const shift = (holder ? this.athletes.get(holder)?.ballShift : null) ?? ZERO;
			this.ball.position.set(...toWorld(snapshot.ball.pos, snapshot.ball.height)).add(shift);
			this.ballMarker.position.set(...toWorld(snapshot.ball.pos, 0.065)).setX(this.ball.position.x).setZ(this.ball.position.z);
		}
		if (snapshot.elapsedSec < this.lastTrailTime || snapshot.elapsedSec - this.lastTrailTime > 1) this.trailPoints = [];
		if (snapshot.elapsedSec !== this.lastTrailTime) {
			if (snapshot.ball.kind === "flight" && this.ball.visible) {
				this.trailPoints.push(this.ball.position.clone()); if (this.trailPoints.length > 16) this.trailPoints.shift();
			} else this.trailPoints = [];
			this.trail.geometry.dispose(); this.trail.geometry = new T.BufferGeometry().setFromPoints(this.trailPoints);
			this.lastTrailTime = snapshot.elapsedSec;
		}
		this.trail.visible = this.showTrail && this.trailPoints.length > 1;
		if (this.mode === "orbit") this.controls.update();
		else this.direct(snapshot, dt, context);
		this.renderer.render(this.scene, this.camera);
	}
	dispose() {
		this.disposed = true; this.resize.disconnect(); this.controls.dispose(); disposeObject(this.scene); this.renderer.dispose(); this.renderer.domElement.remove();
	}
}
function disposeObject(root: T.Object3D) {
	root.traverse(node => {
		const renderable = node as T.Mesh;
		renderable.geometry?.dispose();
		if (renderable.material) for (const mat of Array.isArray(renderable.material) ? renderable.material : [renderable.material]) {
			const map = (mat as T.MeshStandardMaterial).map; map?.dispose(); mat.dispose();
		}
	});
}
