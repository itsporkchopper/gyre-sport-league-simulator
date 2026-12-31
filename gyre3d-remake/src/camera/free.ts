/**
 * The free camera: anywhere in the hall, pointed at anything.
 *
 * Every other camera is somebody else's opinion of where to stand (lenses.ts), and none could be asked to stand anywhere
 * else. This one is flown, by hand (../ui/fly.ts) or by a program calling the same few verbs, so all of it that is not a
 * key or a button is here and knows nothing of the page. Angles are degrees and bearings run clockwise from twelve, as
 * they do everywhere in this sport; y is up, and twelve is towards -z.
 */
import type { Film } from "../film/film";
import { clamp, mix, smooth } from "../film/film";
import { G } from "../film/record";
import type { Tracks } from "../film/tracks";
import type { Lens, V3 } from "./lenses";

export interface View { pos: V3; /** Which way it faces. */ yaw: number; /** Up is positive. */ pitch: number; /** Clockwise is positive. */ roll: number; fov: number; /** Metres, or null to hold whatever is in the middle. */ focus: number | null; /** 0 is sharp throughout. */ aperture: number }
/** A place by name ("ball", "keep", "window", "spout", "crown", "home 7", part of a player's name), or a point. */
export type Target = string | V3;
/** Each of these is -1 to 1 but `yaw` and `pitch`, which are degrees to turn by now. */
export interface Stick { forward: number; right: number; up: number; roll: number; zoom: number; yaw: number; pitch: number; pace: number }
export const IDLE: Stick = { forward: 0, right: 0, up: 0, roll: 0, zoom: 0, yaw: 0, pitch: 0, pace: 1 };
export const APERTURES = [0, 0.006, 0.012, 0.025], FOV: [number, number] = [4, 100], SPEED: [number, number] = [0.5, 60];
const D = Math.PI / 180, EDGE = 40.6;
const turn = (a: number): number => ((((a + 180) % 360) + 360) % 360) - 180;

/** The lowest and highest a camera goes this far from the Keep: over the floor, then over the heads in the seats, and under the timbers. */
export const ground = (r: number): number => { const k = clamp((r - 22.2) / 0.86 + 0.5, 0, 19), seats = 1.15 + k * 0.4 + k * k * 0.0125 + 0.95; return mix(0.12, seats, smooth(20.9, 21.7, r)); };
export const ceiling = (r: number): number => { const P = [[5, 24.0], [10, 23.6], [20, 22.4], [30, 20.4], [EDGE, 17.2]]; if (r <= P[0][0]) return P[0][1]; for (let i = 1; i < P.length; i++) if (r <= P[i][0]) return mix(P[i - 1][1], P[i][1], (r - P[i - 1][0]) / (P[i][0] - P[i - 1][0])); return P[P.length - 1][1]; };
/** Nearest place to this inside the building. */
export const indoors = (p: V3): V3 => { let [x, y, z] = p.map((v) => (Number.isFinite(v) ? v : 0)) as V3; const r = Math.hypot(x, z); if (r > EDGE) { x *= EDGE / r; z *= EDGE / r; } const q = Math.min(r, EDGE); return [x, clamp(y, ground(q), ceiling(q)), z]; };
/** Forward, right and up for a view. */
export const axes = (v: Pick<View, "yaw" | "pitch" | "roll">): { f: V3; r: V3; u: V3 } => {
	const y = v.yaw * D, p = v.pitch * D, k = v.roll * D, f: V3 = [Math.sin(y) * Math.cos(p), Math.sin(p), -Math.cos(y) * Math.cos(p)], r0: V3 = [Math.cos(y), 0, Math.sin(y)], u0: V3 = [-Math.sin(y) * Math.sin(p), Math.cos(p), Math.cos(y) * Math.sin(p)], c = Math.cos(k), s = Math.sin(k);
	return { f, r: r0.map((a, i) => a * c - u0[i] * s) as V3, u: u0.map((a, i) => a * c + r0[i] * s) as V3 };
};
/** The angles that look from one point to another. */
export const towards = (from: V3, to: V3): { yaw: number; pitch: number } => { const x = to[0] - from[0], y = to[1] - from[1], z = to[2] - from[2], h = Math.hypot(x, z); return { yaw: h < 1e-6 ? 0 : (Math.atan2(x, -z) / D + 360) % 360, pitch: clamp(Math.atan2(y, h) / D, -89, 89) }; };
/** Standing off a point: `bearing` is where the camera is from it, `height` metres above it. */
export const around = (at: V3, bearing: number, r: number, height: number): V3 => [at[0] + Math.sin(bearing * D) * r, at[1] + height, at[2] - Math.cos(bearing * D) * r];
/** A view as seven or more numbers, for a link or a note, and back. */
export const write = (v: View): string => [...v.pos.map((x) => x.toFixed(2)), v.yaw.toFixed(1), v.pitch.toFixed(1), v.roll.toFixed(1), v.fov.toFixed(1), v.aperture, v.focus === null ? "auto" : v.focus.toFixed(2)].join(",");
export const read = (s: string): View | null => { const p = s.split(","), n = p.slice(0, 8).map(Number); if (n.length < 7 || p.slice(0, 7).some((x) => !x.trim()) || n.some((x) => !Number.isFinite(x))) return null; const f = p[8] === undefined || p[8] === "auto" ? null : Number(p[8]); return tidy({ pos: [n[0], n[1], n[2]], yaw: n[3], pitch: n[4], roll: n[5], fov: n[6], aperture: n[7] ?? 0, focus: f !== null && Number.isFinite(f) ? f : null }); };
export const tidy = (v: View): View => ({ pos: indoors(v.pos), yaw: ((v.yaw % 360) + 360) % 360, pitch: clamp(v.pitch, -89, 89), roll: turn(v.roll), fov: clamp(v.fov, FOV[0], FOV[1]), focus: v.focus === null ? null : clamp(v.focus, 0.2, 80), aperture: clamp(v.aperture, 0, 0.05) });

