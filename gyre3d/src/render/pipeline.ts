/**
 * The viewer used to call `renderer.render` straight to the canvas. That gives a
 * correct picture and a flat one: no ambient occlusion under the players or in
 * the seating bowl, no bloom off the floodlights, the Halo or the ribbon boards,
 * no grade, and multisampling that dies the moment anything else is added. This
 * owns the composited frame instead.
 *
 * Chain: render -> bloom -> tone map and colour space -> antialias -> grade.
 * Antialiasing and the grade sit after OutputPass because both want
 * display-space input.
 *
 * There is deliberately no ambient-occlusion pass. GTAOPass was in this chain and
 * drew a hard vertical seam down the middle of every frame -- visible across the
 * court and the seating bowl alike, present with shadows disabled, and unchanged
 * by radius, thickness, sample count or the screen-space radius mode. The picture
 * without it is clean, so the pass was cut rather than shipped: contact darkening
 * is worth having, but not at the price of a line through the broadcast.
 *
 * Not every machine can carry all of it, and a broadcast that stutters is worse
 * than one that is slightly plainer, so the pipeline is tiered and demotes
 * itself: a sustained run of slow frames drops a tier, and a long clean run at a
 * reduced tier is allowed to climb back once. It never oscillates, because each
 * promotion raises the bar it must beat to be promoted again.
 */
import * as T from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { ShaderPass } from "three/addons/postprocessing/ShaderPass.js";
import { FXAAShader } from "three/addons/shaders/FXAAShader.js";
import { GradeShader } from "./grade";

/** What the machine is asked to carry. `plain` is the original direct render. */
export type RenderTier = "cinematic" | "broadcast" | "clean" | "plain";
export const RENDER_TIERS: readonly RenderTier[] = ["cinematic", "broadcast", "clean", "plain"];
export const RENDER_TIER_LABELS: Record<RenderTier, string> = {
	cinematic: "Cinematic - full resolution, bloom and grade",
	broadcast: "Broadcast - bloom and grade",
	clean: "Clean - grade only",
	plain: "Plain - no post-processing",
};

/** Where the picture-in-picture window sits on the canvas, in CSS pixels from the top left. */
export interface InsetRect { x: number; y: number; width: number; height: number }

interface TierSpec {
	bloom: boolean;
	/** Grade strength; the lower tiers keep a trace of the look for continuity. */
	grade: number;
	/** Device pixel ratio ceiling. Post-processing costs scale with the square of this. */
	pixelRatio: number;
	/**
	 * Shadow map edge. A machine on a low tier is already struggling, and the shadow
	 * pass is a whole second rasterisation of the scene: it has to come down with
	 * everything else. The filter itself is PCF at every tier: this Three has retired
	 * the separate soft type and rewrites it to PCF at the first shadow render, and a
	 * type that changes under the renderer re-keys every program it has compiled.
	 */
	shadow: number;
}
const TIERS: Record<RenderTier, TierSpec> = {
	cinematic: { bloom: true, grade: 1, pixelRatio: 2, shadow: 2048 },
	broadcast: { bloom: true, grade: 1, pixelRatio: 1.5, shadow: 1536 },
	clean: { bloom: false, grade: 0.75, pixelRatio: 1.25, shadow: 1024 },
	plain: { bloom: false, grade: 0, pixelRatio: 1, shadow: 512 },
};

/** Frames slower than this count against the current tier. 60 Hz leaves 16.7 ms. */
const SLOW_FRAME_MS = 27;
/**
 * A frame this slow is not a hiccup, it is the wrong tier, and waiting out the
 * normal count would mean seconds of an unusable interface: it is charged as
 * eight ordinary slow frames, so a machine that cannot carry the look at all
 * steps down within about a second rather than a minute.
 */
const STALL_FRAME_MS = 90;
/** Consecutive slow frames before a demotion; about a second of genuine trouble. */
const DEMOTE_AFTER = 55;
/** Consecutive fast frames before the first promotion; roughly six clean seconds. */
const PROMOTE_AFTER = 360;

