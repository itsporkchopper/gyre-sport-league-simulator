import { describe, expect, it } from "vitest";
import { deriveAttributes, makeComposites } from "../src/attributes";
import { Rng } from "../src/rng/Rng";
import { fixtureRequest } from "./fixtures/teams";
import { snapshotOf } from "../src/engine/live";
import { resolveRuleset } from "../src/engine/ruleset";
import { ARRIVE_TOL, PASS_MAX_M, STEP_LENGTH, STRIP_RANGE } from "../src/engine/positional/constants";
import { createLiveMatch } from "../src/engine/engine";
import { SET_FADE_SEC, SHIELD_RISE_SEC } from "../src/engine/positional/play";
import { placeAt } from "../src/engine/positional/movement";
import { createMatchState } from "../src/engine/positional/setup";
import { player, vecOf, type MatchState, type PlayerLive } from "../src/engine/positional/state";

// The attacking vocabulary the presentation reads, the mirror of `defence.test.ts`.
// Before it a carrier being pressed, a carrier set and reading the Window and every
// teammate on his route published as `hold`, `carry`, `run` or `idle`: the carrier
// cradled the ball at his chest with a hand at it, and the receivers stood on their
// points like bystanders. Everything here is read off state the engine already
// resolved; nothing draws, and the golden is untouched.

const rs = resolveRuleset(undefined);
const flat = deriveAttributes(makeComposites(50));

const scene = (seed = "attack"): MatchState => {
	const state = createMatchState(fixtureRequest(seed), rs, new Rng(seed));
	for (const p of state.players.values()) p.attrs = { ...flat };
	state.heading = 0;
	state.dir = 1;
	state.t = 100;
	state.elapsedSec = 100;
	state.clock = rs.turnSeconds - 100;
	return state;
};

const slotOf = (state: MatchState, side: "home" | "away", slot: "W" | "P1" | "P2" | "S1" | "S2" | "A" | "R"): PlayerLive =>
	player(state, state.teams[side].slots[slot]!);

const hold = (state: MatchState, c: PlayerLive): void => {
	state.possession = { side: c.side, startT: state.t, startHeading: state.heading, index: 1, shots: 0, passes: 0, openSec: 0, windowsSeen: 0 };
	state.ball = { kind: "held", by: c.id, heldSinceT: state.t - 1, steps: 0, releaseUsed: false, actionEndT: null, action: null };
	state.teams[c.side].rushing = true;
	state.teams[c.side].holdHeading = state.heading;
	c.reactUntilT = state.t - 0.5;
};

const actor = (state: MatchState, p: PlayerLive) => snapshotOf(state).players.find((x) => x.id === p.id)!;

/** How far off his point an athlete has to be to be running to it: `live.ts`'s own BREAK_M. */
const BREAK_M = ARRIVE_TOL + STEP_LENGTH;

/** A receiver on a route, standing `off` metres short of the point he is running.
 * `snapshotOf` never calls `assignTargets`, so the scene owns the target outright. */
const routed = (p: PlayerLive, r: number, bearing: number, off: number): void => {
	p.mode = "formation";
	p.target = vecOf({ r, bearing });
	p.pos = vecOf({ r: r - off, bearing });
};

/** Away's Runner carries at 9 m on the axis, everyone else well away from him. */
const carrying = () => {
	const state = scene();
	const carrier = slotOf(state, "away", "R");
	placeAt(carrier, 9, 0);
	hold(state, carrier);
	for (const side of ["home", "away"] as const)
		for (const slot of ["P1", "P2", "S1", "S2", "A"] as const) placeAt(slotOf(state, side, slot), 13, 180 + (side === "home" ? -1 : 1) * (20 + 25 * ["P1", "P2", "S1", "S2", "A"].indexOf(slot)));
	placeAt(slotOf(state, "home", "R"), 15, 180);
	return { state, carrier };
};

