/**
 * The free camera is flown by people and by programs. Both need it to go where it is told, stay in the building, and
 * keep hold of what it was given; a program also needs what it says is in shot to be in shot.
 */
import * as THREE from "three";
import { beforeAll, describe, expect, it } from "vitest";
import { around, axes, ceiling, Free, ground, IDLE, indoors, Places, read, tidy, towards, write, type View } from "../src/camera/free";
import type { V3 } from "../src/camera/lenses";
import { Film } from "../src/film/film";
import { G, record, rosterOf } from "../src/film/record";
import { exhibition } from "../src/film/setup";
import { Tracks } from "../src/film/tracks";

let F: Film, P: Places; const V = (v: Partial<View> = {}): View => tidy({ pos: [0, 2, 12], yaw: 0, pitch: 0, roll: 0, fov: 45, focus: null, aperture: 0, ...v }), up = (v: Partial<View> = {}): Free => { const c = new Free({ pos: [0, 2, 12], at: [0, 2, 0], fov: 45, focus: 12, aperture: 0 }); c.set(V(v)); return c; }, gap = (a: V3, b: V3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]), fly = (c: Free, k: Partial<typeof IDLE>, s = 1, t = 300): Free => { for (let i = 0; i < s * 60; i++) c.step(1 / 60, { ...IDLE, ...k }, P, t); return c; };
/** Where three.js itself would draw a point, as the page does it. */
const drawn = (c: Free, q: V3, aspect: number): [number, number] => { const l = c.lens(), m = new THREE.PerspectiveCamera(l.fov, aspect, l.near, 160); m.position.set(...l.pos); m.up.set(...l.up!); m.lookAt(...l.at); m.updateMatrixWorld(); const v = new THREE.Vector3(...q).project(m); return [(v.x + 1) / 2, (1 - v.y) / 2]; };
beforeAll(() => { const s = exhibition("boards29", 0, 1); F = new Film(rosterOf(s.request)); for (const c of record(s.request, s.rngState)) F.add(c); const T = new Tracks(F, F.players.map(() => 0.1)); T.extend(); P = new Places(F, T); });

