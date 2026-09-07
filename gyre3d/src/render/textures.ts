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
import { CINDER_RADIUS_M, PITCH_RADIUS_M, RING_RADIUS_M, VERGE_RADIUS_M } from "../../../src/geometry/constants";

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

/**
 * The court a championship is played on should not be the court a Tuesday in
 * the regular season is played on. Postseason dress is paint, so it is painted:
 * one baked polar canvas laid over the floor as a single transparent disc,
 * costing one draw call and nothing per frame, rather than a second set of
 * rings and letters built out of geometry.
 *
 * Two rules shape the art. It is measured against the sport's own radii -- the
 * Ring, the Cinder, the Verge -- because a decal with its own private numbers
 * would drift off the court the first time a law moved. And it never covers
 * chalk: the Collar, Ring, Cinder and Verge lines are laws of the game, so the
 * disc is laid under them, and the art keeps clear of the venue's own marks --
 * the bearing numerals at 17.5 m and the two floor wordmarks on the gate axis.
 *
 * Letter tops point inward, at the Keep. That is how a floor wordmark reads to
 * a camera standing outside the arc it sits on, which is where every camera in
 * this arena stands.
 */
const DECAL_SIZE = 2048;
const DECAL_PX_PER_M = DECAL_SIZE / (2 * PITCH_RADIUS_M);
const DECAL_MID = DECAL_SIZE / 2;
const TAU = Math.PI * 2;
/** Metres to canvas pixels; every radius below is written in metres. */
const px = (metres: number) => metres * DECAL_PX_PER_M;
/** A painted annulus, drawn as an outer circle with the inner one wound back out of it. */
function annulus(ctx: CanvasRenderingContext2D, inner: number, outer: number) {
	ctx.beginPath();
	ctx.arc(DECAL_MID, DECAL_MID, px(outer), 0, TAU);
	ctx.arc(DECAL_MID, DECAL_MID, px(inner), 0, TAU, true);
	ctx.fill();
}
/** One measured cell per glyph: its own advance plus the tracking that follows it. */
function arcGlyphs(ctx: CanvasRenderingContext2D, text: string, height: number, tracking: number) {
	ctx.font = `700 ${px(height)}px "Avenir Next", "Segoe UI", sans-serif`;
	ctx.textAlign = "center"; ctx.textBaseline = "middle";
	return [...text].map(glyph => ({ glyph, width: ctx.measureText(glyph).width + px(tracking) }));
}
/** The angle the same call to `arcText` will occupy, so other art can be kept off it. */
function arcWidth(ctx: CanvasRenderingContext2D, text: string, radius: number, height: number, tracking: number) {
	return arcGlyphs(ctx, text, height, tracking).reduce((sum, g) => sum + g.width, 0) / px(radius);
}
/**
 * A word bent around a bearing. Each glyph is placed on its own radius vector and
 * turned by the negative of that bearing, which is the rotation that leaves the
 * letter upright to a viewer outside the arc with the top of the letter pointing
 * at the centre of the court.
 */
function arcText(ctx: CanvasRenderingContext2D, text: string, bearing: number, radius: number, height: number, tracking: number) {
	const r = px(radius);
	const glyphs = arcGlyphs(ctx, text, height, tracking);
	let angle = bearing - glyphs.reduce((sum, g) => sum + g.width, 0) / r / 2;
	for (const { glyph, width } of glyphs) {
		angle += width / r / 2;
		ctx.save();
		ctx.translate(DECAL_MID + Math.sin(angle) * r, DECAL_MID + Math.cos(angle) * r);
		ctx.rotate(-angle);
		ctx.fillText(glyph, 0, 0);
		ctx.restore();
		angle += width / r / 2;
	}
}
/** A hairline ring, thin enough to read as a struck line rather than as paint. */
function hairline(ctx: CanvasRenderingContext2D, radius: number, width: number) {
	ctx.beginPath();
	ctx.lineWidth = px(width);
	ctx.arc(DECAL_MID, DECAL_MID, px(radius), 0, TAU);
	ctx.stroke();
}
/** A radial bar on a bearing, struck across a band from `inner` to `outer`. */
function tick(ctx: CanvasRenderingContext2D, bearing: number, inner: number, outer: number, width: number) {
	ctx.beginPath();
	ctx.lineWidth = px(width);
	ctx.moveTo(DECAL_MID + Math.sin(bearing) * px(inner), DECAL_MID + Math.cos(bearing) * px(inner));
	ctx.lineTo(DECAL_MID + Math.sin(bearing) * px(outer), DECAL_MID + Math.cos(bearing) * px(outer));
	ctx.stroke();
}
/**
 * The postseason court. Two earlier passes failed the same way, and how they
 * failed is the design. The first laid pale type straight on the floor four
 * times over: a watermark, thin and repeated, cutting across the concentric
 * bands with nothing under it to sit on. The second gave the word a painted
 * banner to sit in, which read as a grey slab taped to the court -- a hard
 * rectangle in a venue whose entire graphic language is rings and radial marks,
 * with two arbitrary cut ends and nothing tying it to anything.
 *
 * So this one is made of what the court is already made of: a continuous ring,
 * struck through by radial ticks on the same twelve bearings the venue numbers
 * its own floor with, and lettered in chalk. The ring is a stain rather than
 * paint -- it darkens the floor instead of covering it, so the poured grain and
 * the sheen still travel across it -- and chalk on a dark stain is the strongest
 * contrast the venue's own palette can make. Nothing here is a sticker: it goes
 * all the way round, so it belongs to the court.
 *
 * The ring stops at 12.15 m because the venue's own floor wordmarks begin at
 * 12.25 m out on the gate axis.
 */