/**
 * Where to start. A software rasteriser (headless browsers, a machine with no
 * usable GPU, a locked-down driver) will render the top tier at seconds per
 * frame, and the adaptive demotion would then spend that whole descent showing
 * an unusable picture. Asking the driver what it is costs one context query.
 */
export function defaultRenderTier(renderer: T.WebGLRenderer): RenderTier {
	try {
		const gl = renderer.getContext();
		const info = gl.getExtension("WEBGL_debug_renderer_info");
		const name = String(info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : "");
		if (/swiftshader|llvmpipe|softpipe|software|basic render|microsoft basic/i.test(name)) return "plain";
	} catch { /* A driver that will not identify itself is treated as capable. */ }
	return "cinematic";
}

export class RenderPipeline {
	private composer: EffectComposer | null = null;
	private renderPass: RenderPass;
	private bloom: UnrealBloomPass | null = null;
	private fxaa: ShaderPass | null = null;
	private grade: ShaderPass | null = null;
	private output = new OutputPass();
	/**
	 * The inset's own target and its blit. The inset used to be drawn straight to the
	 * canvas so that it came out tone-mapped like the composited picture behind it,
	 * and Three does suspend tone mapping inside a render target: so every material in
	 * the scene alternated between the two states each frame the inset was on air,
	 * had its program parameters re-derived twice a frame, and on the first replay
	 * package of the match linked a second variant of every program at once, which
	 * was a stall of a fifth of a second in the middle of the replay it was opening.
	 * The inset is drawn into a target of its own like the main picture, and tone
	 * mapped by the same OutputPass on its way to the canvas.
	 */
	private insetTarget: T.WebGLRenderTarget | null = null;
	private insetOutput = new OutputPass();
	private width = 1;
	private height = 1;
	private slowFrames = 0;
	private fastFrames = 0;
	private promoteAfter = PROMOTE_AFTER;
	private ceiling: RenderTier;
	private current: RenderTier;
	/** Set false to freeze grain and let a screenshot repeat exactly. */
	animateGrain = true;
	/** The environment owns the light rig, so it resizes its own shadow map. */
	onShadowScale: ((size: number) => void) | null = null;

	constructor(private renderer: T.WebGLRenderer, private scene: T.Scene, private camera: T.PerspectiveCamera, requested: RenderTier = "cinematic") {
		this.renderPass = new RenderPass(scene, camera);
		this.ceiling = requested;
		this.current = requested;
		this.build();
		this.apply(requested);
	}

	/** Re-emit the current tier's shadow scale; the owner wires the callback after construction. */
	applyShadowScale() { this.onShadowScale?.(TIERS[this.current].shadow); }

	get tier() { return this.current; }
	/** The tier the viewer asked for; the pipeline may be running below it. */
	get requestedTier() { return this.ceiling; }
	set requestedTier(tier: RenderTier) {
		if (tier === this.ceiling) return;
		this.ceiling = tier; this.slowFrames = this.fastFrames = 0; this.promoteAfter = PROMOTE_AFTER;
		this.apply(tier);
	}

	private build() {
		const target = new T.WebGLRenderTarget(1, 1, {
			type: T.HalfFloatType,
			colorSpace: T.LinearSRGBColorSpace,
			samples: 0,
		});
		this.composer = new EffectComposer(this.renderer, target);
		this.composer.setPixelRatio(1);
		this.grade = new ShaderPass(GradeShader);
		this.fxaa = new ShaderPass(FXAAShader);
	}

