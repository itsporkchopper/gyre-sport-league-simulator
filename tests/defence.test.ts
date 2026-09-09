import { describe, expect, it } from "vitest";
import { deriveAttributes, makeComposites } from "../src/attributes";
import { bearingFromOffset } from "../src/geometry/angles";
import { Rng } from "../src/rng/Rng";
import { fixtureRequest } from "./fixtures/teams";
import { snapshotOf } from "../src/engine/live";
import { resolveRuleset } from "../src/engine/ruleset";
import { BREAK_SEC, HELP_REACT_SEC, MARK_STANDOFF, STRIP_RANGE, TURNED_M } from "../src/engine/positional/constants";
import { refreshMarks } from "../src/engine/positional/marks";
import { assignTargets, placeAt } from "../src/engine/positional/movement";
import { createMatchState } from "../src/engine/positional/setup";
import { player, type MatchState, type PlayerLive } from "../src/engine/positional/state";

// The defensive vocabulary the presentation reads. Before it, `block` was the only
// defensive word in a snapshot: a marker holding his stance, the Pivot closing the
// carrier and the Warden set on the axis all published as `run` or `idle`, the same
// words as an attacker standing on a formation point, and the rig drew them the same.
// Everything here is read off state the engine already resolved; nothing draws.

const rs = resolveRuleset(undefined);
const flat = deriveAttributes(makeComposites(50));

const scene = (seed = "defence"): MatchState => {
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
	// A possession a second old: the defence sets up over the first beat of one.
	state.possession = { side: c.side, startT: state.t - 1, startHeading: state.heading, index: 1, shots: 0, passes: 0, openSec: 0, windowsSeen: 0 };
	state.ball = { kind: "held", by: c.id, heldSinceT: state.t, steps: 0, releaseUsed: false, actionEndT: null, action: null };
	state.teams[c.side].rushing = true;
	state.teams[c.side].holdHeading = state.heading;
};

const actor = (state: MatchState, p: PlayerLive) => snapshotOf(state).players.find((x) => x.id === p.id)!;

/** Away carries at 9 m on the axis; home's shelf pair marks away's, well upstream of each other. */
const marked = () => {
	const state = scene();
	const carrier = slotOf(state, "away", "R");
	placeAt(carrier, 9, 0);
	hold(state, carrier);
	const mark = slotOf(state, "away", "S2");
	mark.attrs.lobShot = 80;
	const marker = slotOf(state, "home", "S1");
	marker.attrs.shadowing = 80;
	placeAt(mark, 10, bearingFromOffset(0, 1, -15));
	placeAt(marker, 12, 40);
	placeAt(slotOf(state, "away", "S1"), 10, 300);
	placeAt(slotOf(state, "home", "S2"), 12, 300);
	// The pivots stand off so neither is the one closing the carrier by accident.
	placeAt(slotOf(state, "home", "P1"), 7, 150);
	placeAt(slotOf(state, "home", "P2"), 7, 210);
	refreshMarks(state, "home");
	expect(state.teams.home.marks.S1).toBe(mark.id);
	return { state, carrier, mark, marker };
};

describe("a defender's duty is recorded where his target is decided", () => {
	it("a shelf marker's duty is his assigned mark", () => {
		const { state, mark, marker } = marked();
		assignTargets(state);
		expect(marker.duty).toEqual({ kind: "mark", on: mark.id });
	});

	it("the nearer Pivot's duty is the carrier he closes", () => {
		const state = scene();
		const carrier = slotOf(state, "away", "P1");
		placeAt(carrier, 8, 0);
		hold(state, carrier);
		const closer = slotOf(state, "home", "P1");
		placeAt(closer, 6, 5);
		placeAt(slotOf(state, "home", "P2"), 7, -60);
		assignTargets(state);
		expect(closer.duty).toEqual({ kind: "close", on: carrier.id });
		expect(slotOf(state, "home", "P2").duty?.kind).not.toBe("close");
	});

	it("the Warden's duty is the carrier, resting or orbiting", () => {
		const state = scene();
		const carrier = slotOf(state, "away", "P1");
		placeAt(carrier, 8, 0);
		hold(state, carrier);
		const warden = slotOf(state, "home", "W");
		assignTargets(state);
		expect(warden.duty).toEqual({ kind: "warden", on: carrier.id });
		placeAt(carrier, 8, 120);
		assignTargets(state);
		expect(warden.duty, "resting, the axis is still his").toEqual({ kind: "warden", on: carrier.id });
	});

	it("a helper's duty is the carrier, after the beat", () => {
		const state = scene();
		const carrier = slotOf(state, "away", "P1");
		placeAt(carrier, 9, 0);
		hold(state, carrier);
		placeAt(slotOf(state, "home", "P1"), 6.5, 70);
		placeAt(slotOf(state, "home", "P2"), 7, -70);
		const helper = slotOf(state, "home", "S1");
		placeAt(helper, 10.5, 6);
		placeAt(slotOf(state, "away", "S2"), 10, 300);
		placeAt(slotOf(state, "home", "S2"), 12, 300);
		refreshMarks(state, "home");
		placeAt(player(state, state.teams.home.marks.S1!), 10, bearingFromOffset(0, 1, -50));
		assignTargets(state);
		expect(helper.duty?.kind).not.toBe("help");
		state.t += HELP_REACT_SEC * 1.5;
		assignTargets(state);
		expect(helper.duty).toEqual({ kind: "help", on: carrier.id });
	});

	it("an attacker, a chaser and a carrier have none", () => {
		const { state, carrier, mark } = marked();
		assignTargets(state);
		expect(mark.duty).toBeNull();
		expect(carrier.duty).toBeNull();
		const chaser = slotOf(state, "home", "A");
		chaser.mode = "ball";
		state.ball = { kind: "dead", reason: "apparatus" };
		assignTargets(state);
		expect(chaser.duty).toBeNull();
	});
});