/** Where things are at one film second. */
export class Places {
	constructor(readonly film: Film, readonly tracks: Tracks) {}
	ball(t: number): V3 | null { const b = this.film.ball(t); return b.visible ? [b.x, b.h, -b.y] : null; }
	player(row: number, t: number): V3 { const k = this.tracks.all[row]; return [k.px(t), 1.2 + k.height(t), k.pz(t)]; }
	/** Which player a name means: "home 7", "away 12", or any part of a name. -1 for nobody. */
	who(name: string): number { const s = name.trim().toLowerCase(), m = /^(home|away)\s*#?(\d+)$/.exec(s), P = this.film.players; return m ? P.findIndex((p) => p.side === (m[1] === "home" ? 0 : 1) && p.number === +m[2]) : s ? P.findIndex((p) => p.name.toLowerCase().includes(s)) : -1; }
	find(what: Target, t: number): V3 | null {
		if (typeof what !== "string") return what.length === 3 && what.every(Number.isFinite) ? what : null; const s = what.trim().toLowerCase(), h = this.film.num(t, G.heading);
		if (s === "ball") { for (let u = t; u > Math.max(0, t - 6); u -= 0.2) { const b = this.ball(u); if (b) return b; } return [0, 1.2, 0]; } if (s === "keep") return [0, 1.1, 0]; if (s === "window") return around([0, 1.5, 0], h, 0.8, 0); if (s === "spout") return around([0, 0.15, 0], h + 180, 1, 0); if (s === "crown") return [0, 13.8, 0];
		const r = this.who(s); return r < 0 ? null : this.player(r, t);
	}
	/** How far off whatever is in the middle of the picture is: a person if there is one, or else the floor. */
	depth(v: View, t: number): number {
		const { f } = axes(v); let best = f[1] < -0.01 ? Math.min(60, v.pos[1] / -f[1]) : 30; const see = (q: V3, r: number): void => { const d = q.map((x, i) => x - v.pos[i]), k = d[0] * f[0] + d[1] * f[1] + d[2] * f[2]; if (k > 0.3 && k < best && Math.hypot(d[0] - f[0] * k, (d[1] - f[1] * k) * 0.45, d[2] - f[2] * k) < r) best = k; };
		this.film.players.forEach((_, i) => { if (this.film.visible(i, t)) see(this.player(i, t), 0.55); }); see([0, 1.1, 0], 0.9); return clamp(best, 0.3, 60);
	}
	/** Everything in shot, nearest first: x and y are fractions of the picture from its top left. Nothing is said of what stands behind what. */
	seen(v: View, t: number, aspect: number): { what: string; name?: string; side?: "home" | "away"; warden?: boolean; m: number; x: number; y: number }[] {
		const { f, r, u } = axes(v), k = Math.tan((v.fov * D) / 2), out: ReturnType<Places["seen"]> = [], put = (q: V3 | null, o: { what: string; name?: string; side?: "home" | "away"; warden?: boolean }): void => { if (!q) return; const d = q.map((x, i) => x - v.pos[i]), z = d[0] * f[0] + d[1] * f[1] + d[2] * f[2]; if (z < 0.1) return; const x = 0.5 + (d[0] * r[0] + d[1] * r[1] + d[2] * r[2]) / (2 * z * k * aspect), y = 0.5 - (d[0] * u[0] + d[1] * u[1] + d[2] * u[2]) / (2 * z * k); if (x < 0 || x > 1 || y < 0 || y > 1) return; const n = (a: number, q: number): number => Math.round(a * q) / q; out.push({ ...o, m: n(Math.hypot(d[0], d[1], d[2]), 10), x: n(x, 1000), y: n(y, 1000) }); };
		put(this.ball(t), { what: "ball" }); for (const w of ["keep", "window", "crown"]) put(this.find(w, t), { what: w }); this.film.players.forEach((p, i) => { if (this.film.visible(i, t)) put(this.player(i, t), { what: `${p.side ? "away" : "home"} ${p.number}`, name: p.name, side: p.side ? "away" : "home", ...(this.film.flag(i, t, 4) ? { warden: true } : {}) }); });
		return out.sort((a, b) => a.m - b.m);
	}
}

/** The camera in flight. It has momentum by hand and none at all when it is told where to be. */
export class Free {
	view: View; speed = 7; /** What it is holding in the middle of the picture, and whether it travels with it. */ track: Target | null = null; ride = false;
	private v: V3 = [0, 0, 0]; private was: V3 | null = null; private far = 20; private way: { from: View; to: View; u: number; dur: number } | null = null;
	constructor(from: Lens) { const { yaw, pitch } = towards(from.pos, from.at); this.view = tidy({ pos: from.pos, yaw, pitch, roll: 0, fov: from.fov, focus: null, aperture: 0 }); }
	get moving(): boolean { return !!this.way; }
	hold(what: Target | null, ride = this.ride): void { this.track = what; this.ride = !!what && ride; this.was = null; this.way = null; }
	set(v: Partial<View>): void { this.way = null; this.v = [0, 0, 0]; this.view = tidy({ ...this.view, ...v }); this.was = null; }
	/** Travel there, easing off and in. */
	to(v: Partial<View>, seconds: number): void { const to = tidy({ ...this.view, ...v }); if (!(seconds > 0)) { this.set(to); return; } this.track = null; this.ride = false; this.v = [0, 0, 0]; this.way = { from: this.view, to, u: 0, dur: seconds }; }
	/** `dt` real seconds on. With none, it is put exactly where it is meant to be. */
	step(dt: number, k: Stick, P: Places, t: number): void {
		const V = this.view, busy = !!(k.forward || k.right || k.up || k.roll || k.zoom || k.yaw || k.pitch); if (busy) this.way = null;
		if (this.way) { const w = this.way; w.u = Math.min(1, w.u + dt / w.dur); const e = smooth(0, 1, w.u), a = w.from, b = w.to; this.view = tidy({ pos: a.pos.map((x, i) => mix(x, b.pos[i], e)) as V3, yaw: a.yaw + turn(b.yaw - a.yaw) * e, pitch: mix(a.pitch, b.pitch, e), roll: a.roll + turn(b.roll - a.roll) * e, fov: mix(a.fov, b.fov, e), aperture: mix(a.aperture, b.aperture, e), focus: b.focus }); if (w.u >= 1) this.way = null; this.far = P.depth(this.view, t); return; }
		const ease = dt > 0 ? 1 - Math.exp(-dt * 9) : 0, want = [k.forward, k.right, k.up].map((x) => clamp(x, -1, 1) * this.speed * k.pace); this.v = this.v.map((x, i) => { const n = x + (want[i] - x) * ease; return Math.abs(n) < 1e-3 && !want[i] ? 0 : n; }) as V3;
		let pos: V3 = [...V.pos], { yaw, pitch } = V; const roll = V.roll + k.roll * 45 * dt, fov = V.fov * Math.exp(-k.zoom * 1.1 * dt), go = this.v.map((x) => x * dt), q = this.track ? P.find(this.track, t) : null;
		if (q) {
			if (this.ride && this.was) pos = pos.map((x, i) => x + q[i] - this.was![i]) as V3; this.was = q;
			// Holding something, the same controls go round it: across is about it, forward is nearer.
			const o = pos.map((x, i) => x - q[i]) as V3, h = Math.hypot(o[0], o[2]); let far = Math.max(0.05, Math.hypot(h, o[1])), az = Math.atan2(o[0], -o[2]) / D, el = Math.atan2(o[1], h) / D;
			if (busy || go.some(Boolean)) { az += k.yaw - (go[1] / Math.max(0.6, h)) / D; el = clamp(el - k.pitch + (go[2] / far) / D, -80, 88); far = Math.max(0.7, far - go[0]); pos = around(q, az, far * Math.cos(el * D), far * Math.sin(el * D)); }
			pos = indoors(pos); const a = towards(pos, q), s = dt > 0 && !k.yaw && !k.pitch ? 1 - Math.exp(-dt * 11) : 1; yaw += turn(a.yaw - yaw) * s; pitch += (a.pitch - pitch) * s; this.far = Math.hypot(pos[0] - q[0], pos[1] - q[1], pos[2] - q[2]);
		} else { yaw += k.yaw; pitch += k.pitch; const { f } = axes({ yaw, pitch, roll: 0 }), y = yaw * D; pos = [pos[0] + f[0] * go[0] + Math.cos(y) * go[1], pos[1] + f[1] * go[0] + go[2], pos[2] + f[2] * go[0] + Math.sin(y) * go[1]]; }
		this.view = tidy({ ...V, pos, yaw, pitch, roll, fov }); if (!q) { const d = P.depth(this.view, t); this.far = dt > 0 ? this.far + (d - this.far) * (1 - Math.exp(-dt * 6)) : d; }
	}
	lens(): Lens { const v = this.view, { f, u } = axes(v); return { pos: v.pos, at: v.pos.map((x, i) => x + f[i] * 10) as V3, up: u, fov: v.fov, focus: v.focus ?? this.far, aperture: v.aperture, near: 0.08 }; }
	/** Inside the Keep, where the light it throws would be drawn through the lens. */
	get within(): boolean { const [x, y, z] = this.view.pos; return Math.hypot(x, z) < 1.05 && y < 2.4; }
}
