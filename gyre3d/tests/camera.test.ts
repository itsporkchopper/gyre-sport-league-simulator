import { describe, expect, it } from "vitest";
import { PerspectiveCamera, Vector3 } from "three";
import { CAMERA_LABELS, CAMERA_MODES, DIRECTOR_STYLES, Director, SHOTS, analyse, azimuthOf, chaseHeadingOf, countEventsAt, dirOf, frameShot, sceneOf } from "../src/camera";
import type { DirectorStyle, Framing, ReplayRequest, Shot } from "../src/camera";
import { makeMatch, openMatch } from "../src/match";
import type { MatchEvent, MatchSnapshot } from "../src/match";
import { KEEP_RADIUS_M, KEEP_ROOF_HEIGHT_M, PITCH_RADIUS_M, WINDOW_HEIGHT_M, WINDOW_SILL_M } from "../../src/geometry/constants";

type Player = MatchSnapshot["players"][number];
const player = (id: string, side: "home" | "away", x: number, y: number, extra: Partial<Player> = {}): Player =>
	({ id, side, pos: { x, y }, vel: { x: 0, y: 0 }, onPitch: true, visible: true, isWarden: false, mode: "formation", facing: 0, action: "idle", ...extra });
const snapshot = (extra: Partial<MatchSnapshot> = {}, ball: Partial<MatchSnapshot["ball"]> = {}): MatchSnapshot => ({
	t: 10, elapsedSec: 10, phase: "play", turn: 1, clock: 890, heading: 270, direction: "cw", score: { home: 0, away: 0 },
	ball: { kind: "held", pos: { x: 6, y: 2 }, height: 1.1, velocity: { x: 0, y: 0, z: 0 }, visible: true, carrier: "h1", gather: null, flight: null, ...ball },
	players: [player("h1", "home", 6, 2, { facing: 250, action: "hold" }), player("h2", "home", -4, 9), player("a1", "away", 1.5, 0, { isWarden: true, facing: 80 }), player("a2", "away", 10, -6), player("a9", "away", 0, 0, { onPitch: false, visible: false, action: "off" })],
	...extra,
});
const finite = (f: Framing) => [...f.position, ...f.target, f.fov, f.stiffness].every(Number.isFinite);
const distance = (a: readonly number[], b: readonly number[]) => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!);

