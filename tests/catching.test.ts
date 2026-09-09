/**
 * The catch, read off the hands: the posture, the price, the grade, the instant,
 * the gather and the ball nobody threw.
 */
import { describe, expect, it } from "vitest";
import { centerOf } from "../src/attributes/centers";
import { makeComposites } from "../src/attributes/composites";
import { deriveAttributes } from "../src/attributes/derive";
import { createEventSink, type EventSink } from "../src/engine/events";
import { blindness, catchPosture, catchTraffic } from "../src/engine/physics/catch";
import { catchQuality, gradeCatch } from "../src/engine/physics/execution";
import { launchRebound, sampleGather } from "../src/engine/positional/ballMotion";
import { BALL_GATHER_SECONDS, CATCH_BOBBLE_GATHER, CATCH_BOBBLE_POP, CATCH_TWO_HAND, DT, MARKED_RANGE } from "../src/engine/positional/constants";
import { MatchLoop } from "../src/engine/positional/loop";
import { createMatchState } from "../src/engine/positional/setup";
import type { MatchState, PlayerLive } from "../src/engine/positional/state";
import { resolveRuleset } from "../src/engine/ruleset";
import { Rng } from "../src/rng/Rng";
import { fixtureRequest } from "./fixtures/teams";

const centred = () => {
	const a = deriveAttributes(makeComposites(50));
	for (const key of Object.keys(a) as (keyof typeof a)[]) a[key] = centerOf(key);
	return a;
};
const reach = { radiusM: 1, heightM: 2.4 };
const still = { pos: { x: 0, y: 0 }, vel: { x: 0, y: 0 } };
const running = { pos: { x: 0, y: 0 }, vel: { x: 0, y: 5 } };
const ball = (pos: { x: number; y: number }, velocity: { x: number; y: number; z: number }, height = 1.5) => ({ pos, height, velocity });

describe("the posture", () => {
	it("extension is where on the reach the ball is: nothing at the body, one at the fingertips", () => {
		expect(catchPosture({ receiver: still, ball: ball({ x: 0, y: 0.05 }, { x: 0, y: -10, z: 0 }), reach, markers: [] }).extension).toBeCloseTo(0.05, 6);
		expect(catchPosture({ receiver: still, ball: ball({ x: 1, y: 0 }, { x: 0, y: -10, z: 0 }), reach, markers: [] }).extension).toBeCloseTo(1, 6);
		expect(catchPosture({ receiver: still, ball: ball({ x: 3, y: 0 }, { x: 0, y: -10, z: 0 }), reach, markers: [] }).extension).toBe(1);
	});
	it("two hands to a ball at the chest, one to a ball at the stretch or wide of the shoulders", () => {
		expect(catchPosture({ receiver: still, ball: ball({ x: 0, y: 0.2 }, { x: 0, y: -10, z: 0 }), reach, markers: [] }).hands).toBe(2);
		expect(catchPosture({ receiver: still, ball: ball({ x: 0, y: CATCH_TWO_HAND + 0.2 }, { x: 0, y: -10, z: 0 }), reach, markers: [] }).hands).toBe(1);
		expect(catchPosture({ receiver: still, ball: ball({ x: 0.5, y: 0.1 }, { x: 0, y: -10, z: 0 }), reach, markers: [] }).hands).toBe(1);
	});
	it("a standing receiver faces the ball and is never blind; a runner is blind to a ball from behind him", () => {
		expect(catchPosture({ receiver: still, ball: ball({ x: 0, y: -0.2 }, { x: 0, y: 10, z: 0 }), reach, markers: [] }).blind).toBe(0);
		// Running +y, the ball travelling +y arrives over his shoulder.
		expect(catchPosture({ receiver: running, ball: ball({ x: 0, y: 0.3 }, { x: 0, y: 10, z: 0 }), reach, markers: [] }).blind).toBe(1);
		// Running +y toward a ball travelling -y: full view.
		expect(catchPosture({ receiver: running, ball: ball({ x: 0, y: 0.3 }, { x: 0, y: -10, z: 0 }), reach, markers: [] }).blind).toBe(0);
		// Square across is seen; the band is continuous between.
		expect(blindness({ x: 0, y: 1 }, { x: 1, y: 0 })).toBe(0);
		expect(blindness({ x: 0, y: 1 }, { x: Math.SQRT1_2, y: Math.SQRT1_2 })).toBeGreaterThan(0);
		expect(blindness({ x: 0, y: 1 }, { x: Math.SQRT1_2, y: Math.SQRT1_2 })).toBeLessThan(1);
	});
	it("side is the ball's lateral in the receiver's own frame", () => {
		// Running +y, a ball at +x is on his right.
		expect(catchPosture({ receiver: running, ball: ball({ x: 0.5, y: 0 }, { x: 0, y: -10, z: 0 }), reach, markers: [] }).side).toBeCloseTo(0.5, 6);
		expect(catchPosture({ receiver: running, ball: ball({ x: -0.5, y: 0 }, { x: 0, y: -10, z: 0 }), reach, markers: [] }).side).toBeCloseTo(-0.5, 6);
	});
	it("traffic sums every marker inside the range, by closeness, and is capped", () => {
		expect(catchTraffic({ x: 0, y: 0 }, [])).toBe(0);
		expect(catchTraffic({ x: 0, y: 0 }, [{ pos: { x: MARKED_RANGE + 0.1, y: 0 }, shadowing: 50 }])).toBe(0);
		const one = catchTraffic({ x: 0, y: 0 }, [{ pos: { x: 0.9, y: 0 }, shadowing: 50 }]);
		const two = catchTraffic({ x: 0, y: 0 }, [{ pos: { x: 0.9, y: 0 }, shadowing: 50 }, { pos: { x: 0, y: 0.9 }, shadowing: 50 }]);
		expect(one).toBeCloseTo(0.5, 6);
		expect(two).toBeCloseTo(1, 6);
		expect(catchTraffic({ x: 0, y: 0 }, Array.from({ length: 6 }, () => ({ pos: { x: 0.1, y: 0 }, shadowing: 50 })))).toBeLessThan(2);
	});
});

