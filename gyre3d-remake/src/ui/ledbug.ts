/**
 * The score bug on a cosmic night: a panel of lamps like every other one in the building.
 *
 * It was the daylight bug with a glow round it, a paper card in a room full of light. This one is worked out a lamp at a
 * time, two hundred and eight by forty-eight, and is a pure function of film time like the boards it copies. Each club's
 * half carries the weather of whatever set the hall is in, and it blows towards the goal while that side has the ball. The
 * ring in the middle is the Keep from above, and its amber is where the Window is, which is all amber is allowed to mean.
 *
 * The words are still in the page underneath for anything that reads rather than looks (hud.ts).
 */
import { luma } from "../athlete/look";
import { clamp, smooth } from "../film/film";

export interface BugState {
	/** Film seconds, and which of the night's five sets the boards are in. */
	t: number; set: number; score: [number, number]; clock: string; /** Seconds left. */ left: number; turn: number; /** The Window, degrees clockwise from twelve. */ heading: number; live: boolean; owner: -1 | 0 | 1;
	/** The last score, if it is recent: whose, for how many, how long ago. */
	hit: { side: 0 | 1; points: number; age: number } | null; /** Hold the art still. */ quiet: boolean;
}
export interface BugClub { abbrev: string; a: string; b: string }
export const BUG_W = 208, BUG_H = 48;
const PITCH = 5, CX = BUG_W / 2, CY = BUG_H / 2, HUB = 22.6, TOP = 8, FOOT = 40, INNER = 15;
type RGB = [number, number, number];
const hex = (c: string): RGB => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16) / 255) as RGB, fract = (x: number): number => x - Math.floor(x), hash = (x: number, y: number): number => fract(Math.sin(x * 127.1 + y * 311.7) * 43758.5453);
/** A colour dark enough to vanish on a lamp is lifted until it does not. */
const lift = (c: string): RGB => { const k = hex(c), l = luma(c); return l > 0.12 ? k : (k.map((v) => v * 0.5 + 0.34) as RGB); };
/** The invader the boards march, by rows, half of each. */
const CREW = [4, 18, 31, 43, 63, 47, 40, 6];

/** One half's art at one lamp, 0 (dark) to about 1.4. x and y in lamps; `s` is which way the middle is. */
export const weather = (set: number, x: number, y: number, s: number, t: number, own: number): number => {
	const go = t * (5 + 22 * own) * s;
	if (set === 0) { const row = Math.floor(y / 2), v = (4 + 9 * hash(row, 3)) * (1 + 2.6 * own), p = x - t * v * s, c = Math.floor(p / 26), at = (c + 0.2 + 0.6 * hash(row, c)) * 26, d = (at - p) * s; return hash(c, row + 40) > 0.45 && d >= 0 && d < 3 + 12 * own ? 1.25 * (1 - d / (3 + 12 * own)) : 0.05; }
	if (set === 1) { const a = Math.sin(x * 0.13 - go * 0.11 + Math.sin(y * 0.24 + t * 0.9) * 1.5), b = Math.sin(x * 0.07 + y * 0.31 - t * 1.1 + a); return Math.pow(0.5 + 0.5 * a * b, 5) * 1.15 + 0.07; }
	if (set === 2) { const m = Math.floor(t * 2), p = x - m * 2 * s + 4000, row = (y - TOP - 5) / 12, q = Math.floor(p - Math.floor(p / 16) * 16) - 2, r = Math.floor((y - TOP - 5) - Math.floor(row) * 12); if (row < 0 || row >= 2 || q < 0 || q >= 12 || r >= 8) return 0.04; const h = q < 6 ? 5 - q : q - 6; return (CREW[r] >> h) & 1 ? 0.62 : 0.04; }
	if (set === 3) { const c = Math.floor(x / 4), k = Math.exp(-fract(t * 2) * 3.4), l = 0.12 + 0.88 * Math.pow(hash(c, Math.floor(t * 8)), 1.6) * (0.35 + 0.65 * k), h = (FOOT - y) / (FOOT - TOP); return ((x % 4) + 4) % 4 < 3 && Math.floor(y) % 3 < 2 ? (h < l ? 0.85 : 0.07) : 0; }
	const q = Math.sin(x * 0.11 - go * 0.07 + 2 * Math.sin(y * 0.13 + t * 0.6)) + Math.sin((x + y) * 0.09 + t * 0.8) + Math.sin(Math.hypot(x - 60, y - 20) * 0.16 - t * 1.4); return Math.pow(0.5 + q / 6, 2.4) * 1.5;
};

