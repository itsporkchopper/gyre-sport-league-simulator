/**
 * Every surface in the arena used to be one flat MeshStandardMaterial colour, so
 * the court, the coping and the seating bowl all read as untextured plastic: a
 * modelled scene rather than a televised one. Nothing may be fetched over the
 * network, so the detail has to be generated. This module bakes the maps in a
 * canvas at boot -- a value-noise grain for the poured court, a brushed
 * anisotropic sweep for the brass apparatus, a scuffed ring for the coping and
 * the scrolling LED ribbon strip -- and caches them, so a second arena (the
 * franchise dialog mounting over the standalone page) pays for them once.
 *
 * All noise here is a hashed lattice, never Math.random: two boots produce
 * byte-identical maps, so a screenshot taken in the browser tests is stable.
 */
import * as T from "three";

/** Deterministic hash-based value noise; the same seed always paints the same map. */
function hash2(x: number, y: number, seed: number) {
	let h = Math.imul(x | 0, 0x27d4eb2d) ^ Math.imul(y | 0, 0x165667b1) ^ Math.imul(seed | 0, 0x9e3779b9);
	h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
	h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
	return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
/** Bilinear value noise on a wrapping lattice, so the map tiles without a visible seam. */
function valueNoise(x: number, y: number, period: number, seed: number) {
	const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
	const sx = xf * xf * (3 - 2 * xf), sy = yf * yf * (3 - 2 * yf);
	const wrap = (v: number) => ((v % period) + period) % period;
	const x0 = wrap(xi), x1 = wrap(xi + 1), y0 = wrap(yi), y1 = wrap(yi + 1);
	const a = hash2(x0, y0, seed), b = hash2(x1, y0, seed), c = hash2(x0, y1, seed), d = hash2(x1, y1, seed);
	return (a + (b - a) * sx) * (1 - sy) + (c + (d - c) * sx) * sy;
}
/** Summed octaves, normalised to 0..1. */
function fbm(x: number, y: number, octaves: number, period: number, seed: number) {
	let sum = 0, amplitude = 1, total = 0, freq = 1;
	for (let o = 0; o < octaves; o++) {
		sum += valueNoise(x * freq, y * freq, period * freq, seed + o * 101) * amplitude;
		total += amplitude; amplitude *= 0.5; freq *= 2;
	}
	return sum / total;
}

const cache = new Map<string, T.Texture>();
function baked(key: string, size: number, paint: (ctx: CanvasRenderingContext2D, size: number) => void, configure?: (texture: T.CanvasTexture) => void) {
	const hit = cache.get(key);
	if (hit) return hit;
	const canvas = document.createElement("canvas");
	canvas.width = canvas.height = size;
	paint(canvas.getContext("2d")!, size);
	const texture = new T.CanvasTexture(canvas);
	texture.wrapS = texture.wrapT = T.RepeatWrapping;
	texture.anisotropy = 8;
	texture.userData.shared = true;
	configure?.(texture);
	cache.set(key, texture);
	return texture;
}
/**
 * A viewer tearing down its scene disposes every texture it reaches. These are
 * cached across viewers -- the franchise app opens and closes the broadcast
 * repeatedly -- so a scene teardown must leave them alone or the next mount
 * hands out a texture whose GPU resource is already gone.
 */
export const isSharedTexture = (texture: T.Texture | null | undefined) => texture?.userData.shared === true;
/** Writes a per-pixel grey field into the canvas from a generator over 0..1 coordinates. */
function field(ctx: CanvasRenderingContext2D, size: number, generator: (u: number, v: number) => number) {
	const image = ctx.createImageData(size, size);
	for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
		const value = Math.max(0, Math.min(255, Math.round(generator(x / size, y / size) * 255)));
		const i = (y * size + x) * 4;
		image.data[i] = image.data[i + 1] = image.data[i + 2] = value; image.data[i + 3] = 255;
	}
	ctx.putImageData(image, 0, 0);
}

/**
 * Poured court roughness. Fine grain plus a broad blotch so the sheen breaks up
 * across the floor instead of sweeping it as one mirror; the highlight rolls
 * over the surface the way a sealed sports floor does under stadium lights.
 */
