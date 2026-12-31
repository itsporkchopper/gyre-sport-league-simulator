import { describe, expect, it } from "vitest";
import { fixtureRequest } from "./fixtures/teams";
import { createMatchState } from "../src/engine/positional/setup";
import { resolveRuleset } from "../src/engine/ruleset";
import { Rng } from "../src/rng/Rng";
import { assignTargets, clampPosition, integrateMovement, leadPoint, startGateTransition, vmaxOf } from "../src/engine/positional/movement";
import { bearingFromOffset } from "../src/geometry/angles";
import { centerOf } from "../src/attributes/centers";
import { CLOSE_LEAD_SEC, COPING_MARGIN_M, SPACING_M } from "../src/engine/positional/constants";
import { vecOf } from "../src/engine/positional/state";
import { removeFromPitch } from "../src/engine/positional/fouls";
import { createEventSink } from "../src/engine/events";
import { rosterTick } from "../src/engine/positional/roster";
import { dist } from "../src/engine/positional/state";

const scene = (count = 1) => {
	const s = createMatchState(fixtureRequest(), resolveRuleset(), new Rng("motion"));
	const ps = [...s.players.values()];
	ps.forEach((p, i) => { p.onPitch = i < count; p.isWarden = false; p.target = null; p.vel = { x: 0, y: 0 }; });
	s.teams.home.onPitch = ps.filter(p => p.onPitch && p.side === "home").map(p => p.id);
	s.teams.away.onPitch = ps.filter(p => p.onPitch && p.side === "away").map(p => p.id);
	s.ball = { kind: "dead", reason: "apparatus" };
	return { s, ps: ps.slice(0, count) };
};