describe("the angles", () => {
	it("are square to each other and look where they say", () => { for (const yaw of [0, 37, 200, 359]) for (const pitch of [-89, -30, 0, 60, 89]) for (const roll of [-90, 0, 25]) { const { f, r, u } = axes({ yaw, pitch, roll }), dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; for (const a of [f, r, u]) expect(Math.hypot(...a)).toBeCloseTo(1, 9); expect(Math.abs(dot(f, r)) + Math.abs(dot(f, u)) + Math.abs(dot(r, u))).toBeLessThan(1e-9); expect(new THREE.Vector3(...r).cross(new THREE.Vector3(...u)).dot(new THREE.Vector3(...f))).toBeCloseTo(-1, 9); } expect(axes({ yaw: 0, pitch: 0, roll: 0 }).f[2]).toBeCloseTo(-1); expect(axes({ yaw: 90, pitch: 0, roll: 0 }).f[0]).toBeCloseTo(1); });
	it("point from one place to another", () => { const a: V3 = [3, 1, 9], b: V3 = [-4, 6, -2], { f } = axes({ ...towards(a, b), roll: 0 }), d = gap(a, b); for (let i = 0; i < 3; i++) expect(a[i] + f[i] * d).toBeCloseTo(b[i], 6); });
	it("survive being written down", () => { const v = V({ pos: [-7.25, 3.5, 11], yaw: 301.5, pitch: -12.5, roll: 8, fov: 28, aperture: 0.012, focus: 6.5 }); expect(read(write(v))).toEqual(v); expect(read(write(V()))).toEqual(V()); for (const s of ["", "1,2,3", "a,b,c,d,e,f,g", "1,,3,4,5,6,7", "1,2,3,4,5,6,NaN"]) expect(read(s), s).toBeNull(); });
});
describe("flying", () => {
	it("goes the way the stick says", () => { const at = (k: Partial<typeof IDLE>, v: Partial<View> = {}): V3 => fly(up(v), k).view.pos.map((x, i) => x - [0, 2, 12][i]) as V3; expect(at({ forward: 1 })[2]).toBeLessThan(-3); expect(at({ right: 1 })[0]).toBeGreaterThan(3); expect(at({ up: 1 })[1]).toBeGreaterThan(3); const e = at({ forward: 1 }, { yaw: 90 }); expect(e[0]).toBeGreaterThan(3); expect(Math.abs(e[2])).toBeLessThan(0.01); expect(at({ forward: 1, pace: 0.2 })[2]).toBeGreaterThan(-2); });
	it("takes a moment to stop, and then has stopped", () => { const c = fly(up(), { forward: 1 }, 0.5), a = c.view.pos[2]; c.step(1 / 60, IDLE, P, 300); expect(c.view.pos[2]).toBeLessThan(a); fly(c, {}, 2); const b = c.view.pos[2]; fly(c, {}, 1); expect(c.view.pos[2]).toBe(b); });
	it("cannot leave the building or go through the seats", () => { for (let b = 0; b < 360; b += 15) for (const pitch of [-60, -5, 0, 20, 80]) { const [x, y, z] = fly(up({ pos: [0, 2, 0], yaw: b, pitch }), { forward: 1, pace: 4 }, 3).view.pos, r = Math.hypot(x, z); expect(r).toBeLessThan(40.7); expect(y).toBeGreaterThanOrEqual(ground(r) - 1e-9); expect(y).toBeLessThanOrEqual(ceiling(r) + 1e-9); } expect(indoors([NaN, 500, -900])[1]).toBeLessThan(25); });
	it("does nothing with no time to do it in", () => { const c = up(), a = c.view; c.step(0, { ...IDLE, forward: 1, right: 1 }, P, 300); expect(c.view).toEqual(a); });
});
describe("holding something", () => {
	it("keeps the ball in the middle as play goes on", () => { const c = up(); c.hold("ball"); c.step(0, IDLE, P, 300); for (let t = 300; t < 330; t += 1 / 60) { c.step(1 / 60, IDLE, P, t); const [x, y] = drawn(c, P.find("ball", t)!, 16 / 9); expect(Math.abs(x - 0.5), `${t}`).toBeLessThan(0.45); expect(Math.abs(y - 0.5), `${t}`).toBeLessThan(0.45); } });
	it("goes round it at the same distance, and no nearer than arm's length", () => { const c = up(); c.hold("keep"); c.step(0, IDLE, P, 300); const q = P.find("keep", 300)!, d = gap(c.view.pos, q), a = c.view.pos; fly(c, { right: 1 }, 1); expect(gap(c.view.pos, q)).toBeCloseTo(d, 1); expect(gap(c.view.pos, a)).toBeGreaterThan(3); expect(c.view.pos[0]).toBeGreaterThan(3); fly(c, { forward: 1, pace: 4 }, 4); expect(gap(c.view.pos, q)).toBeGreaterThan(0.69); });
	it("travels with whoever it is told to", () => { const r = F.players.findIndex((_, i) => F.visible(i, 300) && gap(P.player(i, 300), P.player(i, 304)) > 3), p = F.players[r], c = up({ pos: around(P.player(r, 300), 40, 3, 0.8) }); c.hold(`${p.side ? "away" : "home"} ${p.number}`, true); c.step(0, IDLE, P, 300); const d = gap(c.view.pos, P.player(r, 300)); for (let t = 300; t < 304; t += 1 / 60) c.step(1 / 60, IDLE, P, t); expect(gap(c.view.pos, P.player(r, 304))).toBeCloseTo(d, 0); });
	it("lets go", () => { const c = up(); c.hold("ball", true); c.hold(null); const a = c.view; for (let t = 300; t < 302; t += 1 / 60) c.step(1 / 60, IDLE, P, t); expect(c.view).toEqual(a); expect(c.ride).toBe(false); });
});
describe("gliding", () => {
	it("arrives, on time, the short way round, and a hand on the stick stops it", () => { const to = V({ pos: [9, 5, -3], yaw: 350, pitch: -20, fov: 30 }), c = up({ yaw: 10 }); c.to(to, 2); fly(c, {}, 1); expect(Math.min(c.view.yaw, 360 - c.view.yaw)).toBeLessThan(11); expect(c.moving).toBe(true); fly(c, {}, 1.05); expect(c.moving).toBe(false); expect(gap(c.view.pos, to.pos)).toBeLessThan(1e-6); expect(c.view.fov).toBeCloseTo(30); c.to(V(), 5); fly(c, { right: 1 }, 0.1); expect(c.moving).toBe(false); });
});
describe("what is where", () => {
	it("knows things by name", () => { const h = (F.num(300, G.heading) * Math.PI) / 180, w = P.find("Window", 300)!; expect(Math.atan2(w[0], -w[2])).toBeCloseTo(Math.atan2(Math.sin(h), Math.cos(h)), 5); const p = F.players[3]; expect(P.who(p.name)).toBe(3); expect(P.who(`${p.side ? "away" : "home"} ${p.number}`)).toBe(3); expect(P.find("nobody at all", 300)).toBeNull(); expect(P.find("", 300)).toBeNull(); expect(P.find([1, 2, 3], 300)).toEqual([1, 2, 3]); });
	it("says what is in shot, where it is drawn", () => { let n = 0; for (const v of [V(), V({ pos: [6, 3, 14], yaw: 335, pitch: -12, roll: 20, fov: 60 }), V({ pos: [-9, 1.6, -6], yaw: 120 })]) { const c = up(v); for (const s of P.seen(c.view, 300, 16 / 9)) { const [x, y] = drawn(c, P.find(s.what, 300)!, 16 / 9); expect(x).toBeCloseTo(s.x, 2); expect(y).toBeCloseTo(s.y, 2); n++; } } expect(n).toBeGreaterThan(8); });
	it("focuses on the person in the middle of the picture", () => { const r = F.players.findIndex((_, i) => F.visible(i, 300)), q = P.player(r, 300), pos = around(q, 70, 2.2, 0.2), v = V({ pos, ...towards(pos, q) }); expect(P.depth(v, 300)).toBeCloseTo(gap(v.pos, q), 1); });
});
