/**
 * Flying the free camera (../camera/free.ts): the keys, the mouse, a finger or a gamepad, the panel that says which is
 * which, and the same thing again as plain functions for a program to call. There was no way to look at this hall from
 * anywhere the crew had not thought to put a camera, and no way for anything but a person to ask.
 */
import { APERTURES, around, axes, FOV, Free, IDLE, Places, read, SPEED, tidy, towards, write, type Stick, type Target, type View } from "../camera/free";
import type { Lens, V3 } from "../camera/lenses";
import { clamp } from "../film/film";
import { G } from "../film/record";
import type { Broadcast } from "../play";
import { clockText, turnText } from "../world";
import { flag, h, put } from "./dom";

export interface FlyHooks { B(): Broadcast | null; /** What is on screen now. */ lens(): Lens; aspect(): number; /** Draw it again, if nothing else is going to. */ draw(): void; room(on?: boolean): boolean; selected(): number; link(view: string): string; say(m: string): void; left(): void }
const HELP: [string, string][] = [["W A S D", "Fly"], ["E  Q", "Up, down"], ["Shift  Option", "Fast, slow"], ["-  =", "Set the speed"], ["Drag", "Look"], ["Right drag", "Slide"], ["Enter", "Look without holding (Esc frees the mouse)"], ["Wheel", "Zoom"], ["Z  X", "Roll"], ["0", "Level, and a normal lens"], ["T", "Hold on the ball, or the player you clicked"], ["Y", "Travel with them"], ["O", "Depth of field"], ["Space", "Pause: you can still fly"], [",  .", "One frame back, on"], ["P", "Copy a link to this view"], ["H", "Hide this"], ["9  Esc", "Back to the director"]];
const HELD = new Set(["KeyW", "KeyA", "KeyS", "KeyD", "KeyQ", "KeyE", "KeyZ", "KeyX", "ShiftLeft", "ShiftRight", "AltLeft", "AltRight"]), dead = (x: number): number => (Math.abs(x) < 0.15 ? 0 : (x - Math.sign(x) * 0.15) / 0.85);