describe("physical player movement", () => {
	it("both teams anticipate the known spout exit during internal ball transit", () => {
		const s = createMatchState(fixtureRequest(), resolveRuleset(), new Rng("spout-anticipation"));
		s.ball = { kind: "transit", enteredT: 0, exitT: 1.5, entryHeading: 10, scoredBy: "home" };
		assignTargets(s);
		for (const side of ["home", "away"] as const) {
			const candidates = [...s.players.values()].filter(p => p.side === side && p.onPitch && !p.isWarden);
			expect(candidates.some(p => p.target && Math.hypot(p.target.x, p.target.y) < 4)).toBe(true);
		}
	});

	it("shot support positioning reads the flight, not an outcome", () => {
		const targets = (tipped: boolean) => {
			const s = createMatchState(fixtureRequest(), resolveRuleset(), new Rng("shot-support"));
			const shooter = s.teams.home.slots.S1!;
			s.ball = { kind: "flight", by: shooter, side: "home", purpose: "shot", from: { x: 0, y: 9 }, to: { x: 0, y: 0.8 }, releaseT: 0, arriveT: 1, intended: null, copingBearing: null,
				resolution: { kind: "shot", attempt: { shooter, side: "home", releaseRadiusM: 9, offsetDeg: 0, value: 2, assist: null, wall: false }, blocker: null, deflected: false, tipped } };
			assignTargets(s);
			return ["A", "R"].map(slot => s.players.get(s.teams.home.slots[slot as "A" | "R"]!)!.target);
		};
		expect(targets(true)).toEqual(targets(false));
		for (const p of targets(true)) expect(Math.hypot(p!.x, p!.y)).toBeCloseTo(8.6);
	});
	it("holds at a newly full Cinder without snapping outward on a short event tick", () => {
		const { s, ps } = scene(4);
		ps.forEach((p, i) => { p.pos = { x: 0, y: i === 0 ? 8.002 : 4 + i }; });
		const next = clampPosition(s, ps[0]!, { x: 0, y: 7.999 }, false);
		expect(dist(next, ps[0]!.pos)).toBeLessThan(0.003);
		expect(Math.hypot(next.x, next.y)).toBeGreaterThan(8);
	});

	it("routes a departing player around a full Cinder to the opposite gate", () => {
		const { s, ps } = scene(4);
		const outgoing = ps[0]!;
		outgoing.pos = { x: 0, y: 8.1 };
		ps[1]!.pos = { x: 2, y: 0 }; ps[1]!.isWarden = true;
		ps[2]!.pos = { x: -5, y: 0 }; ps[3]!.pos = { x: 5, y: 0 };
		s.teams[outgoing.side].gateBearing = 180;
		startGateTransition(s, outgoing, "leaving");
		for (let i = 0; i < 600 && outgoing.transition; i++) {
			integrateMovement(s, 0.05, { runningClock: false });
			expect(Math.hypot(outgoing.pos.x, outgoing.pos.y)).toBeGreaterThanOrEqual(8 - 1e-6);
		}
		expect(outgoing.transition).toBeUndefined();
		expect(outgoing.onPitch).toBe(false);
		expect(outgoing.pos.y).toBeLessThan(-18);
	});

	it("an excluded Warden physically meets the replacement before transferring the band", () => {
		const { s, ps: [w, replacement] } = scene(2);
		w!.isWarden = true; w!.slot = "W"; w!.pos = { x: 0, y: 2 };
		replacement!.slot = "P1"; replacement!.pos = { x: 0, y: 7 };
		const team = s.teams[w!.side]; team.bandHolder = w!.id; team.slots.W = w!.id; team.slots.P1 = replacement!.id;
		const sink = createEventSink();
		removeFromPitch(s, sink, w!, 120);
		expect(w!.pos).toEqual({ x: 0, y: 2 });
		expect(w!.onPitch).toBe(false);
		expect(replacement!.isWarden).toBe(false);
		expect(sink.events.filter(e => e.kind === "band")).toHaveLength(0);
		for (let i = 0; i < 300 && !replacement!.isWarden; i++) {
			rosterTick(s, sink, new Rng("band"), { onCrowding() {} });
			integrateMovement(s, 0.05); s.t += 0.05; s.elapsedSec += 0.05;
		}
		expect(replacement!.isWarden).toBe(true);
		expect(dist(w!.pos, replacement!.pos)).toBeLessThan(1.1);
		expect(w!.onPitch).toBe(false);
		expect(w!.slot).toBeNull();
	});
	it("enters from outside through the gate before becoming eligible", () => {
		const { s, ps: [p] } = scene();
		p!.onPitch = false; p!.pos = { x: 0, y: 19 };
		s.teams[p!.side].onPitch = []; s.teams[p!.side].gateBearing = 0;
		startGateTransition(s, p!, "entering");
		expect(p!.onPitch).toBe(false);
		for (let i = 0; i < 100 && p!.transition; i++) {
			const before = { ...p!.pos };
			integrateMovement(s, 0.05);
			expect(dist(before, p!.pos)).toBeLessThan(0.4);
			if (Math.hypot(p!.pos.x, p!.pos.y) >= 18) expect(p!.onPitch).toBe(false);
		}
		expect(p!.onPitch).toBe(true);
		expect(p!.transition).toBeUndefined();
		expect(s.teams[p!.side].onPitch).toContain(p!.id);
	});

	it("excluded actors walk out while remaining ineligible", () => {
		const { s, ps: [p] } = scene();
		p!.onPitch = false; p!.pos = { x: 0, y: 10 }; p!.excludedUntilT = 120;
		s.teams[p!.side].onPitch = []; s.teams[p!.side].gateBearing = 0;
		startGateTransition(s, p!, "leaving");
		for (let i = 0; i < 300 && p!.transition; i++) {
			const before = { ...p!.pos };
			integrateMovement(s, 0.05);
			expect(dist(before, p!.pos)).toBeLessThan(0.4);
			expect(p!.onPitch).toBe(false);
		}
		expect(Math.hypot(p!.pos.x, p!.pos.y)).toBeGreaterThan(18);
		expect(p!.transition).toBeUndefined();
	});

	it("a substitute on the old bench walks around the outside to the current gate", () => {
		const { s, ps: [p] } = scene();
		p!.onPitch = false; p!.pos = { x: 0, y: -19 };
		s.teams[p!.side].onPitch = []; s.teams[p!.side].gateBearing = 0;
		startGateTransition(s, p!, "entering");
		for (let i = 0; i < 800 && p!.transition; i++) {
			integrateMovement(s, 0.05);
			if (p!.pos.y < 17) expect(Math.hypot(p!.pos.x, p!.pos.y)).toBeGreaterThanOrEqual(18);
		}
		expect(p!.onPitch).toBe(true);
		expect(p!.transition).toBeUndefined();
	});

	it("sidesteps a stationary body in the direct path to a target", () => {
		const { s, ps: [a, b] } = scene(2);
		a!.pos = { x: -4, y: 10 }; a!.target = { x: 4, y: 10 };
		b!.pos = { x: 0, y: 10 }; b!.target = { x: 0, y: 10 };
		for (let i = 0; i < 300; i++) {
			integrateMovement(s, 0.05);
			expect(dist(a!.pos, b!.pos)).toBeGreaterThanOrEqual(0.65);
		}
		expect(dist(a!.pos, a!.target!)).toBeLessThan(0.4);
		expect(dist(b!.pos, b!.target!)).toBeLessThan(0.4);
	});
	it.each([0.05, 0.5])("routes around the Ring to a target on the opposite side at dt=%s", dt => {
		const { s, ps: [p] } = scene();
		p!.pos = { x: 0, y: 5 }; p!.target = { x: 0, y: -5 };
		for (let t = 0; t < 12; t += dt) {
			const before = { ...p!.pos };
			integrateMovement(s, dt);
			for (let f = 0; f <= 1; f += 0.02) expect(Math.hypot(before.x + (p!.pos.x-before.x)*f, before.y + (p!.pos.y-before.y)*f)).toBeGreaterThanOrEqual(3 - 1e-6);
		}
		expect(dist(p!.pos, p!.target!)).toBeLessThan(0.35);
	});

	it.each([0.05, 0.5])("keeps converging players separated at dt=%s", dt => {
		const { s, ps: [a, b] } = scene(2);
		a!.pos = { x: -3, y: 10 }; b!.pos = { x: 3, y: 10 };
		a!.target = { x: 0, y: 10 }; b!.target = { x: 0, y: 10 };
		for (let t = 0; t < 8; t += dt) {
			integrateMovement(s, dt);
			expect(dist(a!.pos, b!.pos)).toBeGreaterThanOrEqual(0.6 - 1e-6);
		}
	});

	it.each([0, 100])("ground-ball skill %s cannot reverse or exceed physical sprint speed", groundBall => {
		const { s, ps: [p] } = scene();
		p!.pos = { x: -10, y: 10 }; p!.target = { x: 10, y: 10 }; p!.mode = "ball";
		p!.attrs = { ...p!.attrs, groundBall };
		for (let i = 0; i < 60; i++) {
			integrateMovement(s, 0.05);
			expect(p!.vel.x).toBeGreaterThanOrEqual(0);
			expect(Math.hypot(p!.vel.x, p!.vel.y)).toBeLessThanOrEqual(vmaxOf(p!) + 0.01);
		}
	});

	it("moves through a stopped-clock procedure without accumulating playing time", () => {
		const { s, ps: [p] } = scene();
		p!.pos = { x: 0, y: 10 }; p!.target = { x: 5, y: 10 };
		const before = structuredClone(p!.line);
		integrateMovement(s, 0.5, { runningClock: false });
		expect(p!.pos.x).toBeGreaterThan(0);
		expect(p!.line.distanceM).toBeGreaterThan(0);
		expect(p!.line.secondsPlayed).toBe(before.secondsPlayed);
		expect(p!.line.zoneSec).toEqual(before.zoneSec);
		expect(p!.secsPlayedMatch).toBe(0);
	});

	it.each([0.05, 0.5])("brakes into a stationary target without persistent oscillation at dt=%s", dt => {
		const { s, ps: [p] } = scene();
		p!.pos = { x: -5, y: 10 }; p!.target = { x: 5, y: 10 };
		for (let t = 0; t < 10; t += dt) integrateMovement(s, dt);
		expect(dist(p!.pos, p!.target!)).toBeLessThan(0.35);
		expect(Math.hypot(p!.vel.x, p!.vel.y)).toBeLessThan(0.01);
		const settled = { ...p!.pos };
		integrateMovement(s, 2);
		expect(dist(p!.pos, settled)).toBeLessThan(0.01);
	});

	it.each([0.05, 0.5])("keeps a Warden outside the Collar while routing through the Ring at dt=%s", dt => {
		const { s, ps: [p] } = scene();
		p!.isWarden = true; p!.pos = { x: 0, y: 2.5 }; p!.target = { x: 0, y: -2.5 };
		for (let t = 0; t < 12; t += dt) {
			const before = { ...p!.pos };
			integrateMovement(s, dt);
			for (let f = 0; f <= 1; f += 0.02) expect(Math.hypot(before.x + (p!.pos.x-before.x)*f, before.y + (p!.pos.y-before.y)*f)).toBeGreaterThanOrEqual(s.rs.collarRadiusM - 1e-6);
		}
		expect(dist(p!.pos, p!.target!)).toBeLessThan(0.35);
	});

	it.each([0.05, 0.5])("two runners crossing at right angles pass without contact and both arrive at dt=%s", dt => {
		const { s, ps: [a, b] } = scene(2);
		a!.pos = { x: -4, y: 10 }; a!.target = { x: 4, y: 10 };
		b!.pos = { x: 0, y: 6 }; b!.target = { x: 0, y: 14 };
		for (let t = 0; t < 8; t += dt) {
			integrateMovement(s, dt);
			expect(dist(a!.pos, b!.pos)).toBeGreaterThanOrEqual(0.65 - 1e-6);
		}
		expect(dist(a!.pos, a!.target!)).toBeLessThan(0.4);
		expect(dist(b!.pos, b!.target!)).toBeLessThan(0.4);
	});

	it("a runner reads a body crossing his path before it is in his way", () => {
		// A stationary body 1.4 m to the side of the line is no obstacle; the same body walking onto the line is.
		const run = (crossing: boolean) => {
			const { s, ps: [a, b] } = scene(2);
			a!.pos = { x: -4, y: 10 }; a!.target = { x: 6, y: 10 };
			b!.pos = { x: 0.5, y: 11.4 }; b!.target = crossing ? { x: 0.5, y: 8.6 } : { x: 0.5, y: 11.4 };
			b!.vel = crossing ? { x: 0, y: -2 } : { x: 0, y: 0 };
			integrateMovement(s, 0.02);
			return a!.vel.y;
		};
		expect(run(false)).toBeCloseTo(0, 6);
		expect(run(true)).toBeGreaterThan(0);
	});

	it("a closer leads a moving man by a beat that shrinks with contact", () => {
		const { s, ps: [d] } = scene();
		d!.attrs = { ...d!.attrs, laneReading: centerOf("laneReading") };
		d!.pos = { x: 0, y: 6 };
		const far = leadPoint({ pos: { x: 0, y: 12 }, vel: { x: 2, y: 0 } }, d!);
		expect(far.x).toBeCloseTo(2 * CLOSE_LEAD_SEC, 9);
		expect(far.y).toBeCloseTo(12, 9);
		d!.pos = { x: 0, y: 12 };
		const touching = leadPoint({ pos: { x: 0, y: 12 }, vel: { x: 2, y: 0 } }, d!);
		expect(touching.x).toBeCloseTo(0, 9);
		expect(s.players.size).toBeGreaterThan(0);
	});

	it("brakes into the coping instead of hitting the clamp at sprint speed", () => {
		const { s, ps: [p] } = scene();
		p!.pos = { x: 0, y: 8 }; p!.target = { x: 0, y: 30 };
		const edge = s.rs.pitchRadiusM - COPING_MARGIN_M;
		const amax = 3 + 4 * p!.attrs.acceleration / 100;
		let worst = 0;
		let peak = 0;
		let arrival: number | null = null;
		let lastRadial = 0;
		for (let i = 0; i < 400; i++) {
			integrateMovement(s, 0.02);
			const r = Math.hypot(p!.pos.x, p!.pos.y);
			const radial = (p!.vel.x * p!.pos.x + p!.vel.y * p!.pos.y) / (r || 1);
			// Braking is a real deceleration, not a clamp: short of the line the radial speed falls by at most one tick of amax.
			if (r < edge - 1e-6) expect(radial).toBeGreaterThanOrEqual(lastRadial - amax * 0.02 - 1e-6);
			lastRadial = radial;
			peak = Math.max(peak, radial);
			if (arrival === null && r >= edge - 0.1) arrival = radial;
			worst = Math.max(worst, r);
		}
		expect(worst).toBeLessThanOrEqual(edge + 1e-6);
		expect(worst).toBeGreaterThan(edge - 0.35);
		// He sprinted on the way and walked into the line.
		expect(peak).toBeGreaterThan(4);
		expect(arrival).not.toBeNull();
		expect(arrival!).toBeLessThan(1.5);
	});

	it("an attacker whose formation point a teammate is standing on spreads along his arc", () => {
		const targetsWith = (p2At: "own" | "p1") => {
			const s = createMatchState(fixtureRequest(), resolveRuleset(), new Rng("spacing"));
			const home = s.teams.home;
			s.possession = { ...s.possession, side: "home" };
			const w = home.slots.W!;
			s.ball = { kind: "held", by: w, heldSinceT: 0, steps: 0, releaseUsed: false, action: null, actionEndT: null };
			const heading = home.rushing ? s.heading : home.holdHeading;
			const at = (slot: "P1" | "P2") => {
				const ft = home.attackCall.targets[slot];
				return vecOf({ r: ft.r, bearing: bearingFromOffset(ft.mode === "hold" ? heading : s.heading, s.dir, ft.offsetDeg) });
			};
			const p1 = s.players.get(home.slots.P1!)!;
			const p2 = s.players.get(home.slots.P2!)!;
			p1.pos = at("P1"); p1.vel = { x: 0, y: 0 };
			p2.pos = p2At === "own" ? at("P2") : at("P1"); p2.vel = { x: 0, y: 0 };
			p2.target = p2.pos;
			assignTargets(s);
			const r = home.attackCall.targets.P1.r;
			// The whole tolerance (15 deg) at the slot's own radius, or SPACING_M where the arc allows it.
			const chord = Math.min(SPACING_M, 2 * r * Math.sin((15 / 2) * Math.PI / 180));
			return { base: at("P1"), target: p1.target!, chord };
		};
		const alone = targetsWith("own");
		expect(dist(alone.base, alone.target)).toBeLessThan(1e-6);
		const crowded = targetsWith("p1");
		expect(dist(crowded.base, crowded.target)).toBeGreaterThanOrEqual(crowded.chord - 1e-6);
	});

	it("respects acceleration limits when accelerating, turning and braking without contact", () => {
		const { s, ps: [p] } = scene();
		p!.pos = { x: -5, y: 10 }; p!.target = { x: 5, y: 10 };
		const dt = 0.05;
		const limit = (3 + 4 * p!.attrs.acceleration / 100) * dt;
		for (let i = 0; i < 100; i++) {
			if (i === 30) p!.target = { x: -5, y: 8 };
			const before = { ...p!.vel };
			integrateMovement(s, dt);
			expect(dist(before, p!.vel)).toBeLessThanOrEqual(limit + 1e-9);
		}
	});

	it("a body held off its point by a neighbour settles beside it instead of hunting the tolerance edge", () => {
		// Two athletes whose points sit inside each other's yielding range. Before the
		// arrival was continuous the wanted speed stepped from nothing to a jog at the
		// tolerance edge, so the push held one exactly on the edge and every tick that
		// crossed it lurched him back in: a jolt every half second, for as long as the
		// pair stood there. On a floor where the points drift it is a reversal.
		const { s, ps: [a, b] } = scene(2);
		a!.pos = { x: 0.3, y: 9 }; a!.target = { x: 0, y: 9 };
		b!.pos = { x: 1.0, y: 9 }; b!.target = { x: 0.7, y: 9 };
		// A body standing on its point that lurches into motion in one tick is the step at the edge.
		let jolts = 0;
		const was = new Map<string, number>();
		for (let i = 0; i < 250; i++) {
			integrateMovement(s, 0.02);
			for (const p of [a!, b!]) {
				const sp = Math.hypot(p.vel.x, p.vel.y);
				if (i >= 100 && (was.get(p.id) ?? 1) < 0.03 && sp > 0.08) jolts += 1;
				was.set(p.id, sp);
			}
		}
		expect(jolts).toBe(0);
		for (const p of [a!, b!]) expect(Math.hypot(p.vel.x, p.vel.y)).toBeLessThan(0.03);
		for (const p of [a!, b!]) expect(dist(p.pos, p.target!)).toBeLessThan(0.6);
	});

	it("a point drifting at the Keep's rotation is walked with, not chased in surges", () => {
		// A formation point on the arc moves at the rotation (6 deg/s at 8 m is 0.84 m/s).
		// A wanted speed that is zero inside the tolerance and a jog outside it can only
		// follow that by stopping and lunging; a continuous one walks.
		const { s, ps: [a] } = scene(1);
		const at = (t: number) => vecOf({ r: 8.5, bearing: 6 * t });
		a!.pos = at(0);
		const speeds: number[] = [];
		for (let i = 0; i < 400; i++) {
			const t = i * 0.02;
			a!.target = at(t);
			integrateMovement(s, 0.02);
			if (t > 3) speeds.push(Math.hypot(a!.vel.x, a!.vel.y));
		}
		const rotation = (6 * Math.PI / 180) * 8.5;
		expect(Math.min(...speeds)).toBeGreaterThan(rotation * 0.7);
		expect(Math.max(...speeds)).toBeLessThan(rotation * 1.3);
	});
});
