import { describe, expect, it } from "vitest";
import { sampleTrajectory, trajectorySegment, sampleBall, windowPoint, canContactBall, constrainFlight, BALL_RADIUS } from "../src/engine/positional/ballMotion";
import { DT } from "../src/engine/positional/constants";
import { MatchLoop } from "../src/engine/positional/loop";
import { createEventSink, type EventSink } from "../src/engine/events";
import { freePass, stillShot } from "../src/engine/positional/restarts";
import type { MatchState, PlayerLive } from "../src/engine/positional/state";
import { createMatchState } from "../src/engine/positional/setup";
import { resolveRuleset } from "../src/engine/ruleset";
import { Rng } from "../src/rng/Rng";
import { fixtureRequest } from "./fixtures/teams";

interface Resolver {
	resolveBall(dt: number): void;
	spoutExit(): void;
	integrateBall(dt: number): void;
	hold(player: PlayerLive): void;
	overCoping(player: PlayerLive): void;
	releasePass(from: PlayerLive, to: PlayerLive, wall: null): void;
	releaseShot(from: PlayerLive): void;
}

describe("the ball in the air", () => {
	const makeState = () => createMatchState(fixtureRequest(), resolveRuleset(), new Rng("ball"));
	const resolver = (state: MatchState, seed = "resolver"): { loop: Resolver; sink: EventSink } => {
		const sink = createEventSink();
		return { loop: new MatchLoop(state, { sink, rng: new Rng(seed) }, "ball") as unknown as Resolver, sink };
	};
	/** Park everyone far from the play so only the placed players matter. */
	const clear = (s: MatchState) => {
		let i = 0;
		for (const p of s.players.values()) {
			p.pos = { x: 15 * Math.sin(i), y: 15 * Math.cos(i) };
			p.vel = { x: 0, y: 0 };
			i += 0.7;
		}
	};
	const place = (p: PlayerLive, x: number, y: number) => { p.pos = { x, y }; p.vel = { x: 0, y: 0 }; };
	/** Step the flight tick by tick without moving anyone, until it ends or `until` seconds pass. */
	const fly = (s: MatchState, loop: Resolver, until = 3) => {
		const end = s.t + until;
		while (s.ball.kind === "flight" && s.t < end) {
			s.t += DT;
			s.elapsedSec += DT;
			loop.resolveBall(DT);
		}
	};
	const home = (s: MatchState, i: number) => s.players.get(s.teams.home.onPitch[i]!)!;
	const away = (s: MatchState, i: number) => s.players.get(s.teams.away.onPitch[i]!)!;

	it("flies under gravity to the actual Window face, above the floor", () => {
		const to = windowPoint(0);
		expect(to).toEqual({ x: 0, y: 0.8 });
		const path = trajectorySegment({ x: 0, y: 12 }, to, 0, 0.8, 1.7, 1.5);
		const middle = sampleTrajectory([path], 0.4);
		expect(middle.height).toBeGreaterThan(2);
		expect(sampleTrajectory([path], 0.8).pos).toEqual(to);
		expect(sampleTrajectory([path], 0.8).height).toBeCloseTo(1.5);
		expect(sampleTrajectory([path], 0.8).velocity.z).toBeLessThan(0);
	});

	it("wall trajectories meet at the same position and height", () => {
		const wall = { x: 18, y: 0 };
		const a = trajectorySegment({ x: 12, y: 0 }, wall, 0, 0.5, 1.5, 0.5);
		const b = trajectorySegment(wall, { x: 12, y: 2 }, 0.5, 1.4, 0.5, 1.4);
		expect(sampleTrajectory([a], 0.5).pos).toEqual(sampleTrajectory([b], 0.5).pos);
		expect(sampleTrajectory([a], 0.5).height).toBe(sampleTrajectory([b], 0.5).height);
	});

	it("rejects remote, off-pitch, and unreachable airborne catches", () => {
		const s = makeState();
		const p = home(s, 0);
		p.pos = { x: 0, y: 5 };
		expect(canContactBall(p, { x: 0, y: 5.4 }, 1.5)).toBe(true);
		expect(canContactBall(p, { x: 0, y: 8 }, 1.5)).toBe(false);
		expect(canContactBall(p, p.pos, 6)).toBe(false);
		p.onPitch = false;
		expect(canContactBall(p, p.pos, 1.5)).toBe(false);
		p.onPitch = true;
		p.transition = "leaving";
		expect(canContactBall(p, p.pos, 1.5)).toBe(false);
	});

	it("keeps transit inside the drum and exits on the current opposite heading", () => {
		const s = makeState();
		s.heading = 45;
		s.ball = { kind: "transit", enteredT: 0, exitT: 1.5, entryHeading: 36, scoredBy: "home" };
		s.t = 1.5;
		const ball = sampleBall(s);
		expect(ball.visible).toBe(false);
		expect(Math.hypot(ball.pos!.x, ball.pos!.y)).toBeLessThanOrEqual(0.85 + 1e-9);
		expect(ball.pos!.x).toBeLessThan(0);
		expect(ball.pos!.y).toBeLessThan(0);
		resolver(s).loop.spoutExit();
		expect(sampleBall(s).pos).toEqual(ball.pos);
		expect(sampleBall(s).velocity.x).toBeLessThan(0);
	});

	it("a receiver on the line catches, and the ball comes to hand where it met him", () => {
		const s = makeState();
		clear(s);
		const from = home(s, 0);
		const to = home(s, 1);
		place(from, 0, 5);
		place(to, 0, 10);
		const { loop, sink } = resolver(s);
		loop.hold(from);
		loop.releasePass(from, to, null);
		fly(s, loop);
		expect(s.ball.kind).toBe("held");
		if (s.ball.kind !== "held") return;
		expect(s.ball.by).toBe(to.id);
		expect(Math.hypot(s.ball.gather!.from.x - to.pos.x, s.ball.gather!.from.y - to.pos.y)).toBeLessThan(1.1);
		expect(sink.events.some((e) => e.kind === "pass" && e.complete)).toBe(true);
		expect(sink.events.some((e) => e.kind === "catch")).toBe(true);
	});

	it("a receiver who is not there never catches: the pass ends incomplete on the floor", () => {
		const s = makeState();
		clear(s);
		const from = home(s, 0);
		const to = home(s, 1);
		place(from, 0, 5);
		place(to, 0, 10);
		const { loop, sink } = resolver(s);
		loop.hold(from);
		loop.releasePass(from, to, null);
		place(to, 12, -8);
		fly(s, loop);
		expect(s.ball.kind).toBe("ground");
		expect(sink.events.some((e) => e.kind === "pass" && !e.complete)).toBe(true);
		expect(sink.events.some((e) => e.kind === "catch")).toBe(false);
	});

	it("a defender in the lane with time to react gets a hand on the ball; one the ball passes at once does not", () => {
		const s = makeState();
		clear(s);
		const from = home(s, 0);
		const to = home(s, 1);
		const late = away(s, 0);
		const early = away(s, 1);
		place(from, 0, 2);
		place(to, 0, 16);
		place(late, 0.2, 12);
		place(early, 0.2, 3.2);
		const path = trajectorySegment({ x: 0, y: 2 }, { x: 0, y: 16 }, 0, 14 / 12, 1.5, 1.5, 0);
		s.ball = { kind: "flight", purpose: "pass", by: from.id, side: "home", from: path.from, to: path.to, releaseT: 0, arriveT: path.endT, intended: to.id, copingBearing: null,
			trajectory: [path], hands: { [to.id]: 0, [late.id]: 0.35, [early.id]: 0.35 }, resolution: { kind: "pass", receiver: to.id, distanceM: 14 } };
		const { loop } = resolver(s);
		fly(s, loop, 0.95);
		// A hand that reaches the ball misses, knocks it loose or takes it; only the first leaves the pass in the air.
		const stillThePass = s.ball.kind === "flight" && s.ball.resolution.kind === "pass";
		const touched = s.ball.kind === "flight" ? (s.ball.contacts ?? []) : [];
		expect(!stillThePass || touched.some((c) => c.by === late.id)).toBe(true);
		expect(touched.some((c) => c.by === early.id)).toBe(false);
	});

	it("clips a low pass on the solid Keep at its exterior, then rebounds from contact", () => {
		const s = makeState();
		clear(s);
		const from = home(s, 0);
		const to = home(s, 1);
		place(from, 0, 5);
		place(to, 0, -5);
		const path = trajectorySegment({ x: 0, y: 5 }, { x: 0, y: -5 }, 0, 10 / 12, 1.5, 1.5, 0);
		s.ball = { kind: "flight", purpose: "pass", by: from.id, side: "home", from: path.from, to: path.to, releaseT: 0, arriveT: path.endT, intended: to.id, copingBearing: null,
			trajectory: [path], hands: { [to.id]: 0 }, resolution: { kind: "pass", receiver: to.id, distanceM: 10 } };
		constrainFlight(s);
		if (s.ball.kind !== "flight") throw new Error("expected flight");
		expect(s.ball.contactSurface).toBe("drum");
		expect(Math.hypot(s.ball.to.x, s.ball.to.y)).toBeCloseTo(0.8 + BALL_RADIUS);
		const arrive = s.ball.arriveT;
		const { loop } = resolver(s);
		while (s.t < arrive - 1e-9) { s.t += DT; loop.resolveBall(DT); }
		expect(s.ball.kind).toBe("flight");
		if (s.ball.kind !== "flight") return;
		expect(s.ball.resolution.kind).toBe("loose");
		expect(sampleBall(s).velocity.y).toBeGreaterThan(0);
	});

	it("a lobbed pass clears the Keep over its roof", () => {
		const s = makeState();
		clear(s);
		const from = home(s, 0);
		const to = home(s, 1);
		place(from, 0, 5);
		place(to, 0, -5);
		const { loop } = resolver(s);
		loop.hold(from);
		loop.releasePass(from, to, null);
		if (s.ball.kind !== "flight") throw new Error("expected flight");
		expect(s.ball.contactSurface).toBeUndefined();
		expect(sampleTrajectory(s.ball.trajectory!, s.ball.arriveT / 2).height).toBeGreaterThan(2.2);
	});

	it("rolls an outgoing Spout ball clear without bouncing it back into the drum", () => {
		const s = makeState();
		s.ball = { kind: "ground", pos: { x: 0, y: 0.85 }, vel: { x: 0, y: 1.5 }, lastTouch: "", lastTouchSide: "home", sinceT: 0, fromSpout: "home", decel: 0.32, origin: "spout" };
		resolver(s).loop.integrateBall(0.01);
		expect(sampleBall(s).pos!.y).toBeGreaterThan(0.85);
		expect(sampleBall(s).velocity.y).toBeGreaterThan(0);
	});

	it("gathers a ground pickup continuously into the hands before the next decision", () => {
		const s = makeState();
		const p = home(s, 0);
		p.pos = { x: 0, y: 5.4 };
		s.ball = { kind: "ground", pos: { x: 0, y: 5 }, vel: { x: 0, y: 0 }, lastTouch: "", lastTouchSide: "home", sinceT: 0, fromSpout: null, decel: 1, origin: "loose" };
		resolver(s).loop.hold(p);
		expect(sampleBall(s).pos).toEqual({ x: 0, y: 5 });
		expect(sampleBall(s).height).toBe(BALL_RADIUS);
		s.t = 0.125;
		expect(sampleBall(s).height).toBeGreaterThan(BALL_RADIUS);
		expect(sampleBall(s).height).toBeLessThan(1.7);
		s.t = 0.25;
		expect(sampleBall(s).pos).toEqual(p.pos);
		expect(sampleBall(s).height).toBe(1.7);
		expect(p.reactUntilT).toBeGreaterThanOrEqual(0.25);
	});

	it.each(["freePass", "stillShot"])("%s setup preserves the current ball point and height", (procedure) => {
		const s = makeState();
		s.ball = { kind: "ground", pos: { x: 4, y: 5 }, vel: { x: 0, y: 0 }, lastTouch: "", lastTouchSide: "home", sinceT: 0, fromSpout: null, decel: 1, origin: "loose" };
		const before = sampleBall(s);
		if (procedure === "freePass") freePass(s, createEventSink(), "home", { x: 0, y: 9 }, null);
		else stillShot(s, createEventSink(), new Rng("still"), "home", "major");
		expect(sampleBall(s).pos).toEqual(before.pos);
		expect(sampleBall(s).height).toBe(before.height);
	});

	it("returns an out ball at the actual crossing bearing instead of the passer's bearing", () => {
		const s = makeState();
		const passer = home(s, 0);
		passer.pos = { x: 0, y: 10 };
		s.ball = { kind: "ground", pos: { x: 18, y: 0 }, vel: { x: 1, y: 0 }, lastTouch: passer.id, lastTouchSide: "home", sinceT: 0, fromSpout: null, decel: 1, origin: "loose" };
		resolver(s).loop.overCoping(passer);
		expect(s.stoppage!.ballTo!.x).toBeCloseTo(s.rs.vergeRadiusM);
		expect(s.stoppage!.ballTo!.y).toBeCloseTo(0);
	});

	it("a pass over the coping is dead: a free pass to the other side at the crossing bearing", () => {
		const s = makeState();
		clear(s);
		const passer = home(s, 0);
		place(passer, 0, 10);
		const from = { x: 0, y: 10 };
		const to = { x: 0, y: 19 };
		s.ball = { kind: "flight", purpose: "pass", by: passer.id, side: "home", from, to, releaseT: 0, arriveT: 0.75, intended: home(s, 1).id, copingBearing: null,
			trajectory: [trajectorySegment(from, to, 0, 0.75, 1.6, 1.6, 0)], resolution: { kind: "pass", receiver: home(s, 1).id, distanceM: 9 } };
		constrainFlight(s);
		if (s.ball.kind !== "flight") throw new Error("expected flight");
		expect(s.ball.contactSurface).toBe("coping");
		expect(s.ball.overCoping).toBe(true);
		const { loop, sink } = resolver(s);
		fly(s, loop);
		expect(s.stoppage?.kind).toBe("freePass");
		expect(s.stoppage?.side).toBe("away");
		expect(sink.events.some((e) => e.kind === "turnover" && e.cause === "coping_out")).toBe(true);
	});

	it("a shot from behind the Keep cannot pass through its solid back", () => {
		const s = makeState();
		clear(s);
		const shooter = home(s, 0);
		s.heading = 0;
		s.omega = 0;
		const from = { x: 0, y: -8 };
		const to = windowPoint(0, BALL_RADIUS);
		s.ball = { kind: "flight", purpose: "shot", by: shooter.id, side: "home", from, to, releaseT: 0, arriveT: 0.6, intended: null, copingBearing: null,
			trajectory: [trajectorySegment(from, to, 0, 0.6)],
			resolution: { kind: "shot", attempt: { shooter: shooter.id, side: "home", releaseRadiusM: 8, offsetDeg: 180, value: 1, assist: null, wall: false }, blocker: null, deflected: false, tipped: false } };
		constrainFlight(s);
		expect(s.ball.kind === "flight" && s.ball.to.y).toBeCloseTo(-0.89);
		const { loop, sink } = resolver(s);
		fly(s, loop);
		expect(s.score).toEqual([0, 0]);
		expect(sink.events.some((e) => e.kind === "shot" && e.outcome === "miss_wide")).toBe(true);
	});

	it("judges the Window where it is at the crossing, not where the shooter aimed", () => {
		const shoot = (heading: number) => {
			const s = makeState();
			clear(s);
			const shooter = home(s, 0);
			s.heading = heading;
			s.omega = 0;
			s.keepStopped = true;
			const from = { x: 0, y: 8 };
			const to = windowPoint(0, BALL_RADIUS);
			s.ball = { kind: "flight", purpose: "shot", by: shooter.id, side: "home", from, to, releaseT: 0, arriveT: 0.6, intended: null, copingBearing: null,
				trajectory: [trajectorySegment(from, to, 0, 0.6, 1.7, 1.5)],
				resolution: { kind: "shot", attempt: { shooter: shooter.id, side: "home", releaseRadiusM: 8, offsetDeg: 0, value: 1, assist: null, wall: false }, blocker: null, deflected: false, tipped: false } };
			constrainFlight(s);
			const { loop, sink } = resolver(s);
			fly(s, loop);
			return { s, sink };
		};
		expect(shoot(0).s.score).toEqual([1, 0]);
		expect(shoot(0).sink.events.some((e) => e.kind === "score")).toBe(true);
		expect(shoot(90).s.score).toEqual([0, 0]);
	});

	it("a shot that arrives below the sill is short, not wide", () => {
		const s = makeState();
		clear(s);
		const shooter = home(s, 0);
		s.heading = 0;
		s.omega = 0;
		const from = { x: 0, y: 8 };
		const to = windowPoint(0, BALL_RADIUS);
		s.ball = { kind: "flight", purpose: "shot", by: shooter.id, side: "home", from, to, releaseT: 0, arriveT: 0.6, intended: null, copingBearing: null,
			trajectory: [trajectorySegment(from, to, 0, 0.6, 1.7, 0.9)],
			resolution: { kind: "shot", attempt: { shooter: shooter.id, side: "home", releaseRadiusM: 8, offsetDeg: 0, value: 1, assist: null, wall: false }, blocker: null, deflected: false, tipped: false } };
		constrainFlight(s);
		const { loop, sink } = resolver(s);
		fly(s, loop);
		expect(sink.events.some((e) => e.kind === "shot" && e.outcome === "miss_short")).toBe(true);
	});

	it("a descending ball hits the solid roof and rebounds upward from that height", () => {
		const s = makeState();
		clear(s);
		const from = { x: 0, y: 1.2 };
		const to = { x: 0, y: 0 };
		s.ball = { kind: "flight", purpose: "pass", by: home(s, 0).id, side: "home", from, to, releaseT: 0, arriveT: 0.8, intended: home(s, 1).id, copingBearing: null,
			trajectory: [trajectorySegment(from, to, 0, 0.8, 3, BALL_RADIUS)], resolution: { kind: "pass", receiver: home(s, 1).id, distanceM: 1.2 } };
		constrainFlight(s);
		if (s.ball.kind !== "flight") throw new Error("expected flight");
		expect(s.ball.contactSurface).toBe("roof");
		const arrive = s.ball.arriveT;
		const { loop } = resolver(s);
		while (s.t < arrive - 1e-9) { s.t += DT; loop.resolveBall(DT); }
		expect(s.ball.kind).toBe("flight");
		expect(sampleBall(s).height).toBeCloseTo(2 + BALL_RADIUS, 1);
		expect(sampleBall(s).velocity.z).toBeGreaterThan(0);
	});

	it("does not render an official's dead-ball transfer through the solid Keep", () => {
		const s = makeState();
		s.ball = { kind: "ground", pos: { x: 0, y: -9 }, vel: { x: 0, y: 0 }, lastTouch: "", lastTouchSide: "home", sinceT: 0, fromSpout: null, decel: 1, origin: "loose" };
		freePass(s, createEventSink(), "home", { x: 0, y: 9 }, null);
		expect(sampleBall(s).visible).toBe(false);
	});

	it("a set Warden on the line gets a hand to a jab; one off the line never touches it", () => {
		const attempt = (wardenX: number, seed: string) => {
			const s = makeState();
			clear(s);
			const shooter = home(s, 0);
			const warden = s.players.get(s.teams.away.bandHolder!)!;
			s.heading = 0;
			s.omega = 0;
			s.keepStopped = true;
			place(shooter, 0, 5);
			place(warden, wardenX, 2.2);
			const { loop, sink } = resolver(s, seed);
			loop.hold(shooter);
			loop.releaseShot(shooter);
			const hands = s.ball.kind === "flight" ? s.ball.hands ?? {} : {};
			expect(warden.id in hands).toBe(true);
			fly(s, loop);
			return sink.events;
		};
		let touched = 0;
		for (const seed of ["a", "b", "c", "d", "e", "f"]) {
			const events = attempt(0, seed);
			if (events.some((e) => (e.kind === "shot" && e.outcome === "blocked_warden") || (e.kind === "score" && (e.tipped || e.deflected)))) touched += 1;
		}
		expect(touched).toBeGreaterThan(0);
		for (const seed of ["a", "b", "c"]) {
			const events = attempt(2.5, seed);
			expect(events.some((e) => e.kind === "shot" && e.outcome === "blocked_warden")).toBe(false);
		}
	});

	it("a blocked shot that goes in is one point to the attack, deflected (4.4, B.2)", () => {
		const s = makeState();
		clear(s);
		const shooter = home(s, 0);
		const warden = away(s, 0);
		s.heading = 0;
		s.omega = 0;
		s.keepStopped = true;
		const from = { x: 0, y: 2.5 };
		const to = windowPoint(0, BALL_RADIUS);
		s.ball = { kind: "flight", purpose: "rebound", by: warden.id, side: "away", from, to, releaseT: 0, arriveT: 0.2, intended: null, copingBearing: null,
			trajectory: [trajectorySegment(from, to, 0, 0.2, 1.5, 1.5)],
			resolution: { kind: "loose", origin: "block", shot: { attempt: { shooter: shooter.id, side: "home", releaseRadiusM: 10, offsetDeg: 0, value: 2, assist: null, wall: false }, outcome: "blocked_warden", blocker: warden.id } } };
		constrainFlight(s);
		const { loop, sink } = resolver(s);
		fly(s, loop);
		expect(s.score).toEqual([1, 0]);
		const score = sink.events.find((e) => e.kind === "score");
		expect(score && score.kind === "score" && score.deflected && score.points === 1).toBe(true);
	});

	it("a tipped shot that goes in keeps its value (B.1)", () => {
		const s = makeState();
		clear(s);
		const shooter = home(s, 0);
		s.heading = 0;
		s.omega = 0;
		s.keepStopped = true;
		const from = { x: 0, y: 10 };
		const to = windowPoint(0, BALL_RADIUS);
		s.ball = { kind: "flight", purpose: "shot", by: shooter.id, side: "home", from, to, releaseT: 0, arriveT: 0.7, intended: null, copingBearing: null,
			trajectory: [trajectorySegment(from, to, 0, 0.7, 1.7, 1.5)],
			resolution: { kind: "shot", attempt: { shooter: shooter.id, side: "home", releaseRadiusM: 10, offsetDeg: 0, value: 2, assist: null, wall: false }, blocker: null, deflected: false, tipped: true } };
		constrainFlight(s);
		const { loop, sink } = resolver(s);
		fly(s, loop);
		expect(s.score).toEqual([2, 0]);
		const score = sink.events.find((e) => e.kind === "score");
		expect(score && score.kind === "score" && score.tipped === true && score.points === 2).toBe(true);
	});
});