export class Fly {
	readonly el: HTMLElement; private cam: Free | null = null; private places: Places | null = null; private last: View | null = null; private readonly down = new Set<string>(); private readonly touch = new Map<number, [number, number]>(); private look: [number, number] = [0, 0]; private slide: [number, number, number] = [0, 0, 0]; private moved = 0; private button = 0;
	private readonly where = h("div.where"); private readonly lock = h("div.lock"); private readonly list = h("dl", null, ...HELP.flatMap(([k, v]) => [h("dt", null, k), h("dd", null, v)]));
	constructor(private readonly pic: HTMLCanvasElement, private readonly hooks: FlyHooks) {
		this.el = h("div.fly", { role: "region", ariaLabel: "Free camera" }, h("header", null, h("b", null, "Free camera"), h("button", { type: "button", onclick: (e: Event) => { this.help(); (e.currentTarget as HTMLElement).blur(); } }, "Keys"), h("button", { type: "button", onclick: () => this.off() }, "Leave")), this.where, this.lock, this.list);
		pic.addEventListener("pointerdown", (e) => { if (!this.cam) return; this.moved = 0; this.button = e.button; this.touch.set(e.pointerId, [e.clientX, e.clientY]); try { pic.setPointerCapture(e.pointerId); } catch { /* A pointer a script made up cannot be captured, and need not be. */ } });
		pic.addEventListener("pointermove", (e) => { if (!this.cam) return; if (document.pointerLockElement === pic) { this.look[0] += e.movementX; this.look[1] += e.movementY; return; } const a = this.touch.get(e.pointerId); if (!a) return; const dx = e.clientX - a[0], dy = e.clientY - a[1]; this.moved += Math.abs(dx) + Math.abs(dy);
			if (this.touch.size > 1) { const b = [...this.touch].find(([id]) => id !== e.pointerId)![1], was = Math.hypot(a[0] - b[0], a[1] - b[1]), now = Math.hypot(e.clientX - b[0], e.clientY - b[1]); this.slide[0] -= dx / 2; this.slide[1] += dy / 2; this.slide[2] += now - was; } else if (this.button) { this.slide[0] -= dx; this.slide[1] += dy; } else { this.look[0] -= dx; this.look[1] -= dy; } a[0] = e.clientX; a[1] = e.clientY; });
		for (const n of ["pointerup", "pointercancel"] as const) pic.addEventListener(n, (e) => { this.touch.delete(e.pointerId); }); pic.addEventListener("contextmenu", (e) => { if (this.cam) e.preventDefault(); });
		pic.addEventListener("wheel", (e) => { if (!this.cam) return; e.preventDefault(); const d = e.deltaY || e.deltaX; if (e.shiftKey) this.pace(Math.exp(-d * 0.002)); else this.cam.view = tidy({ ...this.cam.view, fov: this.cam.view.fov * Math.exp(clamp(d, -120, 120) * 0.0016) }); }, { passive: false });
		window.addEventListener("keyup", (e) => { this.down.delete(e.code); }); window.addEventListener("blur", () => { this.down.clear(); this.touch.clear(); });
	}
	get on(): boolean { return !!this.cam; }
	/** Being flown just now, so the controls along the bottom should keep out of the way. */
	get busy(): boolean { return this.on && (this.touch.size > 0 || this.down.size > 0 || document.pointerLockElement === this.pic); }
	/** The last press on the picture was a drag, not a click. */
	get dragged(): boolean { return this.on && (this.moved > 6 || document.pointerLockElement === this.pic); }
	/** Take off from wherever the picture is now, or from where it was left if that is asked for. */
	start(view?: Partial<View> | null): boolean { const B = this.hooks.B(); if (!B) return false; if (!this.cam) { this.cam = new Free(this.hooks.lens()); this.places = new Places(B.night.film, B.night.tracks); if (B.phase === "intro" || B.phase === "break") B.skip(); document.getElementById("app")!.append(this.el); } if (view) this.cam.set(view); return true; }
	off(): void { if (!this.cam) return; this.last = this.cam.view; this.cam = null; this.places = null; this.down.clear(); this.touch.clear(); this.el.remove(); if (document.pointerLockElement === this.pic) document.exitPointerLock(); this.hooks.left(); }
	private help(): void { flag(this.el, "shut", !this.el.classList.contains("shut")); }
	private pace(k: number): void { this.cam!.speed = clamp(this.cam!.speed * k, SPEED[0], SPEED[1]); }
	hold(what: Target | null, ride?: boolean): void { this.cam?.hold(what, ride); }
	/** A key, if it means anything up here. */
	key(e: KeyboardEvent): boolean {
		const C = this.cam, B = this.hooks.B(); if (!C || !B || e.metaKey || e.ctrlKey) return false; const c = e.code; if (HELD.has(c)) { this.down.add(c); return true; } if (e.altKey) return false;
		if (c === "Escape" || c === "Digit9") this.off(); else if (c === "KeyH") this.help(); else if (c === "Minus" || c === "Equal") this.pace(c === "Equal" ? 1.35 : 1 / 1.35); else if (c === "Digit0") C.view = tidy({ ...C.view, roll: 0, fov: 45 }); else if (c === "KeyT") { const s = this.hooks.selected(), p = B.night.players[s]; C.hold(C.track ? null : p ? `${p.side ? "away" : "home"} ${p.number}` : "ball", false); } else if (c === "KeyY") { if (!C.track) this.key(new KeyboardEvent("keydown", { code: "KeyT" })); C.ride = !C.ride; }
		else if (c === "KeyO") C.view = { ...C.view, aperture: APERTURES[(APERTURES.findIndex((a) => a >= C.view.aperture - 1e-6) + 1) % APERTURES.length] }; else if (c === "Comma" || c === "Period") { B.paused = true; B.seek(B.t + (c === "Period" ? 0.04 : -0.04)); } else if (c === "Enter") { if ((e.target as HTMLElement | null)?.tagName === "BUTTON") return false; void Promise.resolve(this.pic.requestPointerLock()).catch(() => { /* Refused straight after Esc. Dragging still works. */ }); } else if (c === "KeyP") { const s = this.hooks.link(write(C.view)); void navigator.clipboard?.writeText(s).then(() => this.hooks.say("Copied"), () => this.hooks.say(s)); } else return false; return true;
	}
	private stick(dt: number): Stick {
		const d = this.down, k = (a: string, b: string): number => (d.has(a) ? 1 : 0) - (d.has(b) ? 1 : 0), fast = d.has("ShiftLeft") || d.has("ShiftRight"), slow = d.has("AltLeft") || d.has("AltRight"), v = this.cam!.view, per = (v.fov / 50) * 0.13, s: Stick = { forward: k("KeyW", "KeyS"), right: k("KeyD", "KeyA"), up: k("KeyE", "KeyQ"), roll: k("KeyX", "KeyZ"), zoom: 0, yaw: this.look[0] * per, pitch: -this.look[1] * per, pace: fast ? 4 : slow ? 0.2 : 1 };
		// A drag takes hold of the picture. Round something held, that is the other way about.
		if (this.cam!.track && document.pointerLockElement !== this.pic) { s.yaw = -s.yaw; s.pitch = -s.pitch; } this.look = [0, 0];
		for (const g of navigator.getGamepads?.() ?? []) { if (!g?.connected || g.mapping !== "standard") continue; const [lx, ly, rx, ry] = g.axes.map(dead), b = (i: number): number => g.buttons[i]?.value ?? 0, w = (v.fov / 50) * 110 * dt; s.right += lx; s.forward -= ly; s.yaw += rx * Math.abs(rx) * w; s.pitch -= ry * Math.abs(ry) * w; s.up += b(7) - b(6); s.zoom += b(5) - b(4); if (b(10)) s.pace *= 4; }
		return s;
	}
	step(dt: number): void {
		const C = this.cam, P = this.places, B = this.hooks.B(); if (!C || !P || !B) return; const s = this.stick(dt), [x, y, z] = this.slide; this.slide = [0, 0, 0];
		// Sliding moves with the hand: a finger's width at the distance of what is in the middle.
		if (x || y || z) { const m = (2 * Math.tan((C.view.fov * Math.PI) / 360) * C.lens().focus) / innerHeight; if (C.track) { s.yaw -= x * 0.13; s.pitch -= y * 0.13; s.forward += clamp(z / 12, -1, 1); } else { const { f, r, u } = axes(C.view); C.view = tidy({ ...C.view, pos: C.view.pos.map((v, i) => v + (r[i] * x + u[i] * y + f[i] * z * 2) * m) as V3 }); } }
		C.step(Math.min(dt, 0.1), s, P, B.air);
		const v = C.view, r = Math.hypot(v.pos[0], v.pos[2]); put(this.where, `${r.toFixed(1)} m out at ${((Math.atan2(v.pos[0], -v.pos[2]) * 180) / Math.PI + 360).toFixed(0).replace(/^\d+$/, (q) => String(+q % 360))}°, ${v.pos[1].toFixed(1)} m up. ${v.fov.toFixed(0)}° lens, ${C.speed.toFixed(C.speed < 3 ? 1 : 0)} m/s${v.aperture ? ", shallow focus" : ""}`); put(this.lock, C.track ? `${C.ride ? "Travelling with" : "Holding"} ${typeof C.track === "string" ? this.name(C.track) : "a point"}` : ""); flag(this.lock, "on", !!C.track);
	}
	private name(s: string): string { const i = this.places!.who(s), p = i < 0 || ["ball", "keep", "window", "spout", "crown"].includes(s) ? null : this.places!.film.players[i]; return p ? p.name : `the ${s}`; }
	lens(): Lens { return this.cam!.lens(); }
	get within(): boolean { return !!this.cam?.within; }

