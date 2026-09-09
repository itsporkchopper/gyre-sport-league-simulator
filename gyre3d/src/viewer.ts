/** Broadcast camera direction and rendering consume snapshots without changing them. */
import * as T from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { createArena, material, mesh, palette } from "./arena";
import { Athlete, PICK_LAYER } from "./athlete";
import { Squad } from "./rig/squad";
import { kitFor } from "./kit";
import { toWorld } from "./playback";
import { BALL_DIAMETER_M, KEEP_RADIUS_M, KEEP_ROOF_HEIGHT_M } from "../../src/geometry/constants";
import { BallSurface } from "./soft/deform";
import { SoftWorld } from "./soft/world";
import { CAMERA_LABELS, Director, chaseHeadingOf, frameShot, sceneOf, subjectOf } from "./camera";
import type { CameraMode, DirectorStyle, ReplayRequest, Shot } from "./camera";
import type { MatchEvent, MatchSnapshot, MatchSpec } from "./match";
import { installEnvironment } from "./render/environment";
import type { ArenaEnvironment } from "./render/environment";
import { RenderPipeline, defaultRenderTier } from "./render/pipeline";
import { disposeObject } from "./render/dispose";
import { arenaName, normalizeArena } from "./arenas/catalog";
import type { ArenaId } from "./arenas/catalog";
import type { InsetRect, RenderTier } from "./render/pipeline";

export type { CameraMode, DirectorStyle, ReplayRequest, Shot };
export type { InsetRect, RenderTier };
export { RENDER_TIERS, RENDER_TIER_LABELS } from "./render/pipeline";
const ZERO = new T.Vector3();
/**
 * The least wall-clock time between two drawings of the replay inset, ms. Just under a
 * sixtieth of a second: a sixty-hertz display redraws it every frame, and a faster one
 * every other frame, which for a package at half speed is still every source frame.
 */