describe("the carrier", () => {
	it("holds the ball he has just caught, and is set once he has decided to wait", () => {
		const { state, carrier } = carrying();
		expect(actor(state, carrier).action).toBe("hold");
		state.ball = { ...state.ball, kind: "held", by: carrier.id, heldSinceT: state.t - 1, steps: 0, releaseUsed: false, actionEndT: state.t + 0.8, action: { kind: "hold", untilT: state.t + 0.8, sinceT: state.t - 0.25 } };
		const set = actor(state, carrier);
		expect(set.action).toBe("set");
		// Played against the Keep: the Window is what a set carrier is reading.
		expect(set.engage?.at).toEqual({ x: 0, y: 0 });
		expect(set.engage!.weight).toBeGreaterThan(0.3);
		expect(set.engage!.weight).toBeLessThan(0.7);
		state.ball.action = { kind: "hold", untilT: state.t + 0.8, sinceT: state.t - 2 };
		expect(actor(state, carrier).engage!.weight, "fully set after the rise").toBe(1);
	});

	it("is not set on the move", () => {
		const { state, carrier } = carrying();
		state.ball = { ...state.ball, kind: "held", by: carrier.id, heldSinceT: state.t - 1, steps: 0, releaseUsed: false, actionEndT: state.t + 0.8, action: { kind: "hold", untilT: state.t + 0.8, sinceT: state.t - 2 } };
		carrier.vel = { x: 0, y: 2.5 };
		expect(actor(state, carrier).action, "a running hold is a hold; the set arrives as he stops").toBe("hold");
		carrier.vel = { x: 0, y: 0.7 };
		const slowing = actor(state, carrier);
		expect(slowing.action).toBe("set");
		expect(slowing.engage!.weight).toBeGreaterThan(0);
		expect(slowing.engage!.weight).toBeLessThan(1);
	});

	it("shields the ball from a defender inside a stride of him, whatever he was doing", () => {
		const { state, carrier } = carrying();
		const presser = slotOf(state, "home", "P1");
		placeAt(presser, 9 - STRIP_RANGE * 0.8, 0);
		const shield = actor(state, carrier);
		expect(shield.action).toBe("shield");
		expect(shield.engage?.at).toEqual(presser.pos);
		expect(shield.engage!.weight).toBe(1);
		expect(actor(state, presser).action, "the same search the press reads").toBe("press");
		// The shield outranks the set and the carry: the ball is protected first.
		state.ball = { ...state.ball, kind: "held", by: carrier.id, heldSinceT: state.t - 1, steps: 0, releaseUsed: false, actionEndT: state.t + 0.8, action: { kind: "hold", untilT: state.t + 0.8, sinceT: state.t - 2 } };
		expect(actor(state, carrier).action).toBe("shield");
		state.ball.action = { kind: "carry", target: { x: 0, y: 0 }, stepsBudget: 4, startPos: { ...carrier.pos }, sinceT: state.t - 1, fromSet: 0 };
		expect(actor(state, carrier).action).toBe("shield");
	});

	it("fades the shield over the metres the press fades over", () => {
		const { state, carrier } = carrying();
		const presser = slotOf(state, "home", "P1");
		placeAt(presser, 9 - STRIP_RANGE - 0.25, 0);
		const near = actor(state, carrier);
		expect(near.action).toBe("shield");
		expect(near.engage!.weight).toBeGreaterThan(0);
		expect(near.engage!.weight).toBeLessThan(1);
		expect(near.engage!.weight).toBeCloseTo(actor(state, presser).engage!.weight, 9);
		placeAt(presser, 9 - STRIP_RANGE - 0.6, 0);
		expect(actor(state, carrier).action, "out of range, the hold it was").toBe("hold");
	});

	it("keeps the strip's own window ahead of the shield", () => {
		const { state, carrier } = carrying();
		placeAt(slotOf(state, "home", "P1"), 9 - STRIP_RANGE * 0.8, 0);
		carrier.stripT = state.t - 0.1;
		expect(actor(state, carrier).action).toBe("strip");
	});
});