describe("shot catalogue", () => {
	it("keeps the Times Square court and central billboards in the landscape main frame", () => {
		for (const pos of [{ x: 0, y: 0 }, { x: 17, y: 0 }, { x: -17, y: 0 }, { x: 0, y: 17 }, { x: 0, y: -17 }]) {
			const framing = frameShot("broadcast", sceneOf(snapshot({}, { pos }), false, null), "times-square");
			const camera = new PerspectiveCamera(framing.fov, 1.44, .1, 500);
			camera.position.set(...framing.position); camera.lookAt(...framing.target); camera.updateMatrixWorld();
			const landmarks = [new Vector3(0, 18, -81), new Vector3(0, 41, -81)];
			for (let i = 0; i < 48; i++) landmarks.push(new Vector3(Math.sin(i * Math.PI / 24) * 18.8, .9, Math.cos(i * Math.PI / 24) * 18.8));
			for (const point of landmarks) {
				const projected = point.project(camera);
				expect(Math.abs(projected.x)).toBeLessThan(.96);
				expect(projected.y).toBeGreaterThan(-.8);
				expect(projected.y).toBeLessThan(.96);
			}
		}
	});
	it("maps bearings onto the arena axes the renderer uses", () => {
		expect(dirOf(0).map(v => Math.round(v * 1000) / 1000)).toEqual([0, 0, -1]);
		expect(dirOf(90).map(v => Math.round(v * 1000) / 1000)).toEqual([1, 0, -0]);
		expect(azimuthOf([0, 0, -18])).toBeCloseTo(0);
		expect(azimuthOf([18, 0, 0])).toBeCloseTo(90);
	});
	it("frames every shot with a finite lens above the court and outside the Keep, wherever the ball is", () => {
		const balls = [{ x: 0, y: 0 }, { x: 0.5, y: -0.4 }, { x: 6, y: 2 }, { x: -17, y: 3 }, { x: 4, y: -17 }];
		for (const shot of SHOTS) for (const portrait of [false, true]) for (const pos of balls) for (const heading of [0, 137, 290]) {
			const scene = sceneOf(snapshot({ heading }, { pos, kind: pos.x === 0 && pos.y === 0 ? "flight" : "held", carrier: pos.x === 0 && pos.y === 0 ? null : "h1" }), portrait, null);
			const f = frameShot(shot, scene);
			expect(finite(f), `${shot} finite`).toBe(true);
			expect(f.position[1], `${shot} above the court`).toBeGreaterThanOrEqual(0.3);
			const axial = Math.hypot(f.position[0], f.position[2]);
			expect(axial > KEEP_RADIUS_M + 0.1 || f.position[1] > KEEP_ROOF_HEIGHT_M, `${shot} outside the Keep body`).toBe(true);
			expect(distance(f.position, f.target), `${shot} lens not on its target`).toBeGreaterThan(0.5);
			expect(f.fov).toBeGreaterThan(10); expect(f.fov).toBeLessThan(80);
		}
	});
	it("hides the ball without breaking the fixed mounts", () => {
		const scene = sceneOf(snapshot({}, { pos: null, visible: false, kind: "dead", carrier: null }), false, null);
		for (const shot of SHOTS) expect(finite(frameShot(shot, scene)), shot).toBe(true);
		expect(frameShot("broadcast", scene).target).toEqual([0, 0, 0]);
	});
	it("turns the Window cam with the Keep and points it out through the Window", () => {
		for (const heading of [0, 45, 180, 300]) {
			const scene = sceneOf(snapshot({ heading }, { pos: null, visible: false, kind: "dead", carrier: null }), false, null);
			const f = frameShot("window", scene);
			const out = dirOf(heading);
			expect(f.position[1]).toBeGreaterThan(WINDOW_SILL_M); expect(f.position[1]).toBeLessThan(WINDOW_SILL_M + WINDOW_HEIGHT_M);
			expect(Math.hypot(f.position[0], f.position[2])).toBeGreaterThan(KEEP_RADIUS_M);
			const look = [f.target[0] - f.position[0], f.target[2] - f.position[2]];
			const along = (look[0]! * out[0] + look[1]! * out[2]) / Math.hypot(look[0]!, look[1]!);
			expect(along).toBeGreaterThan(0.99);
		}
	});
	it("frames the ball from the Window only when the ball is in front of it", () => {
		const front = sceneOf(snapshot({ heading: 90 }, { pos: { x: 8, y: 0 } }), false, null);
		expect(frameShot("window", front).target).toEqual(front.ball);
		const behind = sceneOf(snapshot({ heading: 90 }, { pos: { x: -8, y: 0 } }), false, null);
		expect(frameShot("window", behind).target).not.toEqual(behind.ball);
		const spout = frameShot("spout", behind);
		expect(spout.target).toEqual(behind.ball);
		expect(Math.hypot(spout.position[0], spout.position[2])).toBeLessThan(1.6);
	});
	it("keeps the follow cameras inside the boards when the subject is at the coping", () => {
		const scene = sceneOf(snapshot({}, { pos: { x: 17.8, y: 0 } , carrier: "h1" }, ), false, "h1");
		scene.actors[0]!.pos = [17.8, 0, 0]; scene.actors[0]!.facing = 90;
		const chase = frameShot("chase", scene);
		expect(Math.hypot(chase.position[0], chase.position[2])).toBeLessThanOrEqual(PITCH_RADIUS_M + 1.4 + 1e-9);
		const warden = frameShot("warden", scene);
		expect(Math.hypot(warden.position[0], warden.position[2])).toBeLessThanOrEqual(PITCH_RADIUS_M + 1.4 + 1e-9);
	});
	it("follows the requested focus, else the carrier, and frames the defending Warden", () => {
		const scene = sceneOf(snapshot(), false, "h2");
		const focused = frameShot("player", scene);
		expect(focused.target.slice(0, 3)).toEqual([-4, 1, -9]);
		const carrier = frameShot("player", sceneOf(snapshot(), false, null));
		expect(carrier.target).toEqual([6, 1, -2]);
		const warden = frameShot("warden", sceneOf(snapshot(), false, null));
		expect(distance(warden.position, [1.5, 0, 0])).toBeLessThan(5);
	});
	it("names every camera mode once, with the director first and the free camera last", () => {
		expect(new Set(CAMERA_MODES).size).toBe(CAMERA_MODES.length);
		expect(CAMERA_MODES[0]).toBe("auto"); expect(CAMERA_MODES.at(-1)).toBe("orbit");
		for (const mode of CAMERA_MODES) expect(CAMERA_LABELS[mode].length).toBeGreaterThan(2);
		expect(SHOTS.length).toBeGreaterThanOrEqual(15);
	});
	it("counts only events at or before the playhead", () => {
		const events = [{ elapsedSec: 1 }, { elapsedSec: 3 }, { elapsedSec: 5 }];
		expect(countEventsAt(events, 0)).toBe(0); expect(countEventsAt(events, 3)).toBe(2); expect(countEventsAt(events, 9)).toBe(3);
		expect(countEventsAt([{}, ...events], 0)).toBe(1);
	});
});

