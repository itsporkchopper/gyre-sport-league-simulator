import { describe, expect, it } from "vitest";
import { Rng } from "../../rng/Rng";
import { fixtureRequest } from "../../../tests/fixtures/teams";
import { resolveRuleset } from "../ruleset";
import { BALL_CONTACT_HEIGHT_BASE, BALL_CONTACT_HEIGHT_GAIN, LEAP_GRAVITY, LEAP_LOAD_SEC, LEAP_ROOT_SEC } from "./constants";
import { commitLeaps, leapArc } from "./flight";
import { integrateMovement, placeAt } from "./movement";
import { createMatchState } from "./setup";
import { leapHeightAt, onPitchPlayers, otherSide, player, type MatchState, type PlayerLive } from "./state";
import { trajectorySegment } from "./ballMotion";

const state = (): MatchState => createMatchState(fixtureRequest(), resolveRuleset(), new Rng("leap"));
const ceilingOf = (p: PlayerLive): number => BALL_CONTACT_HEIGHT_BASE + BALL_CONTACT_HEIGHT_GAIN * (p.attrs.reach / 100);

/** A pass from `by` to `receiver` that passes straight over `over` at `height`. */
const passOver = (s: MatchState, by: PlayerLive, receiver: PlayerLive, over: PlayerLive, height: number, seconds = 1.2): void => {
	const from = { x: over.pos.x - 6, y: over.pos.y };
	const to = { x: over.pos.x + 6, y: over.pos.y };
	by.pos = { ...from };
	receiver.pos = { ...to };
	over.vel = { x: 0, y: 0 };
	s.ball = {
		kind: "flight", by: by.id, side: by.side, purpose: "pass", from, to,
		releaseT: s.t, arriveT: s.t + seconds, intended: receiver.id, copingBearing: null,
		resolution: { kind: "pass", receiver: receiver.id, distanceM: 12 },
		hands: Object.fromEntries(onPitchPlayers(s, otherSide(by.side)).map((d) => [d.id, s.t]).concat([[receiver.id, s.t]])),
		trajectory: [trajectorySegment(from, to, s.t, s.t + seconds, height, height, 0)],
	};
};

