/**
 * Cosmic night is a light show pointed at people, over a match that has to stay readable. These hold it to that: both
 * sides told apart in the dark, no laser in the seats, nothing that flashes fast enough to hurt, and a floor that only
 * remembers steps somebody took. And, being a function of the clock, it must be the same however playback arrived.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { CALLS, COSMIC_FRAGMENT, SCENES, SETS, STARS } from "../src/cosmic/boards";
import { grainAt, partsAt } from "../src/cosmic/band";
import { BAR, BEAT, change, deskAt, LASERS, LOW, PHRASE, pulseAt, reach, type RGB } from "../src/cosmic/desk";
import { gatesAt } from "../src/cosmic/gates";
import { apart, CLEAR, glowKits } from "../src/cosmic/palette";
import { LASTS, marksAt, MOST } from "../src/cosmic/phosphor";
import { NIGHT, TOUR } from "../src/cosmic/tour";
import { Film } from "../src/film/film";
import { record, rosterOf } from "../src/film/record";
import { exhibition } from "../src/film/setup";
import { Tracks } from "../src/film/tracks";
import { CLUBS } from "../src/league/clubs";
import { SHOW_HEAD } from "../src/led/glsl";
import { Reel } from "../src/led/reel";
import { weather } from "../src/ui/ledbug";
import { chartAt, idleShow, showAt, type House, type Names, type Show } from "../src/led/show";

const INK: [RGB, RGB] = [[0, 1, 1], [1, 0.4, 0]], LIVE: House = { phase: "live", u: 0 }; let F: Film, T: Tracks, N: Names;
const shown = (t: number, house = LIVE): Show => showAt(F, t, house, N, [0.1, 0.1], ["A", "B", "C"]), ballAt = (t: number): [number, number, number] | null => { const b = F.ball(t); return b.visible ? [b.x, b.h, -b.y] : null; }, desk = (t: number, house = LIVE) => deskAt(shown(t, house), ballAt(t), ballAt(t), INK);
beforeAll(() => { const s = exhibition(NIGHT.seed, NIGHT.home, NIGHT.away), roster = rosterOf(s.request); F = new Film(roster); for (const c of record(s.request, s.rngState)) F.add(c); T = new Tracks(F, F.players.map(() => 0.1)); T.extend(); N = { club: ["Harbour Gyre", "Northgate Keep"], abbrev: ["HAR", "NGK"], who: (id) => F.players.find((p) => p.id === id)! }; });

describe("the inks", () => {
	it("tell every pair of clubs apart in the dark", () => { let least = 9; for (const a of CLUBS) for (const b of CLUBS) { if (a === b) continue; const [x, y] = glowKits([a.kit, b.kit]); least = Math.min(least, apart(x.a, y.a)); } expect(least).toBeGreaterThanOrEqual(CLEAR); });
	it("are the same for a pairing every time", () => { expect(glowKits([CLUBS[3].kit, CLUBS[8].kit])).toEqual(glowKits([CLUBS[3].kit, CLUBS[8].kit])); });
});
describe("the lighting desk", () => {
	const times = (): number[] => { const out: number[] = []; for (let t = 5; t < F.length; t += 2.37) out.push(t); for (const f of F.flights) if (f.purpose === "shot") for (let k = 0; k <= 1; k += 0.25) out.push(f.start + (f.end - f.start) * k); for (const e of F.events) if (e.kind === "score") for (const d of [0.1, 0.8, 2, 3.5]) out.push(Math.min(F.length, e.film + d)); return out; };
	it("never points a laser at the seats", () => { const bad: string[] = []; for (const t of times()) desk(t).lasers.forEach((l, i) => { if (reach(l.from, l.dir).hit === "seats") bad.push(`${i} at ${t.toFixed(2)}`); }); for (let u = 0; u < 60; u += 0.7) for (const phase of ["intro", "break", "end"] as const) desk(phase === "end" ? F.length : 0, { phase, u }).lasers.forEach((l, i) => { if (reach(l.from, l.dir).hit === "seats") bad.push(`${i} in ${phase} ${u}`); }); for (let u = 0; u < PHRASE * 24; u += 0.61) deskAt(idleShow(u, u * 0.1), null, null, INK).lasers.forEach((l, i) => { if (reach(l.from, l.dir).hit === "seats") bad.push(`${i} idle ${u}`); }); expect(bad.slice(0, 5)).toEqual([]); });
	it("aims every light properly", () => { for (const t of times()) { const d = desk(t); expect(d.lasers).toHaveLength(LASERS); for (const b of [...d.lasers, ...d.movers]) { expect(Math.hypot(...b.dir)).toBeCloseTo(1, 5); expect(Number.isFinite(b.k) && b.k >= 0 && b.k < 4 && b.col.every((c) => Number.isFinite(c) && c >= 0)).toBe(true); } } });
	it("is the same however playback arrived", () => { const ts = [9, 70, 301.2, 612, F.length - 1], on = ts.map((t) => desk(t)); for (let i = ts.length - 1; i >= 0; i--) expect(desk(ts[i])).toEqual(on[i]); });
	it("sends the floor's lasers after a shot", () => { const f = F.flights.filter((x) => x.purpose === "shot" && x.end - x.start > 0.35)[2], t = f.start + (f.end - f.start) * 0.6, b = ballAt(t)!, d = desk(t); let near = 0; for (const l of d.lasers.slice(0, LOW)) { const v = b.map((x, i) => x - l.from[i]), k = v[0] * l.dir[0] + v[1] * l.dir[1] + v[2] * l.dir[2]; if (Math.hypot(v[0] - l.dir[0] * k, v[1] - l.dir[1] * k, v[2] - l.dir[2] * k) < 1.2) near++; } expect(near).toBe(LOW); });
	it("flashes under three times a second, and not at all for anyone who asked for less", () => { let peaks = 0; const dt = 1 / 240; for (let t = 100; t < 110; t += dt) if (pulseAt(t) > pulseAt(t - dt) && pulseAt(t) >= pulseAt(t + dt)) peaks++; expect(peaks / 10).toBeLessThan(3); expect(peaks / 10).toBeCloseTo(1 / BEAT, 0); expect(deskAt(shown(100), null, null, INK, true).pulse).toBe(0); });
	it("starts from house lights and ends at cosmic", () => { expect(change(0)).toMatchObject({ house: 1, uv: 0, rig: 0 }); expect(change(1)).toMatchObject({ house: 0, uv: 1, rig: 1 }); for (let m = 0.01; m < 1; m += 0.01) { const a = change(m - 0.01), b = change(m); /* The lamps go out in banks, and none comes back. */ expect(b.house).toBeLessThanOrEqual(a.house); expect(b.rig).toBeGreaterThanOrEqual(a.rig); expect(b.drop).toBeGreaterThanOrEqual(a.drop); } });
});
describe("the floor", () => {
	it("glows only where a foot came down, and forgets", () => { for (const t of [40, 200.5, 700]) { const M = marksAt(F, T, t); expect(M.length).toBeGreaterThan(20); expect(M.length).toBeLessThanOrEqual(MOST); for (const m of M) { expect(m.age).toBeLessThanOrEqual(LASTS); expect(m.age).toBeGreaterThanOrEqual(0); if (!m.ball) expect(T.all[m.row].feet.some((L) => L.some((s) => s.x === m.x && s.z === m.z && s.land <= t))).toBe(true); } } });
	it("is the same however playback arrived", () => { const a = marksAt(F, T, 300); marksAt(F, T, 900); expect(marksAt(F, T, 300)).toEqual(a); });
});
describe("the band", () => {
	it("keeps four to the floor, and opens every phrase with a crash", () => { const steps = (PHRASE / BEAT) * 4; for (let n = 0; n < steps * 2; n++) { const p = partsAt(n, 0.8); expect(p.crash).toBe(n % steps === 0 ? 1 : 0); if (n % 4 === 0 && n % steps < steps - 16) expect(p.kick).toBe(1); } expect(steps / 16).toBe(PHRASE / BAR); });
	it("plays more when the hall is louder", () => { const sum = (e: number): number => { let s = 0; for (let n = 0; n < 128; n++) { const p = partsAt(n, e); s += p.arp + p.tune + p.open; } return s; }; expect(sum(0.9)).toBeGreaterThan(sum(0.1) * 1.3); });
});
describe("the band's noise", () => { it("starts inside its three seconds, before nought as well as after", () => { for (let n = -400; n < 400; n++) { expect(grainAt(n)).toBeGreaterThanOrEqual(0); expect(grainAt(n)).toBeLessThan(3.0001); } expect(grainAt(5)).toBeCloseTo(1.85); }); });
describe("the tour", () => {
	it("starts with the lights on, puts them out, and finds every moment in the match", () => { const R = new Reel(F, TOUR); expect(R.at(1).dark).toBe(0); expect(R.at(8).dark).toBe(1); expect(R.list.map((s) => s.title)).toEqual(expect.arrayContaining(["Two points", "The lasers follow the shot", "House lights", "Airlock", "Something in the tank"])); expect(R.length).toBeGreaterThan(80); expect(R.length).toBeLessThan(160); });
	it("frames every second from inside the hall", () => { const R = new Reel(F, TOUR); for (let T = 0; T < R.length; T += 0.5) { const n = R.at(T), r = Math.hypot(n.lens.pos[0], n.lens.pos[2]); expect([...n.lens.pos, ...n.lens.at, n.lens.fov].every(Number.isFinite), `${n.shot.title} ${n.u}`).toBe(true); expect(r).toBeLessThan(26); expect(r).toBeGreaterThan(1.6); expect(n.lens.pos[1]).toBeGreaterThan(0.3); } });
});
describe("the boards", () => {
	it("have five sets of three scenes, no two alike, and a painting for each", () => { expect(Object.keys(SETS)).toHaveLength(5); for (const s of Object.values(SETS)) expect(s).toHaveLength(3); expect(new Set(SCENES).size).toBe(15); });
	it("sell nothing, and leave the bowling to the bowling alley", () => { const own = COSMIC_FRAGMENT.replace(SHOW_HEAD, ""); expect(own.length).toBeLessThan(COSMIC_FRAGMENT.length); expect(own).not.toMatch(/spon/i); expect(own).not.toMatch(/bowling|\bpins?\b|strike|gutter|spare/i); for (const w of Object.values(CALLS)) expect(w).not.toMatch(/strike|gutter|spare|turkey/i); });
	it("chart exactly the scores of the Turn that is on, for the side that made them", () => { const G_ = F.events.filter((e) => e.kind === "score"), ends = F.events.filter((e) => e.kind === "turnEnd").map((e) => e.film); let seen = 0; for (const t of [300, 700, 1300, 2000, F.length - 1]) { const from = Math.max(0, ...ends.filter((e) => e <= t)), want = G_.filter((e) => e.film > from && e.film <= t).slice(-STARS), got = chartAt(F, t).stars; expect(got.map((s) => [s.side, s.points])).toEqual(want.map((e) => [e.kind === "score" && e.side === "home" ? 0 : 1, e.kind === "score" ? e.points : 0])); for (const s of got) { expect(s.at).toBeGreaterThanOrEqual(0); expect(s.at).toBeLessThanOrEqual(1); } seen += got.length; } expect(seen).toBeGreaterThan(5); });
});
describe("the gates", () => {
	it("open for somebody going over the wall, in their club's colour, and stay shut otherwise", () => {
		const sides = F.players.map((p) => p.side); let open = 0, shut = 0; for (let t = 5; t < F.length; t += 0.5) { const g = gatesAt(T, sides, t); expect(g).toHaveLength(2); const over = sides.map((side, r) => ({ side, near: [-0.9, -0.6, -0.3, 0, 0.3, 0.6, 0.9].some((d) => T.all[r].over(t + d) > 0) })).filter((q) => q.near); for (const x of g) { expect(x.open).toBeGreaterThanOrEqual(0); expect(x.open).toBeLessThanOrEqual(1); if (x.open > 0.5) { open++; expect(over.some((q) => q.side === x.side), `at ${t}`).toBe(true); } else if (!over.length) { shut++; expect(x.open).toBeLessThan(0.5); } } }
		expect(open).toBeGreaterThan(4); expect(shut).toBeGreaterThan(open);
	});
	it("are the same however playback arrived", () => { const s = F.players.map((p) => p.side), a = gatesAt(T, s, 612.4); gatesAt(T, s, 40); expect(gatesAt(T, s, 612.4)).toEqual(a); });
});
describe("the score bug's lamps", () => {
	it("never go out of range, whatever set is up", () => { for (let set = 0; set < 5; set++) for (const own of [0, 1]) for (const dir of [-1, 1]) for (let x = 0; x < 208; x += 3) for (let y = 8; y < 40; y += 3) for (const t of [0, 0.37, 611.2, 3599]) { const w = weather(set, x, y, dir, t, own); expect(Number.isFinite(w) && w >= 0 && w < 1.8, `${set} ${x} ${y} ${t}: ${w}`).toBe(true); } });
	it("look different in every set", () => { const sum = (set: number): string => { let s = ""; for (let x = 20; x < 90; x += 2) s += weather(set, x, 20, 1, 100, 1).toFixed(1); return s; }; expect(new Set([0, 1, 2, 3, 4].map(sum)).size).toBe(5); });
});
