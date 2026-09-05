import { describe, expect, it, vi } from "vitest";
import * as passActions from "../src/engine/positional/actions/pass";
import { sampleTrajectory, trajectorySegment, sampleBall, windowPoint, canContactBall, canEnterWindow, constrainFlight, BALL_RADIUS } from "../src/engine/positional/ballMotion";
import { MatchLoop } from "../src/engine/positional/loop";
import { createEventSink } from "../src/engine/events";
import { freePass, stillShot } from "../src/engine/positional/restarts";
import type { MatchState, PlayerLive } from "../src/engine/positional/state";
import { createMatchState } from "../src/engine/positional/setup";
import { resolveRuleset } from "../src/engine/ruleset";
import { Rng } from "../src/rng/Rng";
import { fixtureRequest } from "./fixtures/teams";

describe("renderable ball physics", () => {
	const makeState = () => createMatchState(fixtureRequest(), resolveRuleset(), new Rng("ball"));
	const resolver = (state: MatchState) => new MatchLoop(state, { sink: createEventSink(), rng: new Rng("resolver") }, "ball") as unknown as { resolveArrival(): void; resolveBall(dt: number): void; resolveAdvantage(): void; spoutExit(): void; integrateBall(dt: number): void; hold(player: PlayerLive): void; overCoping(player: PlayerLive): void; releasePass(from: PlayerLive, to: PlayerLive, wall: null): void };
	const passTo = (s: MatchState) => {
		const by = s.teams.home.onPitch[0]!;
		const receiver = s.teams.home.onPitch[1]!;
		s.ball = { kind: "flight", by, side: "home", purpose: "pass", from: { x: 0, y: 5 }, to: { x: 0, y: 9 }, releaseT: 0, arriveT: 0.5, intended: receiver, copingBearing: null,
			trajectory: [trajectorySegment({ x: 0, y: 5 }, { x: 0, y: 9 }, 0, 0.5)], resolution: { kind: "catch", receiver } };
		s.t = 0.5;
		return s.players.get(receiver)!;
	};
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
		const s = createMatchState(fixtureRequest(), resolveRuleset(), new Rng("ball"));
		const p = s.players.get(s.teams.home.onPitch[0]!)!;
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
		const s = createMatchState(fixtureRequest(), resolveRuleset(), new Rng("ball"));
		s.heading = 45;
		s.ball = { kind: "transit", enteredT: 0, exitT: 1.5, entryHeading: 36, scoredBy: "home" };
		s.t = 1.5;
		const ball = sampleBall(s);
		expect(ball.visible).toBe(false);
		expect(Math.hypot(ball.pos!.x, ball.pos!.y)).toBeLessThanOrEqual(0.85 + 1e-9);
		expect(ball.pos!.x).toBeLessThan(0);
		expect(ball.pos!.y).toBeLessThan(0);
		resolver(s).spoutExit();
		expect(sampleBall(s).pos).toEqual(ball.pos);
		expect(sampleBall(s).velocity.x).toBeLessThan(0);
	});

	it("an unreachable catch continues continuously into a loose flight", () => {
		const s = makeState();
		const receiver = passTo(s);
		receiver.pos = { x: 0, y: 14 };
		const before = sampleBall(s);
		resolver(s).resolveArrival();
		expect(s.ball.kind).toBe("flight");
		expect(sampleBall(s).pos).toEqual(before.pos);
		expect(sampleBall(s).height).toBeCloseTo(before.height);
	});

	it("a nearby receiver catches but an off-pitch interceptor cannot take possession", () => {
		const s = makeState();
		const receiver = passTo(s);
		receiver.pos = { x: 0, y: 9.3 };
		const contact = sampleBall(s);
		resolver(s).resolveArrival();
		expect(s.ball.kind).toBe("held");
		expect(sampleBall(s).pos).toEqual(contact.pos);
		expect(sampleBall(s).height).toBe(contact.height);
		passTo(s);
		const defender = s.players.get(s.teams.away.onPitch[0]!)!;
		defender.pos = { x: 0, y: 9 };
		defender.onPitch = false;
		if (s.ball.kind === "flight") s.ball.resolution = { kind: "intercept", by: defender.id };
		resolver(s).resolveArrival();
		expect(s.ball.kind).toBe("flight");
	});

	it("clips a pass through the solid Keep at its exterior, then rebounds from contact", () => {
		const s = makeState();
		passTo(s);
		if (s.ball.kind !== "flight") throw new Error("expected flight");
		s.ball.to = { x: 0, y: -5 };
		s.ball.trajectory = [trajectorySegment(s.ball.from, s.ball.to, 0, 0.3)];
		s.ball.arriveT = 0.3;
		constrainFlight(s);
		expect(s.ball.resolution.kind).toBe("surface");
		expect(s.ball.to.y).toBeCloseTo(0.8 + BALL_RADIUS);
		s.t = s.ball.arriveT;
		const before = sampleBall(s);
		resolver(s).resolveArrival();
		expect(sampleBall(s).pos).toEqual(before.pos);
		expect(sampleBall(s).velocity.y).toBeGreaterThan(0);
	});

	it("rolls an outgoing Spout ball clear without bouncing it back into the drum", () => {
		const s = makeState();
		s.ball = { kind: "ground", pos: { x: 0, y: 0.85 }, vel: { x: 0, y: 1.5 }, lastTouch: "", lastTouchSide: "home", sinceT: 0, fromSpout: "home", decel: 0.32, origin: "spout" };
		resolver(s).integrateBall(0.01);
		expect(sampleBall(s).pos!.y).toBeGreaterThan(0.85);
		expect(sampleBall(s).velocity.y).toBeGreaterThan(0);
	});

	it("gathers a ground pickup continuously into the hands before the next decision", () => {
		const s = makeState();
		const p = s.players.get(s.teams.home.onPitch[0]!)!;
		p.pos = { x: 0, y: 5.4 };
		s.ball = { kind: "ground", pos: { x: 0, y: 5 }, vel: { x: 0, y: 0 }, lastTouch: "", lastTouchSide: "home", sinceT: 0, fromSpout: null, decel: 1, origin: "loose" };
		resolver(s).hold(p);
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
		const passer = s.players.get(s.teams.home.onPitch[0]!)!;
		passer.pos = { x: 0, y: 10 };
		s.ball = { kind: "ground", pos: { x: 18, y: 0 }, vel: { x: 1, y: 0 }, lastTouch: passer.id, lastTouchSide: "home", sinceT: 0, fromSpout: null, decel: 1, origin: "loose" };
		resolver(s).overCoping(passer);
		expect(s.stoppage!.ballTo!.x).toBeCloseTo(s.rs.vergeRadiusM);
		expect(s.stoppage!.ballTo!.y).toBeCloseTo(0);
	});

	it("a sampled score from behind the Keep cannot pass through its solid back", () => {
		const s = makeState();
		const by = s.teams.home.onPitch[0]!;
		s.heading = 0;
		s.omega = 0;
		const from = { x: 0, y: -8 };
		const to = windowPoint(0, BALL_RADIUS);
		s.ball = { kind: "flight", purpose: "shot", by, side: "home", from, to, releaseT: 0, arriveT: 0.6, intended: null, copingBearing: null,
			trajectory: [trajectorySegment(from, to, 0, 0.6)],
			resolution: { kind: "shot", outcome: "score", blocker: null, deflected: false, tipped: false, releaseRadiusM: 8, offsetDeg: 180, value: 1, assist: null, wall: false, overCoping: false, landing: from } };
		expect(canEnterWindow(s, s.ball)).toBe(false);
		constrainFlight(s);
		expect(s.ball.to.y).toBeCloseTo(-0.89);
		s.t = s.ball.arriveT;
		resolver(s).resolveArrival();
		expect(s.score).toEqual([0, 0]);
	});

	it("checks whole-ball height and frontal clearance at the actual Window", () => {
		const s = makeState();
		passTo(s);
		if (s.ball.kind !== "flight") throw new Error("expected flight");
		s.ball.from = { x: 0, y: 8 };
		s.ball.to = windowPoint(0, BALL_RADIUS);
		s.ball.trajectory = [trajectorySegment(s.ball.from, s.ball.to, 0, 0.6, 1.7, 1.5)];
		expect(canEnterWindow(s, s.ball, 0)).toBe(true);
		expect(canEnterWindow(s, s.ball, 90)).toBe(false);
		s.ball.trajectory = [trajectorySegment(s.ball.from, s.ball.to, 0, 0.6, 1.7, 1.2)];
		expect(canEnterWindow(s, s.ball, 0)).toBe(false);
		s.ball.to = { x: 0, y: 3 };
		s.ball.trajectory = [trajectorySegment(s.ball.from, s.ball.to, 0, 0.6, 1.7, 1.5)];
		expect(canEnterWindow(s, s.ball, 0)).toBe(false);
	});

	it("sampled out passes actually reach the coping before the restart", () => {
		const s = makeState();
		const from = s.players.get(s.teams.home.onPitch[0]!)!;
		const to = s.players.get(s.teams.home.onPitch[1]!)!;
		from.pos = { x: 0, y: 5 };
		to.pos = { x: 0, y: 12 };
		resolver(s).hold(from);
		const sample = vi.spyOn(passActions, "samplePass").mockReturnValue({ kind: "copingOut" });
		try { resolver(s).releasePass(from, to, null); } finally { sample.mockRestore(); }
		if (s.ball.kind !== "flight") throw new Error("expected flight");
		expect(Math.hypot(s.ball.to.x, s.ball.to.y)).toBeCloseTo(s.rs.pitchRadiusM - BALL_RADIUS);
		s.t = s.ball.arriveT;
		expect(sampleBall(s).height - BALL_RADIUS).toBeGreaterThan(0.9);
		resolver(s).resolveArrival();
		expect(s.stoppage?.kind).toBe("freePass");
	});

	it("a high pass clears the Keep without hitting an invisible infinite wall", () => {
		const s = makeState();
		passTo(s);
		if (s.ball.kind !== "flight") throw new Error("expected flight");
		s.ball.from = { x: 0, y: 5 };
		s.ball.to = { x: 0, y: -5 };
		s.ball.arriveT = 1.4;
		s.ball.trajectory = [trajectorySegment(s.ball.from, s.ball.to, 0, 1.4, 1.7, 1.7)];
		constrainFlight(s);
		expect(s.ball.resolution.kind).toBe("catch");
		expect(s.ball.to.y).toBe(-5);
	});

	it("a descending ball hits the solid roof and rebounds upward from that height", () => {
		const s = makeState();
		passTo(s);
		if (s.ball.kind !== "flight") throw new Error("expected flight");
		s.ball.from = { x: 0, y: 1.2 };
		s.ball.to = { x: 0, y: 0 };
		s.ball.arriveT = 0.8;
		s.ball.trajectory = [trajectorySegment(s.ball.from, s.ball.to, 0, 0.8, 3, BALL_RADIUS)];
		constrainFlight(s);
		expect(s.ball.contactSurface).toBe("roof");
		s.t = s.ball.arriveT;
		const before = sampleBall(s);
		expect(before.height).toBeCloseTo(2 + BALL_RADIUS);
		resolver(s).resolveArrival();
		expect(sampleBall(s).pos).toEqual(before.pos);
		expect(sampleBall(s).height).toBeCloseTo(before.height);
		expect(sampleBall(s).velocity.z).toBeGreaterThan(0);
	});

	it("does not render an official's dead-ball transfer through the solid Keep", () => {
		const s = makeState();
		s.ball = { kind: "ground", pos: { x: 0, y: -9 }, vel: { x: 0, y: 0 }, lastTouch: "", lastTouchSide: "home", sinceT: 0, fromSpout: null, decel: 1, origin: "loose" };
		freePass(s, createEventSink(), "home", { x: 0, y: 9 }, null);
		expect(sampleBall(s).visible).toBe(false);
	});

	it.each([true, false])("deflected score requires the defender at the real contact instant (reachable=%s)", (reachable) => {
		const s = makeState();
		const by = s.teams.home.onPitch[0]!;
		const defender = s.players.get(s.teams.away.onPitch[0]!)!;
		defender.pos = reachable ? { x: 0, y: 2 } : { x: 4, y: 4 };
		const from = { x: 0, y: 8 };
		const contact = { x: 0, y: 2 };
		const to = windowPoint(0, BALL_RADIUS);
		s.heading = 0;
		s.ball = { kind: "flight", purpose: "shot", by, side: "home", from, to, releaseT: 0, arriveT: 0.55, intended: null, copingBearing: null,
			touch: { by: defender.id, atT: 0.4, resolved: false },
			trajectory: [trajectorySegment(from, contact, 0, 0.4, 1.7, 1.5), trajectorySegment(contact, to, 0.4, 0.55, 1.5, 1.5)],
			resolution: { kind: "shot", outcome: "score", blocker: null, deflected: true, tipped: false, releaseRadiusM: 8, offsetDeg: 0, value: 1, assist: null, wall: false, overCoping: false, landing: from } };
		s.t = 0.4;
		const loop = resolver(s);
		loop.resolveBall(0.1);
		expect(s.score).toEqual([0, 0]);
		if (reachable) {
			expect(s.ball.kind === "flight" && s.ball.touch?.resolved).toBe(true);
			s.advantage = { side: "home", sinceT: 0, offender: defender.id, victim: by, type: "holding", inCone: true };
			s.t = 0.55;
			loop.resolveBall(0.15);
			expect(s.score).toEqual([1, 0]);
			expect(s.advantage).toBeNull();
			loop.resolveAdvantage();
			expect(s.ball.kind).toBe("transit");
		} else {
			expect(s.ball.kind === "flight" && s.ball.purpose).toBe("rebound");
			expect(sampleBall(s).pos).toEqual(contact);
		}
	});
});