describe("the price", () => {
	const easy = { relSpeed: 0, height: 1.5, speed: 0, traffic: 0, blind: 0, extension: 0 };
	it("every term costs, and a clean catch is dearer than a held one", () => {
		const base = catchQuality(centred(), 0, easy);
		expect(base.clean).toBeLessThan(base.hold);
		for (const harder of [{ blind: 1 }, { extension: 1 }, { traffic: 1 }, { speed: 4 }, { relSpeed: 14 }, { height: 0.3 }]) {
			expect(catchQuality(centred(), 0, { ...easy, ...harder }).hold, JSON.stringify(harder)).toBeLessThan(base.hold);
		}
		expect(catchQuality(centred(), 0, easy, true).hold).toBeLessThan(base.hold);
	});
	it("the moving cost is proportional to the receiver's speed, not a switch at a metre a second", () => {
		const walk = catchQuality(centred(), 0, { ...easy, speed: 1.2 }).hold;
		const run = catchQuality(centred(), 0, { ...easy, speed: 4 }).hold;
		expect(walk).toBeGreaterThan(run);
		expect(walk).toBeLessThan(catchQuality(centred(), 0, easy).hold);
	});
	it("extension inside the two-hand band is free; past it a ball costs more the further out it is", () => {
		expect(catchQuality(centred(), 0, { ...easy, extension: CATCH_TWO_HAND * 0.5 }).hold).toBeCloseTo(catchQuality(centred(), 0, easy).hold, 9);
		expect(catchQuality(centred(), 0, { ...easy, extension: 0.8 }).hold).toBeGreaterThan(catchQuality(centred(), 0, { ...easy, extension: 1 }).hold);
	});
	it("one draw grades the contact clean, bobble or fumble in that order", () => {
		const q = { hold: 0.9, clean: 0.7 };
		expect(gradeCatch(0.1, q)).toBe("clean");
		expect(gradeCatch(0.8, q)).toBe("bobble");
		expect(gradeCatch(0.95, q)).toBe("fumble");
	});
});