describe("the carrier's teammates", () => {
	it("shows for the ball on the point he is running, however fast he is going", () => {
		// The word used to be the gait: this receiver at three metres a second published
		// `cut` and the same receiver a frame later, having stopped, published `show`.
		// Neither is a thing he was told to do -- he is on his point, so he is showing.
		const { state, carrier } = carrying();
		const receiver = slotOf(state, "away", "S1");
		routed(receiver, 10, 30, 0);
		const show = actor(state, receiver);
		expect(show.action).toBe("show");
		expect(show.engage?.at).toEqual(carrier.pos);
		expect(show.engage!.weight).toBe(1);
		receiver.vel = { x: 3, y: 1 };
		expect(actor(state, receiver).action, "moving is not being somewhere else").toBe("show");
		expect(actor(state, receiver).engage).toEqual(show.engage);
	});

	it("and cuts while he is somewhere other than it, standing or running", () => {
		const { state, carrier } = carrying();
		const receiver = slotOf(state, "away", "S1");
		routed(receiver, 10, 30, BREAK_M + 0.5);
		const cut = actor(state, receiver);
		expect(cut.action).toBe("cut");
		expect(cut.engage, "the same engagement either way").toEqual({ at: { ...carrier.pos }, weight: 1 });
		receiver.vel = { x: 4, y: 0 };
		expect(actor(state, receiver).action, "and the gait is not the word").toBe("cut");
		receiver.vel = { x: 0, y: 0 };
		expect(actor(state, receiver).action, "in either direction").toBe("cut");
	});

	it("and shows again the moment he is on it, not when he slows down", () => {
		const { state } = carrying();
		const receiver = slotOf(state, "away", "S1");
		receiver.vel = { x: 4, y: 0 };
		routed(receiver, 10, 30, BREAK_M - 0.05);
		expect(actor(state, receiver).action, "a stride short is there").toBe("show");
		routed(receiver, 10, 30, BREAK_M + 0.05);
		receiver.vel = { x: 0, y: 0 };
		expect(actor(state, receiver).action, "a stride off is not, standing still").toBe("cut");
	});

	it("and shuffling along the arc under the rotation is not a cut", () => {
		// The Sweep turns every point at 6 deg/s (10.2) and the athlete tracks it. He is
		// never exactly on his point and always moving, which under the old rule was a
		// permanent cut; under this one he is where he is going, so he is showing.
		const { state } = carrying();
		const receiver = slotOf(state, "away", "S1");
		routed(receiver, 13, 30, ARRIVE_TOL);
		receiver.vel = { x: 1.4, y: 0 };
		expect(actor(state, receiver).action).toBe("show");
	});

	it("does not show beyond a pass, and fades in over the last metres of range", () => {
		const { state } = carrying();
		const receiver = slotOf(state, "away", "S1");
		receiver.mode = "formation";
		placeAt(receiver, 9 + PASS_MAX_M + 1, 0);
		expect(actor(state, receiver).action).toBe("idle");
		placeAt(receiver, 9 + PASS_MAX_M - 1.5, 0);
		const far = actor(state, receiver);
		expect(far.action).toBe("show");
		expect(far.engage!.weight).toBeGreaterThan(0);
		expect(far.engage!.weight).toBeLessThan(1);
	});

	it("is nobody's word but a formation attacker's while his side holds the ball", () => {
		const { state } = carrying();
		const receiver = slotOf(state, "away", "S1");
		placeAt(receiver, 10, 30);
		receiver.mode = "ball";
		expect(actor(state, receiver).action).toBe("chase");
		receiver.mode = "formation";
		const defender = slotOf(state, "home", "S1");
		placeAt(defender, 10, -30);
		defender.mode = "formation";
		expect(["idle", "run", "mark", "close"], "the defence keeps its own words").toContain(actor(state, defender).action);
		state.ball = { kind: "ground", pos: { x: 0, y: 5 }, vel: { x: 0, y: 0 }, lastTouch: receiver.id, lastTouchSide: "away", sinceT: state.t, fromSpout: null, decel: 1, origin: "loose" };
		expect(actor(state, receiver).action, "no carrier, nobody to show to").toBe("idle");
	});
});