const at = <T extends { t: number }>(seen: T[], t: number) => seen.find(s => Math.abs(s.t - t) < 0.026)!;
const base = { t: 0, turn: 1, clock: 800, heading: 270 };
const score = (t: number, by: string, side: "home" | "away" = "home", points = 2): MatchEvent => ({ ...base, kind: "score", t, elapsedSec: t, side, player: by, points, headingAtEntry: 90, deflected: false, value: points, radiusM: 6, radiusBin: 1, offsetDeg: 0, offsetBin: 0, inCone: true, kicked: false } as unknown as MatchEvent);
const ev = (t: number, body: Record<string, unknown>): MatchEvent => ({ ...base, t, elapsedSec: t, ...body } as unknown as MatchEvent);
const run = (director: Director, from: number, to: number, events: MatchEvent[], make: (t: number) => MatchSnapshot, replay = false, allowReplay = false) => {
	const seen: { t: number; shot: Shot; label: string; cut: boolean; focusId: string | null; replay?: unknown }[] = [];
	for (let t = from; t <= to + 1e-9; t = Math.round((t + 0.05) * 1000) / 1000) {
		const out = director.update({ snapshot: make(t), events, replay, selected: null, allowReplay });
		seen.push({ t, ...out });
	}
	return seen;
};
const cutsOf = (seen: { t: number; cut: boolean }[]) => seen.filter(s => s.cut).map(s => s.t);

describe("situation analysis", () => {
	it("reads a shooter in the cone, pressure and spacing off the snapshot", () => {
		const threat = snapshot({ heading: 90 });
		const a = analyse(threat, sceneOf(threat, false, null));
		expect(a.shotThreat).toBe(true); expect(a.ballFront).toBeGreaterThan(1.5); expect(a.carrier?.id).toBe("h1");
		expect(a.pressure).toBeCloseTo(Math.hypot(4.5, 2), 5);
		const wide = snapshot({ heading: 90 }, { pos: { x: 6, y: -8 } });
		expect(analyse(wide, sceneOf(wide, false, null)).shotThreat).toBe(false);
		const behind = snapshot({ heading: 270 });
		expect(analyse(behind, sceneOf(behind, false, null)).ballFront).toBeLessThan(0);
		expect(a.spread).toBeGreaterThan(3); expect(a.spread).toBeLessThan(9);
		const loose = snapshot({}, { kind: "ground", carrier: null });
		expect(analyse(loose, sceneOf(loose, false, null)).loose).toBe(true);
		const flight = snapshot({}, { kind: "flight", carrier: null, flight: { purpose: "pass", by: "h1", intended: "h2", releaseT: 9.5, arriveT: 11, timeBase: "elapsed", trajectory: [], touch: undefined } as unknown as MatchSnapshot["ball"]["flight"] });
		expect(analyse(flight, sceneOf(flight, false, null)).flightLongPass).toBe(true);
	});
});