	/** Rebuild the pass list for a tier. Passes are constructed lazily and kept. */
	private apply(tier: RenderTier) {
		this.current = tier;
		const spec = TIERS[tier];
		this.renderer.setPixelRatio(Math.min(devicePixelRatio, spec.pixelRatio));
		this.renderer.shadowMap.type = T.PCFShadowMap;
		this.onShadowScale?.(spec.shadow);
		const composer = this.composer;
		if (!composer) return;
		for (const pass of composer.passes.slice()) composer.removePass(pass);
		if (tier === "plain") { this.setSize(this.width, this.height); return; }
		composer.addPass(this.renderPass);
		if (spec.bloom) {
			// The threshold sits above white-under-key on purpose: chalk lines and the
			// players' kit are bright, but only the lamps, the Halo and the ribbon
			// boards are *emitting*, and those are the only things that should glow.
			this.bloom ??= new UnrealBloomPass(new T.Vector2(this.width, this.height), 0.5, 0.55, 1.5);
			composer.addPass(this.bloom);
		}
		composer.addPass(this.output);
		if (this.fxaa) composer.addPass(this.fxaa);
		if (this.grade) {
			this.grade.uniforms.uAmount!.value = spec.grade;
			if (spec.grade > 0) composer.addPass(this.grade);
		}
		this.setSize(this.width, this.height);
	}

	setSize(width: number, height: number) {
		this.width = Math.max(1, width); this.height = Math.max(1, height);
		this.renderer.setSize(this.width, this.height);
		const ratio = this.renderer.getPixelRatio();
		const bufferWidth = this.width * ratio, bufferHeight = this.height * ratio;
		this.composer?.setSize(bufferWidth, bufferHeight);
		this.bloom?.setSize(bufferWidth, bufferHeight);
		if (this.fxaa) this.fxaa.material.uniforms.resolution!.value.set(1 / bufferWidth, 1 / bufferHeight);
		if (this.grade) this.grade.uniforms.uAspect!.value = this.width / this.height;
	}

	/**
	 * Link the programs a frame at this tier will use, for everything visible in the
	 * scene. A material's program is not one program: Three keys it on whether the
	 * draw lands in a render target -- tone mapping and the output colour space move
	 * out of the material and into the OutputPass when it does -- so a compile against
	 * the bare canvas links variants the composited tiers never draw with, and the
	 * first frame that needs the real ones still stalls to link them. The compile is
	 * made with the chain's own target bound, which is where every scene draw goes.
	 */
	compile() {
		const composited = this.current !== "plain" && !!this.composer;
		this.renderer.setRenderTarget(composited ? this.composer!.renderTarget1 : null);
		this.renderer.compile(this.scene, this.camera);
		this.renderer.setRenderTarget(null);
	}

	/** One frame, plus the health bookkeeping that decides the next tier. */
	render(elapsedSec: number) {
		if (this.grade && this.animateGrain) this.grade.uniforms.uTime!.value = elapsedSec;
		const started = performance.now();
		if (this.current === "plain" || !this.composer) this.renderer.render(this.scene, this.camera);
		else this.composer.render();
		this.adapt(performance.now() - started);
	}

	/**
	 * The picture-in-picture pass: the same scene drawn a second time into a region
	 * of the same canvas, after the composited frame and over the top of it.
	 *
	 * It is deliberately not composited. The chain owns the whole canvas, so a second
	 * composited pass would mean a second chain at a second size, and an inset a few
	 * hundred pixels wide gains nothing from bloom and a grade that are both graded
	 * for a full frame. Drawing straight to the default framebuffer still tone-maps,
	 * because Three only suspends tone mapping when rendering into a target, so the
	 * inset carries the same exposure as the picture behind it.
	 *
	 * The scissor is what makes this safe: the automatic clear at the top of a render
	 * is confined to the box, so the live frame underneath survives everywhere else.
	 * The frame time is not charged to the governor -- the inset is on air for a few
	 * seconds at a time, and a tier demotion triggered by it would outlast it.
	 */
	renderInset(camera: T.PerspectiveCamera, rect: InsetRect) {
		const box = this.insetBox(rect);
		if (!box) return;
		const composited = this.current !== "plain" && !!this.composer;
		if (composited) {
			// Into a target, so the materials stay in the state the main chain left them in.
			const ratio = this.renderer.getPixelRatio();
			const bufferWidth = Math.max(1, Math.round(box.width * ratio)), bufferHeight = Math.max(1, Math.round(box.height * ratio));
			const target = this.insetTarget ??= new T.WebGLRenderTarget(bufferWidth, bufferHeight, { type: T.HalfFloatType, colorSpace: T.LinearSRGBColorSpace, samples: 0 });
			if (target.width !== bufferWidth || target.height !== bufferHeight) target.setSize(bufferWidth, bufferHeight);
			this.renderer.setRenderTarget(target);
			this.renderer.render(this.scene, camera);
			this.renderer.setRenderTarget(null);
		}
		this.clip(box);
		if (composited) this.blit(); else this.renderer.render(this.scene, camera);
		this.unclip();
	}

