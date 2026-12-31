import { describe, expect, it } from "vitest";
import { deriveAttributes, makeComposites } from "../src/attributes";
import { bearingFromOffset } from "../src/geometry/angles";
import { Rng } from "../src/rng/Rng";
import { fixtureRequest } from "./fixtures/teams";
import { snapshotOf } from "../src/engine/live";
import { resolveRuleset } from "../src/engine/ruleset";
import { ARRIVE_TOL, HELP_REACT_SEC, MARK_STANDOFF, STEP_LENGTH, STRIP_RANGE } from "../src/engine/positional/constants";
import { releaseContest } from "../src/engine/positional/contest";
import { refreshMarks } from "../src/engine/positional/marks";
import { assignTargets, placeAt } from "../src/engine/positional/movement";
import { createMatchState } from "../src/engine/positional/setup";
import { dist, player, vecOf, type MatchState, type PlayerLive } from "../src/engine/positional/state";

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

/** `live.ts`'s own thresholds: a stride past the arrival tolerance, and a body's width of daylight. */
const BREAK_M = ARRIVE_TOL + STEP_LENGTH;
const TURNED_M = 0.7;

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
		// The opposing Warden is round the far side of the Ring: no man of his to mind.
		placeAt(slotOf(state, "away", "W"), 2.25, 180);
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

	it("a marker whose man went somewhere without him is turned, and marks again when he is with him", () => {
		// Nobody decided he was beaten and nothing recorded that he was: his man is a stride
		// and a half off the point he is running, and the marker is a body's width further
		// off the stand-off than he should be. Both are positions this tick already had.
		const { state, mark, marker } = marked();
		assignTargets(state);
		placeAt(marker, 10 - MARK_STANDOFF, bearingFromOffset(0, 1, -15));
		const marking = actor(state, marker);
		expect(marking.action).toBe("mark");
		// His man breaks: off the point he is running, by more than a stride.
		mark.target = vecOf({ r: 10, bearing: bearingFromOffset(0, 1, -15 + 25) });
		expect(actor(state, marker).action, "but the marker went with him").toBe("mark");
		placeAt(marker, 10 + MARK_STANDOFF + TURNED_M + 0.4, bearingFromOffset(0, 1, -15));
		expect(actor(state, marker).action, "far out but not losing ground: still arriving").toBe("mark");
		// Losing ground to him is the whole of it, and it is a velocity the tick already had.
		mark.vel = { x: (mark.pos.x - marker.pos.x) * 0.5, y: (mark.pos.y - marker.pos.y) * 0.5 };
		const turned = actor(state, marker);
		expect(turned.action).toBe("turned");
		// The severity is the word. The engagement is the mark's, exactly, so nothing on the
		// body moves when the broadcast changes what it calls him.
		expect(turned.engage!.at).toEqual({ x: mark.pos.x, y: mark.pos.y });
		// And the moment his man is on his point again there is nothing to be beaten by.
		mark.target = { ...mark.pos };
		expect(actor(state, marker).action).toBe("mark");
	});

	it("but the press still outranks it", () => {
		const { state, mark, marker } = marked();
		assignTargets(state);
		mark.target = vecOf({ r: 10, bearing: bearingFromOffset(0, 1, -15 + 25) });
		placeAt(marker, 9 + STRIP_RANGE * 0.8, 0);
		mark.vel = { x: (mark.pos.x - marker.pos.x) * 0.5, y: (mark.pos.y - marker.pos.y) * 0.5 };
		expect(actor(state, marker).action).toBe("press");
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
		placeAt(slotOf(state, "away", "W"), 2.25, 180);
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

describe("defensive choices hold across a threshold", () => {
	// Each of these was a threshold read fresh every tick, so a carrier standing on it
	// flipped the choice at the sim rate and the body under it turned round each time.
	const closing = (state: MatchState): string[] =>
		["P1", "P2"].filter((s) => slotOf(state, "home", s as "P1" | "P2").duty?.kind === "close");

	it("the Pivot closing a carrier level between both keeps him while he sways", () => {
		const state = scene();
		const carrier = slotOf(state, "away", "R");
		placeAt(carrier, rs.cinderRadiusM + 1, 0);
		hold(state, carrier);
		const c = { ...carrier.pos };
		const p1 = slotOf(state, "home", "P1");
		const p2 = slotOf(state, "home", "P2");
		p1.pos = { x: c.x - 1.5, y: c.y - 0.3 };
		p2.pos = { x: c.x + 1.5, y: c.y - 0.3 };
		let swaps = 0;
		let last: string | null = null;
		for (let i = 0; i < 40; i++) {
			carrier.pos = { x: c.x + (i % 2 === 0 ? 0.1 : -0.1), y: c.y };
			state.t += 0.02;
			assignTargets(state);
			const now = closing(state);
			expect(now.length).toBe(1);
			if (last !== null && now[0] !== last) swaps += 1;
			last = now[0]!;
		}
		expect(swaps).toBe(0);
	});

	it("the other Pivot still takes the carrier over once he is clearly nearer", () => {
		const state = scene();
		const carrier = slotOf(state, "away", "R");
		placeAt(carrier, rs.cinderRadiusM + 1, 0);
		hold(state, carrier);
		const c = { ...carrier.pos };
		const p1 = slotOf(state, "home", "P1");
		const p2 = slotOf(state, "home", "P2");
		p1.pos = { x: c.x - 1.5, y: c.y - 0.3 };
		p2.pos = { x: c.x + 1.5, y: c.y - 0.3 };
		carrier.pos = { x: c.x - 0.1, y: c.y };
		assignTargets(state);
		expect(closing(state)).toEqual(["P1"]);
		carrier.pos = { x: c.x + 0.6, y: c.y };
		state.t += 0.02;
		assignTargets(state);
		expect(closing(state)).toEqual(["P2"]);
	});

	it("an opponent's pass in the air is played where it is going, not dropped for the flight", () => {
		// Before, the Warden and the closing Pivot played the carrier only while he held
		// the ball: every pass sent them back to the formation for its flight and the
		// catch brought them straight back, two turns of the body per pass.
		const state = scene();
		const passer = slotOf(state, "away", "S1");
		const receiver = slotOf(state, "away", "R");
		placeAt(passer, rs.cinderRadiusM + 2, 300);
		placeAt(receiver, rs.cinderRadiusM + 1, 0);
		hold(state, passer);
		const p1 = slotOf(state, "home", "P1");
		const p2 = slotOf(state, "home", "P2");
		placeAt(p1, rs.cinderRadiusM + 0.5, 10);
		placeAt(p2, rs.cinderRadiusM + 0.5, 200);
		// Where the ball would come down if nobody caught it: metres past him, which is where they used to run.
		const lands = { x: receiver.pos.x * 1.5, y: receiver.pos.y * 1.5 };
		state.ball = { kind: "flight", by: passer.id, side: "away", purpose: "pass", from: { ...passer.pos }, to: lands, releaseT: state.t, arriveT: state.t + 0.8,
			intended: receiver.id, copingBearing: null, resolution: { kind: "pass", receiver: receiver.id, distanceM: 6 } };
		assignTargets(state);
		// On the tick it leaves the hand nobody has read it yet.
		expect(slotOf(state, "home", "W").duty).toEqual({ kind: "warden", on: passer.id });
		state.t += 0.6;
		assignTargets(state);
		expect(closing(state)).toEqual(["P1"]);
		expect(p1.duty).toEqual({ kind: "close", on: receiver.id });
		expect(dist(p1.target!, receiver.pos)).toBeLessThan(MARK_STANDOFF + 0.2);
		expect(slotOf(state, "home", "W").duty).toEqual({ kind: "warden", on: receiver.id });
	});

	it("an orbiting Warden does not rest on the line he woke at", () => {
		const state = scene();
		const carrier = slotOf(state, "away", "R");
		const w = slotOf(state, "home", "W");
		placeAt(carrier, 10, bearingFromOffset(0, 1, 65));
		hold(state, carrier);
		assignTargets(state);
		expect(w.target).not.toBeNull();
		let rests = 0;
		for (let i = 0; i < 20; i++) {
			placeAt(carrier, 10, bearingFromOffset(0, 1, i % 2 === 0 ? 72 : 68));
			state.t += 0.02;
			assignTargets(state);
			if (w.target === null) rests += 1;
		}
		expect(rests).toBe(0);
		placeAt(slotOf(state, "away", "W"), 2.25, 180);
		placeAt(carrier, 10, bearingFromOffset(0, 1, 120));
		assignTargets(state);
		expect(w.target).toBeNull();
	});
});

describe("the defence guards the men who can score", () => {
	it("a wide ball does not leave the opposing Warden alone in front of the Window", () => {
		const state = scene();
		const carrier = slotOf(state, "away", "R");
		placeAt(carrier, 10, 120);
		hold(state, carrier);
		const rival = slotOf(state, "away", "W");
		placeAt(rival, 2.25, bearingFromOffset(0, 1, 12));
		const w = slotOf(state, "home", "W");
		placeAt(w, 2, bearingFromOffset(0, 1, -40));
		w.target = null;
		assignTargets(state);
		expect(w.duty).toEqual({ kind: "warden", on: rival.id });
		expect(dist(w.target!, rival.pos)).toBeLessThan(0.6);
	});

	it("a marker stays with his man when his man gets the ball", () => {
		const state = scene();
		refreshMarks(state, "home");
		const marker = slotOf(state, "home", "S1");
		const man = player(state, state.teams.home.marks.S1!);
		placeAt(man, 10, 20);
		placeAt(marker, 8, 20);
		hold(state, man);
		assignTargets(state);
		expect(marker.duty).toEqual({ kind: "close", on: man.id });
		expect(dist(marker.target!, man.pos)).toBeLessThan(2);
	});

	it("the Pivot with nobody to close stands in the lane to the opposing Warden", () => {
		const state = scene();
		const carrier = slotOf(state, "away", "S1");
		placeAt(carrier, 11, 40);
		hold(state, carrier);
		const rival = slotOf(state, "away", "W");
		placeAt(rival, 2.25, 0);
		assignTargets(state);
		const denier = (["P1", "P2"] as const).map((s) => slotOf(state, "home", s)).find((p) => p.duty?.on === rival.id);
		expect(denier).toBeDefined();
		const t = denier!.target!;
		// On the line from the ball to the Warden, near the Warden's end of it.
		expect(dist(t, rival.pos) + dist(t, carrier.pos)).toBeLessThan(dist(rival.pos, carrier.pos) + 0.3);
		expect(dist(t, rival.pos)).toBeLessThan(dist(t, carrier.pos));
	});

	it("a contested release scatters more, and only from a man between the shooter and the Window", () => {
		const state = scene();
		const shooter = slotOf(state, "away", "S1");
		placeAt(shooter, 9, 0);
		for (const id of state.teams.home.onPitch) placeAt(player(state, id), 16, 180);
		const d = slotOf(state, "home", "S1");
		expect(releaseContest(state, shooter, shooter.pos)).toBe(0);
		placeAt(d, 8, 0);
		const front = releaseContest(state, shooter, shooter.pos);
		expect(front).toBeGreaterThan(0.6);
		placeAt(d, 10, 0);
		expect(releaseContest(state, shooter, shooter.pos)).toBe(0);
		placeAt(d, 5, 0);
		expect(releaseContest(state, shooter, shooter.pos)).toBe(0);
		// Given the time to get there he is a contest again.
		expect(releaseContest(state, shooter, shooter.pos, 2)).toBeGreaterThan(0.5);
	});
});