export function courtRoughness() {
	return baked("court-roughness", 512, (ctx, size) => field(ctx, size, (u, v) => {
		const grain = fbm(u * 96, v * 96, 3, 96, 11);
		const blotch = fbm(u * 6, v * 6, 3, 6, 29);
		return 0.42 + grain * 0.2 + blotch * 0.26;
	}), texture => { texture.repeat.set(9, 9); });
}
/** The matching micro-relief; keeps the specular from looking like glass. */
export function courtBump() {
	return baked("court-bump", 512, (ctx, size) => field(ctx, size, (u, v) => 0.5 + (fbm(u * 128, v * 128, 2, 128, 11) - 0.5) * 0.9),
		texture => { texture.repeat.set(9, 9); });
}
/** Brushed metal: an anisotropic sweep, so the Keep's shell catches light along its turn. */
export function brushedMetal() {
	return baked("brushed", 512, (ctx, size) => field(ctx, size, (u, v) => {
		const streak = fbm(u * 220, v * 5, 2, 220, 71);
		return 0.28 + streak * 0.34 + fbm(u * 40, v * 40, 2, 40, 7) * 0.12;
	}), texture => { texture.repeat.set(3, 1); });
}
/** Concrete-and-scuff for the coping wall and bowl risers. */
export function concreteRoughness() {
	return baked("concrete", 512, (ctx, size) => field(ctx, size, (u, v) => {
		const coarse = fbm(u * 18, v * 18, 4, 18, 43);
		const scuff = fbm(u * 150, v * 12, 2, 150, 97);
		return 0.6 + coarse * 0.24 + scuff * 0.14;
	}), texture => { texture.repeat.set(12, 2); });
}

/**
 * The scrolling LED ribbon. One wide strip is drawn once and animated by moving
 * the texture offset, so the boards cost no per-frame canvas work; the emissive
 * map is what the bloom pass turns into the glow that sells a lit arena.
 */
export function ribbonStrip(messages: readonly string[]) {
	const key = `ribbon:${messages.join("|")}`;
	const hit = cache.get(key);
	if (hit) return hit;
	const canvas = document.createElement("canvas");
	canvas.width = 2048; canvas.height = 128;
	const ctx = canvas.getContext("2d")!;
	ctx.fillStyle = "#04121b"; ctx.fillRect(0, 0, 2048, 128);
	ctx.textBaseline = "middle";
	ctx.textAlign = "center";
	const step = 2048 / messages.length;
	messages.forEach((message, i) => {
		// Cells are equal but words are not: a message wider than its cell used to
		// run straight into its neighbour, which on a wrapped board reads as two
		// overlapping slogans. Each one is shrunk to fit its own cell instead.
		const face = (size: number) => `700 ${size}px "Avenir Next", "Segoe UI", sans-serif`;
		ctx.font = face(62);
		const width = ctx.measureText(message).width;
		const room = step * 0.84;
		if (width > room) ctx.font = face(Math.max(20, Math.floor(62 * room / width)));
		ctx.fillStyle = i % 2 ? "#f2d99b" : "#9fdcec";
		ctx.fillText(message, step * (i + 0.5), 64);
	});
	// LED panels are a grid of emitters, not a continuous surface: darkening the
	// gaps is what reads as a board rather than a lit decal.
	ctx.globalCompositeOperation = "multiply";
	ctx.fillStyle = "#b9b9b9";
	for (let x = 0; x < 2048; x += 4) ctx.fillRect(x + 3, 0, 1, 128);
	for (let y = 0; y < 128; y += 4) ctx.fillRect(0, y + 3, 2048, 1);
	const texture = new T.CanvasTexture(canvas);
	texture.wrapS = texture.wrapT = T.RepeatWrapping;
	texture.colorSpace = T.SRGBColorSpace;
	texture.anisotropy = 8;
	texture.userData.shared = true;
	cache.set(key, texture);
	return texture;
}

/** A soft round alpha, used for the floodlight bloom cards and the crowd's flash pops. */
export function glowSprite() {
	const key = "glow";
	const hit = cache.get(key);
	if (hit) return hit;
	const canvas = document.createElement("canvas");
	canvas.width = canvas.height = 128;
	const ctx = canvas.getContext("2d")!;
	const gradient = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
	gradient.addColorStop(0, "#ffffff"); gradient.addColorStop(0.22, "#ffffffcc");
	gradient.addColorStop(0.55, "#ffffff33"); gradient.addColorStop(1, "#ffffff00");
	ctx.fillStyle = gradient; ctx.fillRect(0, 0, 128, 128);
	const texture = new T.CanvasTexture(canvas);
	texture.colorSpace = T.SRGBColorSpace;
	texture.userData.shared = true;
	cache.set(key, texture);
	return texture;
}

export function disposeBakedTextures() {
	for (const texture of cache.values()) texture.dispose();
	cache.clear();
}