describe("the gather", () => {
	const gather = { from: { x: 0.4, y: 0.3 }, height: 1.5, startedT: 0, durationSec: BALL_GATHER_SECONDS };
	const carrier = { pos: { x: 0, y: 0 }, vel: { x: 0, y: 0 } };
	it("a gather without a catch samples as it did", () => {
		const mid = sampleGather(gather, carrier, BALL_GATHER_SECONDS / 2);
		expect(mid.height).toBeCloseTo((gather.height + 1.7) / 2, 9);
		expect(sampleGather({ ...gather, catch: { grade: "clean", extension: 0, side: 0, blind: 0, hands: 2, relSpeed: 10 } }, carrier, BALL_GATHER_SECONDS / 2)).toEqual(mid);
	});
	it("a bobble pops the ball out of the hands and brings it back, and its rate agrees with its height", () => {
		const bobbled = { ...gather, durationSec: CATCH_BOBBLE_GATHER, catch: { grade: "bobble" as const, extension: 0, side: 0, blind: 0, hands: 2 as const, relSpeed: 10 } };
		const line = (a: number) => gather.height + (1.7 - gather.height) * a;
		expect(sampleGather(bobbled, carrier, 0).height).toBeCloseTo(line(0), 9);
		expect(sampleGather(bobbled, carrier, CATCH_BOBBLE_GATHER / 2).height).toBeCloseTo(line(0.5) + CATCH_BOBBLE_POP, 9);
		expect(sampleGather(bobbled, carrier, CATCH_BOBBLE_GATHER).height).toBeCloseTo(line(1), 9);
		const a = sampleGather(bobbled, carrier, 0.1), b = sampleGather(bobbled, carrier, 0.1 + 1e-4);
		expect(a.velocity.z).toBeCloseTo((b.height - a.height) / 1e-4, 2);
	});
});

interface Resolver {
	resolveBall(dt: number): void;
	hold(player: PlayerLive): void;
	releasePass(from: PlayerLive, to: PlayerLive, wall: null, releasePlay: { set: number; shield: number }): void;
}