const STAIN_INNER = 9.9, STAIN_OUTER = 12.15, STAIN_TEXT = 11.02;
const PLAYOFF_MARKS = [Math.PI / 4, Math.PI * 5 / 4];
function paintPlayoffs(ctx: CanvasRenderingContext2D) {
	ctx.fillStyle = "rgba(9, 28, 38, 0.46)";
	annulus(ctx, STAIN_INNER, STAIN_OUTER);
	ctx.strokeStyle = "rgba(226, 236, 234, 0.5)";
	hairline(ctx, STAIN_INNER, 0.08);
	hairline(ctx, STAIN_OUTER, 0.08);
	// Twelve ticks on the venue's own bearings, minus any that would run through a
	// letter: a tick crossing a wordmark reads as a struck-out word.
	const clear = arcWidth(ctx, "PLAYOFFS", STAIN_TEXT, 1.4, 0.24) / 2 + 0.1;
	ctx.strokeStyle = "rgba(226, 236, 234, 0.34)";
	for (let i = 0; i < 12; i++) {
		const bearing = i * Math.PI / 6;
		const clash = PLAYOFF_MARKS.some(mark => Math.abs(Math.atan2(Math.sin(bearing - mark), Math.cos(bearing - mark))) < clear);
		if (!clash) tick(ctx, bearing, STAIN_INNER, STAIN_OUTER, 0.1);
	}
	ctx.fillStyle = "rgba(233, 241, 238, 0.92)";
	for (const bearing of PLAYOFF_MARKS) arcText(ctx, "PLAYOFFS", bearing, STAIN_TEXT, 1.4, 0.24);
}
/**
 * The championship court, and deliberately not the playoff court in another
 * colour. The whole apron between the Ring and the Cinder is washed in gold and
 * edged, so the Keep stands in a lit disc; a crown of chevrons points in at it
 * from just inside the bearing numerals; and the wordmark is one large mark,
 * twice, laid on the two diagonals the main and reverse cameras sit on.
 */
function paintFinal(ctx: CanvasRenderingContext2D) {
	ctx.fillStyle = "rgba(233, 200, 132, 0.13)";
	annulus(ctx, RING_RADIUS_M + 0.1, CINDER_RADIUS_M - 0.1);
	ctx.fillStyle = "rgba(240, 210, 146, 0.55)";
	annulus(ctx, RING_RADIUS_M + 0.16, RING_RADIUS_M + 0.25);
	annulus(ctx, CINDER_RADIUS_M - 0.25, CINDER_RADIUS_M - 0.16);
	// The crown. Each chevron is drawn upright at the top of the canvas and turned
	// into place, which keeps its two arms the same length however far round it sits.
	ctx.strokeStyle = "rgba(238, 206, 140, 0.5)";
	ctx.lineWidth = px(0.13); ctx.lineCap = "round"; ctx.lineJoin = "round";
	for (let i = 0; i < 60; i++) {
		const bearing = i * TAU / 60;
		ctx.save();
		ctx.translate(DECAL_MID + Math.sin(bearing) * px(16.4), DECAL_MID + Math.cos(bearing) * px(16.4));
		ctx.rotate(-bearing);
		ctx.beginPath();
		ctx.moveTo(-px(0.34), px(0.3)); ctx.lineTo(0, -px(0.3)); ctx.lineTo(px(0.34), px(0.3));
		ctx.stroke();
		ctx.restore();
	}
	ctx.fillStyle = "rgba(244, 216, 152, 0.74)";
	for (const bearing of [Math.PI / 4, Math.PI * 5 / 4]) arcText(ctx, "THE GYRE FINAL", bearing, 11.4, 1.5, 0.2);
}
/** The painted floor for an occasion. Cached and shared, like every other baked map. */
export function courtDecal(occasion: "playoffs" | "finals") {
	return baked(`decal:${occasion}`, DECAL_SIZE, ctx => (occasion === "finals" ? paintFinal : paintPlayoffs)(ctx), texture => {
		// A decal is one disc, not a tile: repeating it would smear its edge pixels
		// around the court, and it is colour, so it is authored in sRGB.
		texture.wrapS = texture.wrapT = T.ClampToEdgeWrapping;
		texture.colorSpace = T.SRGBColorSpace;
	});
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