const INSET_REDRAW_MS = 15;
/** Which pass of the frame the scene is being bound for: the live feed, or the replay inset. */
type BindPass = "live" | "inset";
/** What the director needs beyond the snapshot: the event history, the replay state and what the host can do. */
export interface RenderContext {
	events?: readonly MatchEvent[];
	/** The viewer has rewound; the director covers from replay angles. */
	replay?: boolean;
	/** The host can open a slow-motion replay package in the picture-in-picture window right now. */
	allowReplay?: boolean;
}
export class Viewer {
	private scene = new T.Scene();
	private camera = new T.PerspectiveCamera(40, 1, 0.1, 160);
	private renderer: T.WebGLRenderer;
	private controls: OrbitControls;
	private arena: ReturnType<typeof createArena>;
	private arenaId: ArenaId = "foundry";
	private arenaStatus: HTMLDivElement;
	private athletes = new Map<string, Athlete>();
	/** The athletes' shared meshes and skeleton; one per match. See `rig/squad.ts`. */
	private squad: Squad | null = null;
	private ball: T.Mesh;
	private ballMarker: T.Mesh;
	private trail: T.Line;
	/**
	 * The ball trail is a history rather than a reading of one frame, so it cannot be
	 * rebuilt from the snapshot the way everything else in `bind` is. Each pass keeps
	 * its own: the live feed and the replay running in the inset are at different
	 * points in the match, and one list shared between them would be wiped on every
	 * cut across that gap and neither would ever draw.
	 */
	private trails: Record<BindPass, { points: T.Vector3[]; last: number }> = { live: { points: [], last: -1 }, inset: { points: [], last: -1 } };
	/** Which pass the trail geometry currently holds; a swap has to rebuild it. */
	private trailPass: BindPass | null = null;
	private resize: ResizeObserver;
	private target = new T.Vector3();
	private ray = new T.Raycaster();
	private lastTime = 0;
	private clock = 0;
	private disposed = false;
	private pipeline: RenderPipeline;
	private environment: ArenaEnvironment;
	private director = new Director();
	private pendingCut = true;
	private lastShot: Shot | null = null;
	private lastFocus: string | null = null;
	/** The chase camera's look bearing, eased across frames so a turning subject does not swing the lens. */
	private chase = { heading: Number.NaN };
	/** The inset carries its own bearing, so opening a chase replay does not drag the live lens with it. */
	private insetChase = { heading: Number.NaN };
	/** Wall-clock seconds since the last live frame, so the inset eases on the same beat. */
	private frameDt = 0;
	/** Wall-clock ms at which the inset's picture was last drawn, for its own rate. */
	private insetDrawnAt = Number.NEGATIVE_INFINITY;
	/** The replay package on air in the picture-in-picture window; null whenever it is closed. */
	private inset: (ReplayRequest & { cut: boolean }) | null = null;
	private insetCamera = new T.PerspectiveCamera(40, 16 / 9, 0.1, 160);
	private insetTarget = new T.Vector3();
	mode: CameraMode = "auto";
	/** The shot currently on air and its label, for the on-air note. */
	shot: Shot = "broadcast";
	shotLabel: string = CAMERA_LABELS.auto;
	selected: string | null = null;
	/** The director asked for a slow-motion replay package; the host decides whether to open the inset on it. */
	onReplay: (request: ReplayRequest) => void = () => {};
	get directorStyle(): DirectorStyle { return this.director.style; }
	set directorStyle(style: DirectorStyle) { this.director.style = style; }
	numbers = false;
	guide = false;
	showTrail = true;
	/** The soft pass: the ball as a spring, flesh with inertia, bodies that yield to and
	 * dent each other. Off, every vertex is where the rig put it. See `soft/world.ts`. */
	softBody = true;
	private world = new SoftWorld();
	private ballSurface: BallSurface;
	onSelect: (id: string) => void = () => {};
	onContextLost: () => void = () => {};
	constructor(private element: HTMLElement, tier?: RenderTier) {
		// Antialiasing is off on the context on purpose: the composited frame never
		// reaches the default framebuffer's multisample buffer, so requesting it
		// would allocate one that is only ever cleared. FXAA in the chain does the work.
		this.renderer = new T.WebGLRenderer({ antialias: false, powerPreference: "high-performance", stencil: false });
		this.renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75));
		this.renderer.shadowMap.enabled = true;
		// PCF, not PCFSoft: in this Three the soft type is deprecated and silently rewritten
		// to PCF at the first shadow render, so asking for it means every program compiled
		// before that render -- the warm-up included -- is keyed on a shadow type the frame
		// never draws with, and is linked a second time, mid-match, when the frame does.
		this.renderer.shadowMap.type = T.PCFShadowMap;
		this.renderer.toneMapping = T.ACESFilmicToneMapping; this.renderer.toneMappingExposure = 1.16;
		this.renderer.domElement.setAttribute("aria-label", "Live three-dimensional Gyre arena. Select a player using the match center, or drag in orbit camera.");
		this.renderer.domElement.setAttribute("role", "img");
		element.append(this.renderer.domElement);
		this.arenaStatus = document.createElement("div");
		this.arenaStatus.setAttribute("role", "status");
		this.arenaStatus.style.cssText = "position:absolute;left:16px;bottom:72px;z-index:3;padding:8px 12px;border-radius:6px;background:#101b2eed;color:#e7edf7;font:13px system-ui;pointer-events:none";
		this.arenaStatus.hidden = true; element.append(this.arenaStatus);
		element.dataset.arena = "foundry"; element.dataset.arenaStatus = "ready";
		this.environment = installEnvironment(this.scene, this.renderer);
		const startingTier = tier ?? defaultRenderTier(this.renderer);
		// The bowl is built once, so its size follows the tier the machine starts
		// on, not the tier it may drift to later: rebuilding a stadium mid-match to
		// chase a frame budget would cost more than it saved and would pop on screen.
		this.arena = createArena(this.scene, startingTier === "plain" ? "lean" : "full");
		this.ball = mesh(new T.SphereGeometry(BALL_DIAMETER_M / 2, 24, 16), material(0xfffce6, { roughness: 0.3, metalness: 0.05, emissive: 0x8c8452, emissiveIntensity: 0.45, envMapIntensity: 1.1 }), this.scene);
		this.ballSurface = new BallSurface(this.ball.geometry);
		this.ballMarker = mesh(new T.RingGeometry(0.14, 0.21, 32), new T.MeshBasicMaterial({ color: 0xffed9c, transparent: true, opacity: 0.7, side: T.DoubleSide }), this.scene); this.ballMarker.rotation.x = -Math.PI / 2;
		this.trail = new T.Line(new T.BufferGeometry(), new T.LineBasicMaterial({ color: 0xffe5a5, transparent: true, opacity: 0.55 })); this.scene.add(this.trail);
		this.camera.position.set(36, 29, 40);
		this.controls = new OrbitControls(this.camera, this.renderer.domElement);
		this.controls.enableDamping = true; this.controls.maxPolarAngle = Math.PI / 2.1; this.controls.minDistance = 5; this.controls.maxDistance = 78; this.controls.enabled = false;
		this.pipeline = new RenderPipeline(this.renderer, this.scene, this.camera, startingTier);
		this.pipeline.onShadowScale = size => this.environment.setShadowScale(size);
		this.pipeline.applyShadowScale();
		this.resize = new ResizeObserver(() => this.fit()); this.resize.observe(element); this.fit();
		let downX = 0, downY = 0;
		this.renderer.domElement.addEventListener("pointerdown", e => { downX = e.clientX; downY = e.clientY; });
		this.renderer.domElement.addEventListener("pointerup", e => {
			if (Math.hypot(e.clientX - downX, e.clientY - downY) > 5) return;
			const rect = this.element.getBoundingClientRect();
			this.ray.setFromCamera(new T.Vector2((e.clientX - rect.left) / rect.width * 2 - 1, -(e.clientY - rect.top) / rect.height * 2 + 1), this.camera);
			const roots = [...this.athletes.values()].map(a => a.root).filter(r => r.visible);
			this.ray.layers.set(PICK_LAYER);
			const hit = this.ray.intersectObjects(roots, true)[0]; let node = hit?.object;
			while (node && !node.userData.playerId) node = node.parent ?? undefined;
			if (node) this.onSelect(node.userData.playerId);
		});
		this.renderer.domElement.addEventListener("webglcontextlost", e => { e.preventDefault(); this.onContextLost(); });
	}
	private fit() {
		const { width, height } = this.element.getBoundingClientRect();
		this.camera.aspect = width / Math.max(1, height); this.camera.updateProjectionMatrix();
		this.pipeline.setSize(width, height);
	}
	/** The look the host asks for; the pipeline may run below it on a slow machine. */
	get renderTier(): RenderTier { return this.pipeline.requestedTier; }
	set renderTier(tier: RenderTier) { this.pipeline.requestedTier = tier; this.fit(); }
	/** `auto` re-asks the driver what it is, so the setting survives a GPU change. */
	setRenderQuality(quality: RenderTier | "auto") {
		this.renderTier = quality === "auto" ? defaultRenderTier(this.renderer) : quality;
	}
	/** The tier actually on screen right now, after any automatic demotion. */
	get activeRenderTier(): RenderTier { return this.pipeline.tier; }
	/** Freeze the grain so a screenshot of a paused broadcast repeats exactly. */
	set animateGrain(animate: boolean) { this.pipeline.animateGrain = animate; }
	private setArena(id: ArenaId) {
		if (id === this.arenaId) return;
		this.arena.dispose(); this.scene.remove(this.arena.root); disposeObject(this.arena.root);
		this.arenaId = id;
		this.camera.far = id === "foundry" ? 160 : 500; this.camera.updateProjectionMatrix();
		this.environment.setArena(id);
		const arena = this.arena = createArena(this.scene, this.activeRenderTier === "plain" ? "lean" : "full", id);
		this.element.dataset.arena = id; this.element.dataset.arenaStatus = "loading";
		this.renderer.domElement.setAttribute("aria-label", `Live three-dimensional Gyre match at ${arenaName(id)}. Select a player using the match center, or drag in orbit camera.`);
		this.arenaStatus.textContent = `Loading ${arenaName(id)}…`;
		this.arenaStatus.hidden = id === "foundry";
		void arena.ready.then(() => {
			if (this.disposed || this.arena !== arena) return;
			this.element.dataset.arenaStatus = "ready"; this.arenaStatus.hidden = true;
		}).catch(() => {
			if (this.disposed || this.arena !== arena) return;
			this.element.dataset.arenaStatus = "error";
			this.arenaStatus.textContent = "The arena scenery could not load. The match can continue; reopen the broadcast to retry.";
			this.arenaStatus.hidden = false;
		});
	}
	setMatch(spec: MatchSpec) {
		this.setArena(normalizeArena(spec.arena));
		for (const athlete of this.athletes.values()) { this.scene.remove(athlete.root); disposeObject(athlete.root); }
		this.athletes.clear(); this.trails.live = { points: [], last: -1 }; this.trails.inset = { points: [], last: -1 }; this.trailPass = null; this.selected = null;
		this.squad?.dispose(); const squad = this.squad = new Squad();
		this.world.reset("live"); this.world.reset("inset");
		this.director = new Director(this.director.style); this.pendingCut = true;
		this.arena.setOccasion(spec.occasion ?? "regular");
		// A league request carries no shirt numbers -- only the exhibition builder stamps
		// them -- so the roster position stands in, exactly as the roster panel does it.
		// Reading `number!` off the request printed "undefined" on every franchise shirt.
		// The home club wears its home kit and the visitor its away kit, so a fixture is
		// always a dark shirt against a pale one whichever two clubs the schedule drew.
		for (const side of ["home", "away"] as const) {
			const kit = kitFor(spec.request[side], side);
			spec.request[side].roster.forEach((p, i) => {
				const athlete = new Athlete(p.playerId, kit, p.number ?? i + 1, squad); this.athletes.set(p.playerId, athlete); this.scene.add(athlete.root);
			});
		}
		squad.commit(); this.scene.add(squad.root);
		this.warm();
	}
	/**
	 * Link every program the match can ask for before the first frame. The renderer
	 * compiles a shader the first time something wearing it is drawn, and two things
	 * are not drawn until the match is under way: the ball trail, which needs a ball in
	 * flight, and an athlete's number, which needs a selection. Each cost a frame of
	 * thirty milliseconds when it arrived -- a visible hitch, mid-play, on every match.
	 * `compile` only sees what is visible, so the trail is shown for the call with a
	 * stand-in pair of points; a fresh athlete's number and marker are visible until
	 * their first update, which is why this runs before any frame is bound.
	 */
	private warm() {
		this.trail.geometry.dispose(); this.trail.geometry = new T.BufferGeometry().setFromPoints([new T.Vector3(0, 1, 0), new T.Vector3(0, 1.1, 0)]);
		this.trail.visible = true;
		this.pipeline.compile();
		this.trail.visible = false;
		this.trailPass = null;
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
		if (this.mode === "auto") {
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
		this.place(this.camera, this.target, this.chase, shot, focus, snapshot, dt, cut);
	}
	/**
	 * Put one camera on one shot. Framing is a pure function of the shot, the scene and
	 * the arena, so the live lens and the inset's lens run the same code over their own
	 * position, target and chase bearing; the two share the geometry and nothing else.
	 */
	private place(camera: T.PerspectiveCamera, target: T.Vector3, chase: { heading: number }, shot: Shot, focus: string | null, snapshot: MatchSnapshot, dt: number, cut: boolean) {
		const scene = sceneOf(snapshot, camera.aspect < 1, focus);
		if (shot === "chase") {
			const subject = subjectOf(scene);
			if (subject) {
				const desired = chaseHeadingOf(subject);
				if (cut || !Number.isFinite(chase.heading)) chase.heading = desired;
				else { const delta = ((desired - chase.heading + 540) % 360) - 180; chase.heading += delta * (1 - Math.exp(-dt * 1.6)); }
				scene.chaseHeading = chase.heading;
			}
		} else chase.heading = Number.NaN;
		const framing = frameShot(shot, scene, this.arenaId);
		const position = new T.Vector3(...framing.position), look = new T.Vector3(...framing.target);
		// No shot places the lens inside the Keep or under the court; this guards the eased path between two shots.
		if (position.y < 0.3) position.y = 0.3;
		const axial = Math.hypot(position.x, position.z), clearance = KEEP_RADIUS_M + 0.12;
		if (axial < clearance && position.y < KEEP_ROOF_HEIGHT_M + 0.05) { const k = clearance / Math.max(axial, 0.001); position.x *= k; position.z *= k; }
		if (cut) { camera.position.copy(position); target.copy(look); camera.fov = framing.fov; }
		else {
			const smoothing = 1 - Math.exp(-dt * framing.stiffness);
			target.lerp(look, smoothing); camera.position.lerp(position, smoothing);
			camera.fov += (framing.fov - camera.fov) * smoothing;
		}
		camera.up.set(0, 1, 0); camera.lookAt(target); camera.updateProjectionMatrix();
	}
	/**
	 * Bind the whole scene to one observed frame: the Keep's heading, the bodies, the
	 * ball and its trail. Everything but the trail is a pure function of the frame
	 * handed in, which is what lets the scene be bound twice in a frame -- once live,
	 * once for the replay running in the picture-in-picture window -- without either
	 * pass carrying state into the other. Presentation only; nothing is written back.
	 */
	private bind(snapshot: MatchSnapshot, pass: BindPass) {
		this.arena.keep.rotation.y = -snapshot.heading * Math.PI / 180;
		this.arena.guide.visible = this.guide; this.arena.cone.rotation.z = -snapshot.heading * Math.PI / 180;
		// Crowding is read off the published positions before any pose is solved, so
		// the solve and the soft pass after it are one frame with no lag between them.
		const crowd = this.softBody ? this.world.crowd(snapshot) : null;
		for (const p of snapshot.players) this.athletes.get(p.id)?.update(p, snapshot, p.id === this.selected, this.numbers, crowd?.get(p.id));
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
		// The soft pass: every body has posed and the ball is placed, so the capsules,
		// the contacts and the dents can all be read off this frame and nothing else.
		if (this.softBody) {
			const holder = snapshot.ball.carrier;
			const soft = this.world.frame(snapshot, pass, this.athletes.values(), this.ball.visible ? this.ball.position : null, this.ball.visible ? holder : null);
			for (const athlete of this.athletes.values()) { const frame = soft.frames.get(athlete.id); if (frame && athlete.visible) athlete.deform(frame); }
			this.ballSurface.apply(soft.squash, soft.ballColliders, this.ball.position);
		} else this.ballSurface.restore();
		const trail = this.trails[pass];
		if (snapshot.elapsedSec < trail.last || snapshot.elapsedSec - trail.last > 1) trail.points = [];
		let moved = this.trailPass !== pass;
		if (snapshot.elapsedSec !== trail.last) {
			if (snapshot.ball.kind === "flight" && this.ball.visible) {
				trail.points.push(this.ball.position.clone()); if (trail.points.length > 16) trail.points.shift();
			} else trail.points = [];
			trail.last = snapshot.elapsedSec; moved = true;
		}
		if (moved) {
			this.trail.geometry.dispose(); this.trail.geometry = new T.BufferGeometry().setFromPoints(trail.points);
			this.trailPass = pass;
		}
		this.trail.visible = this.showTrail && trail.points.length > 1;
	}
	render(snapshot: MatchSnapshot, now: number, context: RenderContext = {}) {
		if (this.disposed) return;
		const dt = Math.min(0.1, (now - this.lastTime) / 1000); this.lastTime = now;
		this.frameDt = dt;
		// Presentation time, not match time: it must keep running while the match is
		// paused or scrubbed, and it must never be read back into engine state.
		this.clock += dt;
		this.environment.update(this.clock);
		this.arena.update(this.clock);
		this.bind(snapshot, "live");
		if (this.mode === "orbit") this.controls.update();
		else this.direct(snapshot, dt, context);
		this.pipeline.render(this.clock);
	}
	/**
	 * Open the picture-in-picture window on a replay package. The live feed is not
	 * touched: it stays on the match, at the live edge, at its own rate, while the
	 * package runs slowed in the corner of the frame. The angle is the one the
	 * director asked for and it is held for the length of the package, which is what
	 * a replay is -- a second look from one camera, not a second show.
	 */
	openInset(request: ReplayRequest) {
		this.inset = { ...request, cut: true };
		this.insetChase.heading = Number.NaN;
	}
	closeInset() { this.inset = null; }
	/**
	 * The replay pass. The same scene is rebound to the frame the package is showing
	 * and drawn again into a region of the canvas from the package's own camera. It
	 * runs after the live frame so it lands on top of it; the scene is left standing
	 * on the replay and is rebound to live at the top of the next frame.
	 */
	renderInset(snapshot: MatchSnapshot, rect: InsetRect) {
		const inset = this.inset;
		if (this.disposed || !inset || rect.width < 1 || rect.height < 1) return;
		// A replay pass is a second whole frame: every athlete posed and threaded again
		// and the scene drawn again, shadows included. On a fast display that was the
		// slow-motion window costing more than the live match at a rate slow motion
		// cannot use, so the picture is redrawn at no more than about sixty a second
		// and merely laid over the frame in between. A cut always draws.
		if (!inset.cut && this.lastTime - this.insetDrawnAt < INSET_REDRAW_MS && this.pipeline.canBlitInset) { this.pipeline.blitInset(rect); return; }
		this.insetDrawnAt = this.lastTime;
		this.bind(snapshot, "inset");
		this.insetCamera.aspect = rect.width / rect.height;
		this.insetCamera.near = this.camera.near; this.insetCamera.far = this.camera.far;
		this.place(this.insetCamera, this.insetTarget, this.insetChase, inset.shot, inset.focusId, snapshot, this.frameDt, inset.cut);
		inset.cut = false;
		this.pipeline.renderInset(this.insetCamera, rect);
	}
	dispose() {
		this.disposed = true; this.resize.disconnect(); this.controls.dispose();
		this.arena.dispose(); this.arenaStatus.remove(); this.squad?.dispose();
		this.pipeline.dispose(); this.environment.dispose();
		disposeObject(this.scene); this.renderer.dispose(); this.renderer.domElement.remove();
	}
}