describe("the resolver", () => {
	const makeState = () => createMatchState(fixtureRequest(), resolveRuleset(), new Rng("catch"));
	const resolver = (state: MatchState, seed = "resolver"): { loop: Resolver; sink: EventSink } => {
		const sink = createEventSink();
		return { loop: new MatchLoop(state, { sink, rng: new Rng(seed) }, "catch") as unknown as Resolver, sink };
	};
	const clear = (s: MatchState) => {
		let i = 0;
		for (const p of s.players.values()) {
			p.pos = { x: 16 * Math.sin(i), y: 16 * Math.cos(i) };
			p.vel = { x: 0, y: 0 };
			i += 0.7;
		}
	};
	const place = (p: PlayerLive, x: number, y: number) => { p.pos = { x, y }; p.vel = { x: 0, y: 0 }; };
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

	it("a receiver takes a pass thrown at him at the body, not at the fingertips, and the gather records the catch", () => {
		let seen = 0, extensions = 0;
		for (let k = 0; k < 12; k++) {
			const s = makeState();
			clear(s);
			const from = home(s, 0), to = home(s, 1);
			place(from, 0, 4);
			place(to, 0, 10);
			const { loop } = resolver(s, `body:${k}`);
			loop.hold(from);
			loop.releasePass(from, to, null, { set: 0, shield: 0 });
			fly(s, loop);
			if (s.ball.kind !== "held" || s.ball.by !== to.id) continue;
			const g = s.ball.gather!;
			expect(g.catch).toBeDefined();
			expect(g.catch!.grade === "clean" || g.catch!.grade === "bobble").toBe(true);
			seen++;
			extensions += g.catch!.extension;
		}
		expect(seen).toBeGreaterThan(6);
		// The reach is about a metre; the first touch would put every catch near extension 1.
		expect(extensions / seen).toBeLessThan(0.55);
	});

	it("a bobble gathers longer than a clean catch and the beat before the next decision follows it", () => {
		let clean: number | null = null, bobble: number | null = null;
		for (let k = 0; k < 400 && (clean === null || bobble === null); k++) {
			const s = makeState();
			clear(s);
			const from = home(s, 0), to = home(s, 1);
			place(from, 0, 4);
			place(to, 0, 10);
			const { loop } = resolver(s, `grade:${k}`);
			loop.hold(from);
			loop.releasePass(from, to, null, { set: 0, shield: 0 });
			fly(s, loop);
			if (s.ball.kind !== "held" || s.ball.by !== to.id || !s.ball.gather?.catch) continue;
			const g = s.ball.gather;
			expect(to.reactUntilT).toBeGreaterThanOrEqual(g.startedT + g.durationSec - 1e-9);
			if (g.catch!.grade === "bobble") bobble ??= g.durationSec;
			else clean ??= g.durationSec;
		}
		expect(clean).not.toBeNull();
		expect(bobble).not.toBeNull();
		expect(bobble!).toBeGreaterThan(clean! + 0.2);
	});

	it("a knocked-down pass names the defender who broke it up", () => {
		let broken = 0, tried = 0;
		for (let k = 0; k < 60 && broken === 0; k++) {
			const s = makeState();
			clear(s);
			const from = home(s, 0), to = home(s, 1), d = away(s, 0);
			place(from, 0, 3);
			place(to, 0, 12);
			place(d, 0.25, 9);
			const { loop, sink } = resolver(s, `knock:${k}`);
			loop.hold(from);
			loop.releasePass(from, to, null, { set: 0, shield: 0 });
			fly(s, loop);
			tried++;
			const pass = sink.events.find((e) => e.kind === "pass" && !e.complete);
			if (pass && pass.kind === "pass" && pass.brokenBy) {
				expect(pass.brokenBy).toBe(d.id);
				broken++;
			}
		}
		expect(tried).toBeGreaterThan(0);
		expect(broken).toBeGreaterThan(0);
	});

	it("a ball nobody threw is taken out of the air by a body under it, and it is a loose catch", () => {
		let aerial = 0;
		for (let k = 0; k < 40 && aerial === 0; k++) {
			const s = makeState();
			clear(s);
			const taker = away(s, 0);
			place(taker, 3, 6.5);
			// A rebound launched from a fumble at (3, 4), carrying +y at chest height through the taker.
			launchRebound(s, { x: 3, y: 4 }, 1.6, { x: 0, y: 4, z: 2 }, "drop", home(s, 0).id, "home", false, s.t, home(s, 0).id);
			expect(s.ball.kind).toBe("flight");
			if (s.ball.kind === "flight") expect(s.ball.hands?.[taker.id]).toBeDefined();
			const { loop, sink } = resolver(s, `air:${k}`);
			fly(s, loop);
			const c = sink.events.find((e) => e.kind === "catch");
			if (c && c.kind === "catch" && c.air) {
				expect(c.loose).toBe(true);
				expect(c.player).toBe(taker.id);
				expect(sink.events.some((e) => e.kind === "turnover" && e.cause === "intercept" && e.by === taker.id)).toBe(true);
				if (s.ball.kind === "held") expect(s.ball.gather?.catch?.loose).toBe(true);
				aerial++;
			}
		}
		expect(aerial).toBeGreaterThan(0);
	});

	it("a fumble stamps the spill on the loose ball it launches, and the man who spilled it may go for it again", () => {
		let stamped = 0;
		for (let k = 0; k < 300 && stamped === 0; k++) {
			const s = makeState();
			clear(s);
			const from = home(s, 0), to = home(s, 1);
			place(from, 0, 4);
			place(to, 0, 10);
			const { loop } = resolver(s, `spill:${k}`);
			loop.hold(from);
			loop.releasePass(from, to, null, { set: 0, shield: 0 });
			// Step until the ball is a loose flight off the receiver's hands.
			const end = s.t + 3;
			while (s.ball.kind === "flight" && s.t < end) {
				s.t += DT;
				s.elapsedSec += DT;
				loop.resolveBall(DT);
				if (s.ball.kind === "flight" && s.ball.resolution.kind === "loose" && s.ball.touch?.kind === "fumble") {
					expect(s.ball.touch.by).toBe(to.id);
					expect(s.ball.hands?.[to.id]).toBeDefined();
					stamped++;
					break;
				}
			}
		}
		expect(stamped).toBeGreaterThan(0);
	});

});