	/**
	 * Whether the inset's last picture can be put back on the canvas without drawing
	 * the scene again. The composited frame repaints the whole canvas every frame, so
	 * the window has to be laid over it every frame; but the picture in it is a render
	 * target that outlives the frame, and a replay at half speed has no use for a new
	 * one at a hundred and twenty a second. The plain tier draws straight to the canvas
	 * and keeps nothing, so it has nothing to put back and draws every time.
	 */
	get canBlitInset(): boolean { return this.current !== "plain" && !!this.composer && !!this.insetTarget; }

	/** Lay the inset's last picture over the frame again, at `rect`, without rendering the scene. */
	blitInset(rect: InsetRect) {
		if (!this.canBlitInset) return;
		const box = this.insetBox(rect);
		if (!box) return;
		this.clip(box); this.blit(); this.unclip();
	}

	/** The inset in GL terms: whole pixels, measured from the bottom, or null when it is entirely off the canvas. */
	private insetBox(rect: InsetRect): { x: number; bottom: number; width: number; height: number } | null {
		const width = Math.max(1, Math.round(rect.width)), height = Math.max(1, Math.round(rect.height));
		const x = Math.round(rect.x), y = Math.round(rect.y);
		if (x + width <= 0 || y + height <= 0 || x >= this.width || y >= this.height) return null;
		return { x, bottom: this.height - y - height, width, height };
	}
	private clip(box: { x: number; bottom: number; width: number; height: number }) {
		this.renderer.setViewport(box.x, box.bottom, box.width, box.height);
		this.renderer.setScissor(box.x, box.bottom, box.width, box.height);
		this.renderer.setScissorTest(true);
	}
	private unclip() {
		this.renderer.setScissorTest(false);
		this.renderer.setViewport(0, 0, this.width, this.height);
		this.renderer.setScissor(0, 0, this.width, this.height);
	}
	private blit() {
		this.insetOutput.renderToScreen = true;
		this.insetOutput.render(this.renderer, null as unknown as T.WebGLRenderTarget, this.insetTarget!, 0, false);
	}

	private adapt(frameMs: number) {
		if (frameMs > SLOW_FRAME_MS) { this.slowFrames += frameMs > STALL_FRAME_MS ? 8 : 1; this.fastFrames = 0; }
		else { this.fastFrames++; this.slowFrames = 0; }
		const index = RENDER_TIERS.indexOf(this.current);
		if (this.slowFrames >= DEMOTE_AFTER && index < RENDER_TIERS.length - 1) {
			this.slowFrames = 0;
			this.apply(RENDER_TIERS[index + 1]!);
			return;
		}
		const ceilingIndex = RENDER_TIERS.indexOf(this.ceiling);
		if (this.fastFrames >= this.promoteAfter && index > ceilingIndex) {
			this.fastFrames = 0;
			// Each promotion doubles the evidence the next one needs, so a machine
			// that sits on the boundary settles instead of flickering between tiers.
			this.promoteAfter *= 2;
			this.apply(RENDER_TIERS[index - 1]!);
		}
	}

	dispose() {
		this.bloom?.dispose(); this.fxaa?.dispose(); this.grade?.dispose();
		this.output.dispose(); this.renderPass.dispose(); this.composer?.dispose();
		this.insetOutput.dispose(); this.insetTarget?.dispose(); this.insetTarget = null;
		this.composer = null;
	}
}