describe("the snapshot names the defence", () => {
	it("a marker on his man publishes the mark and the man, and a marker still running to him does not", () => {
		const { state, mark, marker } = marked();
		assignTargets(state);
		// On him: inside the stand-off plus the engagement band.
		placeAt(marker, 10 - MARK_STANDOFF, bearingFromOffset(0, 1, -15));
		const on = actor(state, marker);
		expect(on.action).toBe("mark");
		expect(on.engage).toEqual({ at: { x: mark.pos.x, y: mark.pos.y }, weight: 1 });
		// Six metres off and running: a runner, and nothing to play a stance against.
		placeAt(marker, 16, bearingFromOffset(0, 1, -15));
		marker.vel = { x: 0, y: -4 };
		const away = actor(state, marker);
		expect(away.action).toBe("run");
		expect(away.engage).toBeNull();
		// Between the two the weight arrives rather than switches.
		placeAt(marker, 10 + MARK_STANDOFF + 1.8, bearingFromOffset(0, 1, -15));
		const arriving = actor(state, marker);
		expect(arriving.action).toBe("mark");
		expect(arriving.engage!.weight).toBeGreaterThan(0.05);
		expect(arriving.engage!.weight).toBeLessThan(0.95);
	});

	it("a marker whose man got away is turned, and marks again a beat later", () => {
		const { state, mark, marker } = marked();
		assignTargets(state);
		placeAt(marker, 10 - MARK_STANDOFF, bearingFromOffset(0, 1, -15));
		const marking = actor(state, marker);
		expect(marking.action).toBe("mark");
		marker.turnedT = state.t;
		const turned = actor(state, marker);
		expect(turned.action).toBe("turned");
		// The severity is the word. The engagement is the mark's, exactly, so nothing on the
		// body moves when the broadcast changes what it calls him.
		expect(turned.engage).toEqual(marking.engage);
		state.t += TURNED_SEC * 1.5;
		expect(actor(state, marker).action, "the window runs out and a mark is a mark").toBe("mark");
		expect(mark.id).toBe(marker.duty!.on);
	});

	it("but the press still outranks it", () => {
		const { state, marker } = marked();
		assignTargets(state);
		marker.turnedT = state.t;
		placeAt(marker, 9 + STRIP_RANGE * 0.8, 0);
		expect(actor(state, marker).action).toBe("press");
	});

	it("and the instant is recorded where the mark is decided, off his man's own break", () => {
		const { state, mark, marker } = marked();
		assignTargets(state);
		expect(marker.turnedT, "nobody has broken on him").toBe(Number.NEGATIVE_INFINITY);
		// A break just committed, and daylight past the stand-off: he has been turned by it.
		mark.cut = { deg: 0, evalT: state.t, sinceT: state.t };
		placeAt(marker, 10 + MARK_STANDOFF + TURNED_M + 0.4, bearingFromOffset(0, 1, -15));
		assignTargets(state);
		expect(marker.turnedT).toBe(state.t);
		// The same gap with no break behind it is a marker who has not caught up yet.
		marker.turnedT = Number.NEGATIVE_INFINITY;
		mark.cut = { deg: 0, evalT: state.t, sinceT: state.t - BREAK_SEC * 2 };
		assignTargets(state);
		expect(marker.turnedT).toBe(Number.NEGATIVE_INFINITY);
		// And a live break he stayed with is not a turn either.
		mark.cut = { deg: 0, evalT: state.t, sinceT: state.t };
		placeAt(marker, 10 - MARK_STANDOFF, bearingFromOffset(0, 1, -15));
		assignTargets(state);
		expect(marker.turnedT).toBe(Number.NEGATIVE_INFINITY);
	});

	it("whoever is within a stride of the carrier presses him, whatever his duty", () => {
		const { state, carrier, marker } = marked();
		assignTargets(state);
		placeAt(marker, 9 + STRIP_RANGE * 0.8, 0);
		const press = actor(state, marker);
		expect(press.action).toBe("press");
		expect(press.engage).toEqual({ at: { x: carrier.pos.x, y: carrier.pos.y }, weight: 1 });
		// The hands go up a little before the hazard is charged, and are down again by a stride and a half.
		placeAt(marker, 9 + STRIP_RANGE + 0.25, 0);
		expect(actor(state, marker).action).toBe("press");
		expect(actor(state, marker).engage!.weight).toBeLessThan(1);
		placeAt(marker, 9 + STRIP_RANGE + 0.6, 0);
		expect(actor(state, marker).action).not.toBe("press");
	});

	it("the Warden guards the axis by how far inside the cone the carrier is", () => {
		const state = scene();
		const carrier = slotOf(state, "away", "P1");
		placeAt(carrier, 8, 0);
		hold(state, carrier);
		const warden = slotOf(state, "home", "W");
		placeAt(warden, 2.25, 0);
		assignTargets(state);
		const set = actor(state, warden);
		expect(set.action).toBe("guard");
		expect(set.engage!.weight).toBeCloseTo(1, 6);
		expect(set.engage!.at).toEqual({ x: carrier.pos.x, y: carrier.pos.y });
		// The carrier well off the axis: the Warden rests, and stands like anyone standing.
		placeAt(carrier, 8, 100);
		assignTargets(state);
		const resting = actor(state, warden);
		expect(resting.action).toBe("idle");
		expect(resting.engage).toBeNull();
		// Half-way out of the cone the weight is between the two.
		placeAt(carrier, 8, (rs.practicalHalfAngleDeg + 70) / 2);
		assignTargets(state);
		const edge = actor(state, warden);
		expect(edge.action).toBe("guard");
		expect(edge.engage!.weight).toBeGreaterThan(0.2);
		expect(edge.engage!.weight).toBeLessThan(0.8);
	});

	it("a strip is the thief's action for the window after it, against where the ball was taken", () => {
		const { state, marker } = marked();
		hold(state, marker);
		const taken = { x: 1.2, y: 8.4 };
		state.ball = { ...state.ball, gather: { from: taken, height: 1.6, startedT: state.t, durationSec: 0.25 } } as MatchState["ball"];
		marker.stripT = state.t;
		const snatch = actor(state, marker);
		expect(snatch.action).toBe("strip");
		expect(snatch.engage).toEqual({ at: taken, weight: 1 });
		// The weight is what is left of the window, so the body can time the snatch off it.
		state.t += 0.175;
		expect(actor(state, marker).action).toBe("strip");
		expect(actor(state, marker).engage!.weight).toBeCloseTo(0.5, 6);
		state.t += 0.225;
		expect(actor(state, marker).action).toBe("hold");
		expect(actor(state, marker).engage).toBeNull();
	});

	it("a close-out and a help are the same word to the body", () => {
		const state = scene();
		const carrier = slotOf(state, "away", "P1");
		placeAt(carrier, 8, 0);
		hold(state, carrier);
		const closer = slotOf(state, "home", "P1");
		placeAt(closer, 8 - MARK_STANDOFF - 0.3, 0);
		placeAt(slotOf(state, "home", "P2"), 7, -60);
		assignTargets(state);
		const close = actor(state, closer);
		expect(close.action).toBe("close");
		expect(close.engage!.weight).toBeCloseTo(1, 6);
		closer.duty = { kind: "help", on: carrier.id };
		expect(actor(state, closer).action).toBe("close");
	});
});

describe("the defence sets up over the first beat of a possession", () => {
	it("a marker already at his stand-off takes the stance over a beat, not on the tick", () => {
		const { state, marker } = marked();
		assignTargets(state);
		placeAt(marker, 10 - MARK_STANDOFF, bearingFromOffset(0, 1, -15));
		expect(actor(state, marker).engage!.weight).toBe(1);
		state.possession = { ...state.possession, startT: state.t - 0.1 };
		const rising = actor(state, marker);
		expect(rising.action).toBe("mark");
		expect(rising.engage!.weight).toBeGreaterThan(0);
		expect(rising.engage!.weight).toBeLessThan(1);
	});
});