export class LedBug {
	readonly canvas = document.createElement("canvas"); private readonly low = document.createElement("canvas"); private readonly mask = document.createElement("canvas"); private readonly x: CanvasRenderingContext2D; private readonly l: CanvasRenderingContext2D; private readonly px: ImageData; private readonly ink: [RGB, RGB]; private readonly trim: [RGB, RGB];
	constructor(private readonly clubs: [BugClub, BugClub]) {
		this.canvas.className = "led"; this.canvas.width = BUG_W * PITCH; this.canvas.height = BUG_H * PITCH; this.canvas.setAttribute("aria-hidden", "true"); this.low.width = BUG_W; this.low.height = BUG_H; this.mask.width = this.canvas.width; this.mask.height = this.canvas.height;
		this.x = this.canvas.getContext("2d")!; this.l = this.low.getContext("2d", { willReadFrequently: true })!; this.px = this.l.createImageData(BUG_W, BUG_H); this.ink = [lift(clubs[0].a), lift(clubs[1].a)]; this.trim = [lift(clubs[0].b), lift(clubs[1].b)];
		const m = this.mask.getContext("2d")!, dot = document.createElement("canvas"); dot.width = dot.height = PITCH; const d = dot.getContext("2d")!; d.fillStyle = "rgba(255,255,255,.34)"; d.fillRect(0, 0, PITCH, PITCH); d.fillStyle = "#fff"; d.beginPath(); d.arc(PITCH / 2, PITCH / 2, PITCH * 0.47, 0, 7); d.fill(); m.fillStyle = m.createPattern(dot, "repeat")!; m.fillRect(0, 0, this.mask.width, this.mask.height);
	}
	draw(s: BugState): void {
		const D = this.px.data, t = s.quiet ? 0 : s.t % 3600, late = s.left <= 10 && s.live, hd = (s.heading * Math.PI) / 180;
		for (let y = 0, i = 0; y < BUG_H; y++) for (let x = 0; x < BUG_W; x++, i += 4) {
			const dx = x + 0.5 - CX, dy = y + 0.5 - CY, r = Math.hypot(dx, dy), side = dx < 0 ? 0 : 1; let R = 0, G = 0, B = 0, A = 0;
			if (r < HUB) { // the Keep, from above
				A = 1; R = 0.02; G = 0.012; B = 0.075; const b = Math.atan2(dx, -dy), off = Math.abs(fract((b - hd) / (2 * Math.PI) + 0.5) - 0.5) * 2 * Math.PI, seg = fract((b / (2 * Math.PI)) * 60 + 0.5), lit = off < Math.PI / 5;
				if (r > 18.6) { const hour = Math.abs(fract((b / (2 * Math.PI)) * 12 + 0.5) - 0.5) < 0.09, k = seg > 0.14 ? 1 : 0.35; if (lit && s.live) { const w = (0.75 + 0.5 * Math.cos(off * 2.5)) * k; R = 1.25 * w; G = 0.60 * w; B = 0.10 * w; } else if (lit) { R = G = 0.36 * k; B = 0.5 * k; } else { const v = hour ? 1 : 0.24; R = 0.32 * v * k; G = 0.80 * v * k; B = 1.2 * v * k; } }
				else if (r > 17.4) { R = 0; G = 0; B = 0.02; } else { const tail = lit && s.live ? Math.max(0, (r - 9) / 9) * 0.22 : 0; R += tail; G += tail * 0.45; if (hash(x, y) > 0.975) { const w = 0.35 + 0.35 * Math.sin(t * 2 + hash(y, x) * 20); R += w * 0.5; G += w * 0.6; B += w; } if (late) { const u = 1 - fract(s.left), k = Math.exp(-Math.abs(r - (1 - u) * 18) * 0.9) * 0.9; R += 1.2 * k; G += 0.05 * k; B += 0.5 * k; } }
			} else if (y >= TOP && y < FOOT) {
				const ax = Math.abs(dx), end = BUG_W / 2 - 3 - (y - TOP) * 0.28; if (ax > INNER && ax < end) {
					A = 1; const own = s.owner === side ? 1 : 0, C = this.ink[side], E = this.trim[side], dir = side ? -1 : 1, w = weather(s.set, x, y, dir, t, own), base = 0.13 + 0.10 * ((FOOT - y) / (FOOT - TOP)), k = base + 0.62 * w * (own ? 1 : 0.7), hot = Math.max(0, w - 0.75) * 0.5; R = C[0] * k + hot * E[0]; G = C[1] * k + hot * E[1]; B = C[2] * k + hot * E[2] + 0.03;
					const edge = y < TOP + 1 || y >= FOOT - 1 || ax > end - 1.4; if (edge) { const run = own ? 0.55 + 0.75 * Math.pow(0.5 + 0.5 * Math.cos((ax * 0.13 + t * 5) * 1.0), 6) : 0.5; R = C[0] * run + 0.12; G = C[1] * run + 0.12; B = C[2] * run + 0.18; }
					else if (own && fract((ax + Math.abs(dy) * 0.8) / 15 + t * 1.6) < 0.16) { R += E[0] * 0.20 + 0.05; G += E[1] * 0.20 + 0.05; B += E[2] * 0.20 + 0.07; }
					if (s.hit) { const a = s.hit.age; if (s.hit.side === side) { const at = Math.hypot(ax - 38, dy * 1.4); let f = Math.exp(-a * 2.6) * 0.9; for (let q = 0; q < s.hit.points; q++) { const u = a - q * 0.28; if (u > 0) f += Math.exp(-Math.pow((at - u * 62) / 4.5, 2)) * Math.exp(-u * 0.7) * 1.4; } if (hash(x + Math.floor(a * 14), y) > 0.93) f += Math.exp(-a * 1.1) * 0.9; R += (C[0] * 0.7 + 0.35) * f; G += (C[1] * 0.7 + 0.35) * f; B += (C[2] * 0.7 + 0.42) * f; } else { const q = 1 - 0.55 * (1 - smooth(1.6, 3, a)); R *= q; G *= q; B *= q; } }
				}
			}
			D[i] = clamp(R) * 255; D[i + 1] = clamp(G) * 255; D[i + 2] = clamp(B) * 255; D[i + 3] = A * 255;
		}
		const l = this.l; l.putImageData(this.px, 0, 0); l.textAlign = "center"; l.textBaseline = "alphabetic"; l.lineJoin = "round";
		const word = (text: string, x: number, y: number, font: string, fill: string, fit: number, out = 3): void => { l.font = font; const k = Math.min(1, fit / Math.max(1, l.measureText(text).width)); l.save(); l.translate(x, y); l.scale(k, 1); l.strokeStyle = "rgba(4,1,22,.86)"; l.lineWidth = out; l.strokeText(text, 0, 0); l.fillStyle = fill; l.fillText(text, 0, 0); l.restore(); };
		for (const side of [0, 1] as const) { const d = side ? 1 : -1, hit = s.hit?.side === side ? s.hit.age : 9, grow = 1 + 0.45 * Math.exp(-hit * 4.5) * Math.min(1, hit * 12), size = Math.round(24 * grow); word(this.clubs[side].abbrev, CX + d * 72, 31, "italic 800 19px 'LED kanit','Archivo Variable',sans-serif", "#ffffff", 40); word(String(s.score[side]), CX + d * 36.5, 24 + size * 0.36, `900 ${size}px 'LED orbitron','Archivo Variable',sans-serif`, hit < 2.4 && fract(hit * 2) < 0.5 ? "#fff6c9" : "#ffffff", 25); }
		word(s.clock, CX, 27, "900 12px 'LED orbitron','Archivo Variable',sans-serif", late ? "#ff4f9a" : "#aef3ff", 31, 2);
		// Which Turn: three lamps, and a pink one for whatever comes after the third.
		for (let k = 0; k < Math.max(3, Math.min(5, s.turn)); k++) { const n = Math.max(3, Math.min(5, s.turn)); l.fillStyle = k < s.turn ? (k > 2 ? "#ff4fb0" : "#6fe9ff") : "#2a2160"; l.fillRect(CX - (n * 5 - 2) / 2 + k * 5, 32, 3, 2); }
		const x = this.x, W = this.canvas.width, H = this.canvas.height; x.globalCompositeOperation = "source-over"; x.clearRect(0, 0, W, H); x.imageSmoothingEnabled = false; x.drawImage(this.low, 0, 0, W, H); x.globalCompositeOperation = "destination-in"; x.drawImage(this.mask, 0, 0); x.globalCompositeOperation = "destination-over"; x.imageSmoothingEnabled = false; x.globalAlpha = 0.55; x.drawImage(this.low, 0, 0, W, H); x.globalAlpha = 1;
		// What spills between the lamps: the same picture, out of focus.
		x.globalCompositeOperation = "lighter"; x.imageSmoothingEnabled = true; x.globalAlpha = 0.28; x.drawImage(this.low, -PITCH, -PITCH, W + 2 * PITCH, H + 2 * PITCH); x.globalAlpha = 1; x.globalCompositeOperation = "source-over";
	}
}