describe("the leap (6.5)", () => {
	it("is the real parabola for the height it was taken at, and nothing outside it", () => {
		const p = { air: { fromT: 10, from: { x: 0, y: 0 }, peakM: 0.45, durationSec: 2 * Math.sqrt((2 * 0.45) / LEAP_GRAVITY) } } as PlayerLive;
		const top = 10 + p.air!.durationSec / 2;
		expect(leapHeightAt(p, 9.9)).toBe(0);
		expect(leapHeightAt(p, 10)).toBe(0);
		expect(leapHeightAt(p, top)).toBeCloseTo(0.45, 9);
		expect(leapHeightAt(p, 10 + p.air!.durationSec)).toBeCloseTo(0, 12);
		expect(leapHeightAt(p, 20)).toBe(0);
		// Symmetric, and rising for the whole first half: a leap has no plateau to sit on.
		for (let i = 1; i < 20; i++) {
			const u = i / 40;
			expect(leapHeightAt(p, 10 + p.air!.durationSec * u)).toBeCloseTo(leapHeightAt(p, 10 + p.air!.durationSec * (1 - u)), 9);
			expect(leapHeightAt(p, 10 + p.air!.durationSec * u)).toBeGreaterThan(leapHeightAt(p, 10 + p.air!.durationSec * (u - 1 / 40)));
		}
		expect(leapHeightAt({} as PlayerLive, 10)).toBe(0);
	});

	it("ties the height of a leap to how long it lasts", () => {
		// One number under gravity. Two would let an athlete hang at the top of a jump for
		// as long as the model found convenient, and beat every ball in the air rather
		// than the one the leap was timed at.
		for (const acceleration of [0, 50, 100]) {
			const arc = leapArc({ acceleration } as PlayerLive["attrs"]);
			expect(arc.durationSec).toBeCloseTo(2 * Math.sqrt((2 * arc.peakM) / LEAP_GRAVITY), 9);
		}
		expect(leapArc({ acceleration: 100 } as PlayerLive["attrs"]).peakM).toBeGreaterThan(leapArc({ acceleration: 0 } as PlayerLive["attrs"]).peakM);
	});

	it("leaves the floor for a ball over the hands and stays on it for one inside them", () => {
		// Each case gets its own floor: a leap already taken is one the next read skips,
		// and reusing a state would answer the second question with the first answer.
		const overflown = (raise: number): PlayerLive => {
			const s = state();
			const attack = s.possession.side ?? "home";
			const [by, receiver] = onPitchPlayers(s, attack).filter((p) => !p.isWarden);
			const over = onPitchPlayers(s, otherSide(attack)).find((p) => !p.isWarden)!;
			passOver(s, by!, receiver!, over, raise < 0 ? 1.4 : ceilingOf(over) + raise);
			commitLeaps(s, s.t + LEAP_LOAD_SEC);
			return over;
		};
		// Chest height: he takes this standing, and leaving the floor for it would be
		// giving up the ground for nothing.
		expect(overflown(-1).air, "a ball inside the hands").toBeUndefined();
		// A hand over the ceiling: the only way to it is up.
		expect(overflown(0.2).air, "a ball just over them").toBeDefined();
		// Far over it: a leap does not reach this either, so it is not spent.
		expect(overflown(3).air, "a ball nobody reaches").toBeUndefined();
	});

	it("commits: an athlete in the air carries what he left the floor with and steers nothing", () => {
		const s = state();
		const p = onPitchPlayers(s, "home")[0]!;
		p.pos = { x: 0, y: 9 };
		p.vel = { x: 2, y: 0 };
		// A target square to the travel: on the floor he would turn for it.
		p.target = { x: 0, y: 4 };
		p.mode = "formation";
		const arc = leapArc(p.attrs);
		p.air = { fromT: s.t, from: { ...p.pos }, peakM: arc.peakM, durationSec: arc.durationSec };
		const start = { ...p.pos };
		integrateMovement(s, 0.1);
		expect(p.vel.x, "the velocity is the one he took off with").toBeCloseTo(2, 9);
		expect(p.vel.y).toBeCloseTo(0, 9);
		expect(p.pos.x - start.x).toBeCloseTo(0.2, 6);
		expect(p.pos.y).toBeCloseTo(start.y, 6);
	});

	it("lands, owes a beat for it, and comes down for a whistle", () => {
		const s = state();
		const p = onPitchPlayers(s, "home")[0]!;
		const arc = leapArc(p.attrs);
		p.pos = { x: 0, y: 9 };
		p.vel = { x: 1, y: 0 };
		p.air = { fromT: s.t, from: { ...p.pos }, peakM: arc.peakM, durationSec: arc.durationSec };
		s.t += arc.durationSec;
		integrateMovement(s, 0.02);
		expect(p.air, "the arc ends").toBeUndefined();
		expect(p.rootedUntilT).toBeCloseTo(s.t + LEAP_ROOT_SEC, 6);

		// A stoppage brings him down wherever he was: a restart that waits for a player
		// who is never going to land never comes, because the leap is on the running clock.
		p.air = { fromT: s.t, from: { ...p.pos }, peakM: arc.peakM, durationSec: arc.durationSec };
		integrateMovement(s, 0.02, { runningClock: false });
		expect(p.air, "a stopped clock lands him").toBeUndefined();
		expect(p.rootedUntilT, "and does not charge him for it").toBeUndefined();

		p.air = { fromT: s.t, from: { ...p.pos }, peakM: arc.peakM, durationSec: arc.durationSec };
		placeAt(p, 9, 0);
		expect(p.air, "and so does being placed for a restart").toBeUndefined();
	});

	it("raises the hands by exactly what the arc has given at the instant the ball is there", () => {
		const s = state();
		const p = player(s, onPitchPlayers(s, "home")[0]!.id);
		const arc = leapArc(p.attrs);
		p.air = { fromT: 0, from: { ...p.pos }, peakM: arc.peakM, durationSec: arc.durationSec };
		expect(leapHeightAt(p, arc.durationSec / 2)).toBeCloseTo(arc.peakM, 9);
		expect(leapHeightAt(p, arc.durationSec * 0.25)).toBeCloseTo(arc.peakM * 0.75, 9);
	});
});