describe("auto director", () => {
	it("opens on the main camera and holds it through ordinary play", () => {
		const seen = run(new Director(), 0, 12, [], t => snapshot({ elapsedSec: t }));
		expect(seen[0]!.shot).toBe("broadcast"); expect(seen[0]!.cut).toBe(true);
		expect(seen.every(s => s.shot === "broadcast")).toBe(true);
		expect(seen.slice(1).every(s => !s.cut)).toBe(true);
	});
	it("cuts to the Window, then the scorer, then the long lens on a score, and returns home", () => {
		const events = [score(12, "h1")];
		const seen = run(new Director(), 10, 20, events, t => snapshot({ elapsedSec: t }));
		expect(at(seen, 11.9).shot).toBe("broadcast");
		expect(at(seen, 12).shot).toBe("window"); expect(at(seen, 12).cut).toBe(true); expect(at(seen, 12).focusId).toBe("h1");
		expect(at(seen, 13.8).shot).toBe("player"); expect(at(seen, 13.8).focusId).toBe("h1"); expect(at(seen, 13.8).cut).toBe(true);
		expect(at(seen, 13.9).cut).toBe(false);
		expect(at(seen, 16.5).shot).toBe("telephoto");
		expect(at(seen, 18).shot).toBe("broadcast");
		expect(cutsOf(seen)).toEqual([10, 12, 13.8, 16.2, 17.8]);
		expect(seen.some(s => s.replay)).toBe(false);
	});
	it("asks for a slow-motion replay package after a score, and keeps the live feed on the match", () => {
		const events = [score(12, "h1"), score(40, "a2", "away")];
		const seen = run(new Director(), 10, 50, events, t => snapshot({ elapsedSec: t }), false, true);
		const requests = seen.filter(s => s.replay).map(s => s.replay as ReplayRequest);
		expect(requests.length).toBe(2);
		expect(requests[0]!.from).toBeCloseTo(8.8); expect(requests[0]!.to).toBeCloseTo(12.6); expect(requests[0]!.speed).toBe(0.5);
		expect(SHOTS).toContain(requests[0]!.shot); expect(requests[0]!.shot).not.toBe(requests[1]!.shot);
		expect(requests[0]!.label.startsWith("Replay")).toBe(true);
		// The package names its own subject, because the live lens has moved off the scorer by then.
		expect(requests[0]!.focusId).toBe("h1"); expect(requests[1]!.focusId).toBe("a2");
		// The package rides the reaction shot: it is asked for as the long lens goes on air,
		// and the live feed never cuts to the replay's angle -- the inset carries that.
		const started = seen.find(s => s.replay)!;
		expect(started.shot).toBe("telephoto");
		expect(seen.some(s => s.shot === requests[0]!.shot && s.t >= started.t && s.t < started.t + 1.5)).toBe(false);
		// And the reaction is a normal play: the director is back on coverage right after it.
		expect(at(seen, started.t + 1.8).shot).toBe("broadcast");
	});
	it("takes event cutaways in priority order and never strobes", () => {
		const events: MatchEvent[] = [
			ev(11, { kind: "foul", side: "away", offender: "a2", victim: "h1", class: "minor", type: "hold", inCone: false, sanction: "freePass" }),
			ev(11.5, { kind: "freePass", side: "home", taker: "h1", radiusM: 6, bearing: 40 }),
			ev(12, { kind: "turnover", side: "home", player: "h1", cause: "intercept", by: "a2" }),
			ev(16, { kind: "injury", side: "home", player: "h2", severity: "out" }),
		];
		const seen = run(new Director(), 10, 24, events, t => snapshot({ elapsedSec: t }));
		const cuts = cutsOf(seen);
		for (let i = 1; i < cuts.length; i++) expect(cuts[i]! - cuts[i - 1]!).toBeGreaterThanOrEqual(1);
		expect(at(seen, 11.2).shot).toBe("courtside"); expect(at(seen, 11.2).focusId).toBe("h1");
		expect(at(seen, 16.1).shot).toBe("player"); expect(at(seen, 16.1).focusId).toBe("h2"); expect(at(seen, 16.1).label).toMatch(/Injury/);
	});
	it("lets a major foul preempt a lesser cutaway", () => {
		const events: MatchEvent[] = [
			ev(11, { kind: "turnover", side: "home", player: "h1", cause: "strip", by: "a2" }),
			ev(11.6, { kind: "foul", side: "away", offender: "a2", victim: "h1", class: "major", type: "strike", inCone: true, sanction: "stillShot" }),
		];
		const seen = run(new Director(), 10, 18, events, t => snapshot({ elapsedSec: t }));
		expect(at(seen, 11.2).shot).toBe("chase");
		// The major foul preempts the turnover cutaway, but not within a second of the last cut.
		expect(at(seen, 11.9).shot).toBe("chase");
		expect(at(seen, 12).shot).toBe("courtside"); expect(at(seen, 12).label).toMatch(/major/);
		expect(at(seen, 14.3).shot).toBe("player"); expect(at(seen, 14.3).focusId).toBe("a2");
	});
	it("resynchronises on a seek and covers a rewind from replay angles at once", () => {
		const director = new Director();
		run(director, 10, 12.1, [score(12, "h1")], t => snapshot({ elapsedSec: t }));
		const back = director.update({ snapshot: snapshot({ elapsedSec: 4 }), events: [score(12, "h1")], replay: true, selected: null });
		expect(back.cut).toBe(true);
		expect(["reverse", "courtside", "skycam", "window", "telephoto", "warden"]).toContain(back.shot);
		expect(back.label.startsWith("Replay angle")).toBe(true);
	});
	it("rotates the drone and analytical angles through intervals and after full time", () => {
		const dead = { pos: null, visible: false, kind: "dead" as const, carrier: null };
		const interval = run(new Director(), 100, 130, [], t => snapshot({ elapsedSec: t, phase: "interval" }, dead));
		expect(interval[0]!.shot).toBe("drone");
		expect([...new Set(interval.map(s => s.shot))].sort()).toEqual(["drone", "tactical"]);
		expect(cutsOf(interval).length).toBeLessThanOrEqual(4);
		const final = new Director().update({ snapshot: snapshot({ elapsedSec: 3000, phase: "finished" }, dead), events: [], replay: false, selected: null });
		expect(final.shot).toBe("drone"); expect(final.label).toMatch(/Full time/);
	});
	it("covers a shootout from behind the shooter and cuts to the Window the moment the ball flies", () => {
		const director = new Director();
		const held = director.update({ snapshot: snapshot({ elapsedSec: 50, phase: "shootout", heading: 90 }), events: [], replay: false, selected: null });
		expect(held.shot).toBe("chase"); expect(held.focusId).toBe("h1");
		const flying = director.update({ snapshot: snapshot({ elapsedSec: 50.5, phase: "shootout", heading: 90 }, { kind: "flight", carrier: null, flight: { purpose: "shot", by: "h1", intended: null, releaseT: 50.5, arriveT: 51.2 } as unknown as MatchSnapshot["ball"]["flight"] }), events: [], replay: false, selected: null });
		expect(flying.shot).toBe("window"); expect(flying.cut).toBe(true);
	});
	it("does not flicker between restart angles while a procedure hands the ball about", () => {
		const seen = run(new Director(), 20, 28, [], t => {
			const held = Math.floor(t * 5) % 2 === 0;
			return snapshot({ elapsedSec: t, phase: "restart" }, held ? {} : { kind: "dead", carrier: null, visible: false, pos: null });
		});
		const cuts = cutsOf(seen);
		for (let i = 1; i < cuts.length; i++) expect(cuts[i]! - cuts[i - 1]!).toBeGreaterThanOrEqual(1.8 - 1e-9);
		expect([...new Set(seen.map(s => s.shot))].every(s => ["chase", "broadcast", "rail"].includes(s))).toBe(true);
	});
	it("cuts to the angle the situation earns: Window on a shooter in the cone, courtside on a duel, tactical when stretched, chase on a break", () => {
		// A settled main camera holds its minimum; a situation that develops during the hold is taken when the hold ends.
		const settle = (make: (t: number) => MatchSnapshot) => { const d = new Director(); run(d, 0, 2, [], t => snapshot({ elapsedSec: t })); return run(d, 2.05, 8, [], make); };
		const cone = settle(t => snapshot({ elapsedSec: t, heading: 90 }));
		expect(at(cone, 3.4).shot).toBe("broadcast");
		expect(at(cone, 3.5).shot).toBe("window"); expect(at(cone, 3.5).label).toMatch(/shooter in the cone/);
		const duel = settle(t => snapshot({ elapsedSec: t, players: [player("h1", "home", 2.5, 1, { action: "hold" }), player("h2", "home", -4, 9), player("a1", "away", 1.5, 0, { isWarden: true }), player("a2", "away", 10, -6)] }, { pos: { x: 2.5, y: 1 } }));
		expect(at(duel, 3.5).shot).toBe("courtside"); expect(at(duel, 3.5).label).toMatch(/Ring|pressure/);
		const stretched = settle(t => snapshot({ elapsedSec: t, players: [player("h1", "home", 6, 2, { action: "hold" }), player("h2", "home", -14, 9), player("a1", "away", 1.5, 0, { isWarden: true }), player("a2", "away", 12, -12), player("a3", "away", -10, -12)] }));
		expect(at(stretched, 3.5).shot).toBe("tactical"); expect(at(stretched, 3.5).label).toMatch(/stretched/);
		const sprint = settle(t => snapshot({ elapsedSec: t, players: [player("h1", "home", 6, 2, { action: "carry", vel: { x: 4, y: 1 } }), player("h2", "home", -4, 9), player("a1", "away", 1.5, 0, { isWarden: true }), player("a2", "away", 10, -6)] }));
		expect(at(sprint, 3.5).shot).toBe("chase"); expect(at(sprint, 3.5).label).toMatch(/break/);
	});
	it("returns home after a situational angle runs its course and does not jump between close-ups", () => {
		// The first frame after a reset is free: the director opens on the best angle for the moment.
		const seen = run(new Director(), 0, 14, [], t => snapshot({ elapsedSec: t, heading: 90 }));
		expect(at(seen, 0).shot).toBe("window");
		const back = seen.find(s => s.shot !== "window")!;
		expect(back.shot).toBe("broadcast"); expect(back.t).toBeGreaterThanOrEqual(4.5); expect(back.t).toBeLessThan(9);
		for (let i = 1; i < seen.length; i++) {
			const a = seen[i - 1]!, b = seen[i]!;
			if (a.shot !== b.shot && ["player", "chase", "warden", "window", "spout", "ball"].includes(a.shot)) expect(["player", "chase", "warden", "window", "spout", "ball"].includes(b.shot)).toBe(false);
		}
	});
	it("follows the story: the leading scorer earns the hero shot and a late close game the long lens", () => {
		const events = [score(1, "h1"), score(2, "h1"), score(3, "a2", "away")];
		const hero = run(new Director(), 20, 30, events, t => snapshot({ elapsedSec: t }));
		expect(hero.some(s => s.shot === "player" && s.focusId === "h1" && /leading scorer/.test(s.label))).toBe(true);
		const tense = run(new Director(), 0, 6, [], t => snapshot({ elapsedSec: t, turn: 3, clock: 120, score: { home: 4, away: 5 } }));
		expect(at(tense, 0).shot).toBe("telephoto"); expect(at(tense, 3.5).label).toMatch(/late and close/);
	});
	it("directs differently by style: action cuts most, tactical avoids close-ups, cinematic lingers", () => {
		const spec = makeMatch("director-style", 60);
		const cutsByStyle = new Map<DirectorStyle, number>(), tightByStyle = new Map<DirectorStyle, number>();
		for (const style of DIRECTOR_STYLES) {
			const live = openMatch(spec);
			const events: MatchEvent[] = [];
			const director = new Director(style);
			let frame = live.advanceTo(0), cuts = 0, tight = 0, frames = 0;
			for (let t = 0; !frame.result && t < 150; t += 0.05) {
				frame = live.advanceTo(t); events.push(...frame.events);
				const out = director.update({ snapshot: frame.snapshot, events, replay: false, selected: null });
				if (out.cut) cuts++;
				if (["player", "chase", "warden", "window", "spout", "ball"].includes(out.shot)) tight++;
				frames++;
			}
			cutsByStyle.set(style, cuts); tightByStyle.set(style, tight / frames);
		}
		expect(cutsByStyle.get("action")!).toBeGreaterThan(cutsByStyle.get("cinematic")!);
		expect(cutsByStyle.get("action")!).toBeGreaterThan(cutsByStyle.get("tactical")!);
		expect(tightByStyle.get("tactical")!).toBeLessThan(tightByStyle.get("action")!);
		expect(tightByStyle.get("tactical")!).toBeLessThan(0.15);
	});
	it("is a pure function of the input sequence", () => {
		const events = [score(12, "h1"), score(31, "a2", "away")];
		const make = (t: number) => snapshot({ elapsedSec: t }, { pos: { x: Math.sin(t) * 10, y: Math.cos(t) * 10 } });
		const a = run(new Director(), 0, 45, events, make, false, true), b = run(new Director(), 0, 45, events, make, false, true);
		expect(a).toEqual(b);
	});
	it("directs a real engine stream without ever leaving the catalogue, with television pacing", () => {
		const spec = makeMatch("director", 60);
		const live = openMatch(spec);
		const events: MatchEvent[] = [];
		const director = new Director();
		const shots = new Map<Shot, number>();
		let frame = live.advanceTo(0), cuts = 0, lastCut = -Infinity, shortest = Infinity, playFrames = 0;
		for (let t = 0; !frame.result && t < 300; t += 0.05) {
			frame = live.advanceTo(t); events.push(...frame.events);
			const out = director.update({ snapshot: frame.snapshot, events, replay: false, selected: null, allowReplay: true });
			expect(SHOTS).toContain(out.shot);
			const f = frameShot(out.shot, sceneOf(frame.snapshot, false, out.focusId));
			expect(finite(f)).toBe(true);
			if (out.cut) { cuts++; if (frame.snapshot.phase === "play") shortest = Math.min(shortest, t - lastCut); lastCut = t; }
			if (frame.snapshot.phase === "play") { playFrames++; shots.set(out.shot, (shots.get(out.shot) ?? 0) + 1); }
		}
		expect(cuts).toBeGreaterThan(10);
		expect(shots.size).toBeGreaterThanOrEqual(5);
		expect((shots.get("broadcast") ?? 0) / playFrames).toBeGreaterThan(0.2);
		expect(shortest).toBeGreaterThanOrEqual(1 - 1e-6);
	});
});