	/** The same camera for a program: `G.free` in the console, or tools/fly.mjs. Every verb answers with `state()`. */
	readonly api = (() => {
		const need = (): Free => { if (!this.cam && !this.start()) throw new Error("No match is on. Open one first: ?seed=gyre&home=0&away=1"); return this.cam!; }, B = (): Broadcast => { const b = this.hooks.B(); if (!b) throw new Error("No match is on. Open one first: ?seed=gyre&home=0&away=1"); return b; };
		const find = (w: Target): V3 => { need(); const p = this.places!.find(w, B().air); if (!p) throw new Error(`Nothing here is called ${JSON.stringify(w)}. Try "ball", "keep", "window", "spout", "crown", "home 7", a player's name, or [x, y, z].`); return p; };
		const num = (o: object): void => { for (const [k, v] of Object.entries(o)) if (v !== null && v !== undefined && typeof v !== "boolean" && ![v].flat().every((x) => Number.isFinite(x))) throw new Error(`${k} has to be a number, not ${JSON.stringify(v)}`); };
		const state = () => { const b = B(), F = b.night.film, t = b.air, C = this.cam; return { on: !!C, t: +t.toFixed(2), filmed: +b.limit.toFixed(2), complete: F.done, paused: b.paused, speed: b.speed, turn: turnText(F.step(t, G.turn)), clock: clockText(F.num(t, G.clock)), score: { [b.night.home.abbrev]: F.step(t, G.home), [b.night.away.abbrev]: F.step(t, G.away) }, window: +((((F.num(t, G.heading) % 360) + 360) % 360).toFixed(1)), cosmic: this.hooks.room(), view: C ? { ...C.view, pos: C.view.pos.map((x) => +x.toFixed(3)), yaw: +C.view.yaw.toFixed(2), pitch: +C.view.pitch.toFixed(2), fov: +C.view.fov.toFixed(2) } : null, track: C?.track ?? null, ride: C?.ride ?? false, gliding: C?.moving ?? false, sees: C && this.places ? this.places.seen(C.view, t, this.hooks.aspect()) : [] }; };
		const done = (): ReturnType<typeof state> => { this.hooks.draw(); return state(); };
		return {
			/** Take the camera, where it is or at a view: an object, or the string `text()` gives. */
			on: (v?: Partial<View> | string) => { const w = typeof v === "string" ? read(v) : v; if (v && !w) throw new Error("That is not a view. It is x,y,z,yaw,pitch,roll,fov."); need(); if (w) { num(w); this.cam!.set(w); } return done(); },
			off: () => { this.off(); this.hooks.draw(); return state(); }, back: () => { need(); if (this.last) this.cam!.set(this.last); return done(); }, state, text: () => write(need().view),
			/** Any of pos [x, y, z], yaw, pitch, roll, fov, focus (metres, or null for automatic) and aperture (0 to .05). */
			set: (v: Partial<View>) => { num(v); const C = need(); C.hold(null); C.set(v); return done(); },
			/** Metres along the way it faces, to its right, and straight up. */
			move: (forward = 0, right = 0, up = 0) => { num({ forward, right, up }); const C = need(), { f } = axes(C.view), y = (C.view.yaw * Math.PI) / 180, p = C.view.pos; C.set({ pos: [p[0] + f[0] * forward + Math.cos(y) * right, p[1] + f[1] * forward + up, p[2] + f[2] * forward + Math.sin(y) * right] }); return done(); },
			/** Degrees to the right, up, and clockwise. */
			turn: (right = 0, up = 0, roll = 0) => { num({ right, up, roll }); const C = need(); C.hold(null); C.set({ yaw: C.view.yaw + right, pitch: C.view.pitch + up, roll: C.view.roll + roll }); return done(); },
			zoom: (fov: number) => { num({ fov }); need().set({ fov: clamp(fov, FOV[0], FOV[1]) }); return done(); },
			/** Point at something, once. */
			look: (at: Target) => { const p = find(at), C = need(); C.hold(null); C.set(towards(C.view.pos, p)); return done(); },
			/** Stand off something and point at it. `bearing` is where to stand, clockwise from twelve; `height` is above it. */
			orbit: (at: Target, o: { bearing?: number; r?: number; height?: number; fov?: number } = {}) => { num(o); const p = find(at), C = need(), v = C.view, pos = around(p, o.bearing ?? towards(p, v.pos).yaw, o.r ?? 6, o.height ?? 1.5), q = tidy({ ...v, pos }).pos; C.hold(null); C.set({ pos: q, ...towards(q, p), roll: 0, fov: o.fov ?? v.fov }); return done(); },
			/** Keep pointing at something as it moves, and travel with it if `ride`. Null lets go. */
			hold: (what: Target | null, ride = false) => { if (what !== null) find(what); need().hold(what, ride); return done(); },
			/** Fly to a view over some seconds. Needs the picture running. */
			glide: (v: Partial<View> | string, seconds = 3) => { const w = typeof v === "string" ? read(v) : v; if (!w) throw new Error("That is not a view. It is x,y,z,yaw,pitch,roll,fov."); num({ ...w, seconds }); need().to(w, seconds); return done(); },
			/** Go to a film second and hold it there. Waits for the match to be played that far. */
			at: async (t: number) => { num({ t }); const b = B(); for (let i = 0; b.limit < t && !b.night.film.done && i < 1200; i++) await new Promise((r) => setTimeout(r, 100)); b.paused = true; b.seek(t); need(); return done(); },
			play: (speed = 1) => { num({ speed }); const b = B(); b.speed = clamp(speed, 0.1, 8); b.paused = false; return state(); }, pause: () => { B().paused = true; return done(); }, cosmic: (on: boolean) => { this.hooks.room(on); return done(); },
			/** The picture as a PNG data URL, without the graphics over it. */
			shot: () => { need(); this.hooks.draw(); return this.pic.toDataURL("image/png"); },
			/** What happened when, to find something worth looking at. */
			events: (kind?: string) => B().night.film.events.filter((e) => !kind || e.kind === kind).map((e) => ({ t: +e.film.toFixed(2), kind: e.kind, ...("player" in e && typeof e.player === "string" ? { player: B().night.players.find((p) => p.id === e.player)?.name } : {}), ...("points" in e ? { points: e.points } : {}) })),
			help: () => 'on(view?) off() back() state() text() set({pos,yaw,pitch,roll,fov,focus,aperture}) move(forward,right,up) turn(right,up,roll) zoom(fov) look(target) orbit(target,{bearing,r,height,fov}) hold(target|null,ride) glide(view,seconds) await at(filmSeconds) play(speed) pause() cosmic(on) shot() events(kind?). Targets: "ball" "keep" "window" "spout" "crown" "home 7" "away 12", part of a name, or [x,y,z]. Metres and degrees; y is up, bearings run clockwise from twelve, and twelve is -z.',
		};
	})();
}