describe("nothing on an attacker switches on the frame the ball changes hands", () => {
	// Every weight above fades over metres. These fade over time, at the seams the metres
	// cannot see: the catch, the release, the decision. Before them a receiver's hands
	// went up on the frame a teammate caught the ball and down on the frame he threw it,
	// a carrier answered a presser already on him in one tick, and a set carrier's
	// cocked ball dropped to the cradle on the frame the carry was decided.
	it("a receiver's hands come up over the first beat of the possession", () => {
		const { state } = carrying();
		const receiver = slotOf(state, "away", "S1");
		placeAt(receiver, 10, 30);
		receiver.mode = "formation";
		state.ball = { ...state.ball, kind: "held", by: slotOf(state, "away", "R").id, heldSinceT: state.t - 0.1, steps: 0, releaseUsed: false, actionEndT: null, action: null };
		const rising = actor(state, receiver);
		expect(rising.action).toBe("show");
		expect(rising.engage!.weight).toBeGreaterThan(0);
		expect(rising.engage!.weight).toBeLessThan(1);
	});

	it("and come down over the beat after the release, played against where it left from", () => {
		const { state, carrier } = carrying();
		const receiver = slotOf(state, "away", "S1");
		placeAt(receiver, 10, 30);
		receiver.mode = "formation";
		const from = { ...carrier.pos };
		const flight = (releaseT: number) => {
			state.ball = { kind: "flight", by: carrier.id, side: "away", purpose: "pass", from, to: { x: 0, y: 12 }, releaseT, arriveT: releaseT + 1, intended: slotOf(state, "away", "S2").id, copingBearing: null, resolution: { kind: "pass", receiver: slotOf(state, "away", "S2").id, distanceM: 5 } };
		};
		flight(state.t - 0.1);
		const fading = actor(state, receiver);
		expect(fading.action).toBe("show");
		expect(fading.engage?.at).toEqual(from);
		expect(fading.engage!.weight).toBeGreaterThan(0);
		expect(fading.engage!.weight).toBeLessThan(1);
		expect(actor(state, carrier).action, "the thrower is throwing").toBe("pass");
		flight(state.t - 0.6);
		expect(actor(state, receiver).action).toBe("idle");
	});

	it("a carrier answers a presser already on him over a beat, not a tick", () => {
		const { state, carrier } = carrying();
		placeAt(slotOf(state, "home", "P1"), 9 - STRIP_RANGE * 0.8, 0);
		state.ball = { ...state.ball, kind: "held", by: carrier.id, heldSinceT: state.t - SHIELD_RISE_SEC / 2, steps: 0, releaseUsed: false, actionEndT: null, action: null };
		const answering = actor(state, carrier);
		expect(answering.action).toBe("shield");
		expect(answering.engage!.weight).toBeGreaterThan(0.2);
		expect(answering.engage!.weight).toBeLessThan(0.8);
	});

	it("a set fades into the carry decided out of it", () => {
		const { state, carrier } = carrying();
		const carry = (sinceT: number) => { state.ball = { ...state.ball, kind: "held", by: carrier.id, heldSinceT: state.t - 2, steps: 0, releaseUsed: false, actionEndT: null, action: { kind: "carry", target: { x: 0, y: 0 }, stepsBudget: 4, startPos: { ...carrier.pos }, sinceT, fromSet: 1 } }; };
		carry(state.t - SET_FADE_SEC / 2);
		const leaving = actor(state, carrier);
		expect(leaving.action).toBe("set");
		expect(leaving.engage!.weight).toBeGreaterThan(0.2);
		expect(leaving.engage!.weight).toBeLessThan(0.8);
		carry(state.t - SET_FADE_SEC * 2);
		expect(actor(state, carrier).action).toBe("carry");
	});

	it("a release remembers the play it left", () => {
		// Through the real loop: a match in which at least one throw leaves a set carrier.
		const live = createLiveMatch(fixtureRequest("release-play"), new Rng("release-play"));
		let fromSet = 0, stamped = 0;
		// The whole match rather than its first two minutes: whether a set carrier throws in
		// any given window is the stream's business, and the stream moves.
		for (let t = 0; t < 2000; t += 0.1) {
			const frame = live.advanceTo(t);
			const flight = frame.snapshot.ball.flight;
			if (flight?.releasePlay) { stamped++; fromSet = Math.max(fromSet, flight.releasePlay.set); }
			if (frame.result || fromSet > 0.5) break;
		}
		expect(stamped).toBeGreaterThan(0);
		expect(fromSet, "some throw left a set carrier").toBeGreaterThan(0.5);
	});
});