describe("chase camera stability", () => {
	it("anchors on the radial line to the Keep, so a juking or stopping subject does not swing the lens", () => {
		const facings = [0, 90, 180, 270, 45, 300];
		const positions = facings.map(facing => {
			const s = snapshot({ players: [player("h1", "home", 9, 4, { facing, action: "carry", vel: { x: Math.sin(facing * Math.PI / 180) * 3, y: Math.cos(facing * Math.PI / 180) * 3 } })] });
			return frameShot("chase", sceneOf(s, false, "h1")).position;
		});
		for (const p of positions.slice(1)) expect(distance(p, positions[0]!)).toBeLessThan(1e-9);
		expect(Math.hypot(positions[0]![0], positions[0]![2])).toBeGreaterThan(Math.hypot(9, 4));
		const inside = snapshot({ players: [player("h1", "home", 0.6, 0.2, { facing: 90, action: "hold" })] }, { pos: { x: 0.6, y: 0.2 } });
		expect(finite(frameShot("chase", sceneOf(inside, false, "h1")))).toBe(true);
	});
	it("honours a host-smoothed chase heading", () => {
		const s = snapshot();
		const scene = sceneOf(s, false, "h1");
		const raw = frameShot("chase", scene).position;
		scene.chaseHeading = chaseHeadingOf(scene.actors[0]!) + 90;
		const turned = frameShot("chase", scene).position;
		expect(distance(raw, turned)).toBeGreaterThan(5);
	});
	it("frames the Warden over the shoulder along the line from the ball", () => {
		const s = snapshot({ heading: 90 }, { pos: { x: 8, y: 0 }, carrier: "h1" });
		const f = frameShot("warden", sceneOf(s, false, null));
		expect(f.position[0]).toBeLessThan(1.5);
		expect(Math.abs(f.position[2])).toBeLessThan(0.5);
		expect(f.target[0]).toBeCloseTo(8);
	});
});
