import { describe, expect, it } from "vitest";
import { deriveAttributes, makeComposites } from "../src/attributes";
import { Rng } from "../src/rng/Rng";
import { fixtureRequest } from "./fixtures/teams";
import { snapshotOf } from "../src/engine/live";
import { resolveRuleset } from "../src/engine/ruleset";
import { PASS_MAX_M, STRIP_RANGE } from "../src/engine/positional/constants";
import { placeAt } from "../src/engine/positional/movement";
import { createMatchState } from "../src/engine/positional/setup";
import { player, type MatchState, type PlayerLive } from "../src/engine/positional/state";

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
		expect(actor(state, carrier).action).toBe("set");
		expect(actor(state, carrier).engage!.weight, "a running hold is a carry with the set fading in as he stops").toBeLessThan(0.05);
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
		state.ball.action = { kind: "carry", target: { x: 0, y: 0 }, stepsBudget: 4, startPos: { ...carrier.pos } };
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
	it("show for the ball on their points, and cut for it on the move", () => {
		const { state, carrier } = carrying();
		const receiver = slotOf(state, "away", "S1");
		placeAt(receiver, 10, 30);
		receiver.mode = "formation";
		const show = actor(state, receiver);
		expect(show.action).toBe("show");
		expect(show.engage?.at).toEqual(carrier.pos);
		expect(show.engage!.weight).toBe(1);
		receiver.vel = { x: 3, y: 1 };
		const cut = actor(state, receiver);
		expect(cut.action).toBe("cut");
		expect(cut.engage).toEqual(show.engage);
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
