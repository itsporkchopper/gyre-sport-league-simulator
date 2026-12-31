import { describe, expect, it } from "vitest";
import { fixtureRequest } from "../../../tests/fixtures/teams";
import { offsetFromHeading } from "../../geometry/angles";
import { Rng } from "../../rng/Rng";
import { resolveRuleset } from "../ruleset";
import { PICKUP_SEC, PICKUP_SWING, RUN_LOOK_MIN, RUN_REST_SEC, SHOW_SAFE_P } from "./constants";
import { assignTargets, foresee } from "./movement";
import { createMatchState } from "./setup";
import { dist, player, polarOf, vecOf, type MatchState, type PlayerLive } from "./state";
import { decide } from "./select";
import { chooseBreak, chooseClears, chooseShow, pickUps, throwSafe, updateRuns, type Run } from "./runs";

const place = (p: PlayerLive, r: number, bearing: number): void => {
	p.pos = vecOf({ r, bearing });
	p.vel = { x: 0, y: 0 };
};

/** Home on the ball in its shape, the defence parked behind the Keep, the Window at bearing 0. */
const attack = (): { state: MatchState; carrier: PlayerLive } => {
	const state = createMatchState(fixtureRequest("runs"), resolveRuleset(), new Rng("runs"));
	state.phase = "play";
	state.heading = 0;
	const at = (slot: "W" | "P1" | "P2" | "S1" | "S2" | "A" | "R", r: number, b: number): PlayerLive => {
		const p = player(state, state.teams.home.slots[slot]!);
		place(p, r, b);
		p.mode = "formation";
		return p;
	};
	at("W", 2.25, 100);
	at("P1", 6.5, 35);
	at("P2", 6.5, 325);
	at("S2", 10, 320);
	at("A", 13, 180);
	at("R", 12, 90);
	const carrier = at("S1", 10, 40);
	state.teams.away.onPitch.forEach((id, i) => place(player(state, id), 14, 150 + i * 10));
	state.possession = { ...state.possession, side: "home" };
	state.ball = { kind: "held", by: carrier.id, sinceT: state.t, heldSinceT: state.t } as unknown as MatchState["ball"];
	return { state, carrier };
};

const breakOf = (state: MatchState): Run => state.teams.home.runs.find((r) => r.kind === "break")!;

describe("the break", () => {
	it("sends a man to a spot in front of the Window worth throwing to, and his target is the spot", () => {
		const { state, carrier } = attack();
		const run = chooseBreak(state, "home", carrier)!;
		expect(run).not.toBeNull();
		expect(run.id).not.toBe(carrier.id);
		expect(run.worth).toBeGreaterThan(RUN_LOOK_MIN * SHOW_SAFE_P);
		expect(Math.abs(offsetFromHeading(polarOf(run.at).bearing, state.heading, state.dir))).toBeLessThan(35);
		assignTargets(state);
		expect(player(state, breakOf(state).id).target).toEqual(breakOf(state).at);
	});

	it("does not run where the defence already is", () => {
		const { state, carrier } = attack();
		const open = chooseBreak(state, "home", carrier)!;
		state.teams.away.onPitch.forEach((id, i) => place(player(state, id), 3.6 + i * 0.9, (i % 3) * 8 - 8));
		const met = chooseBreak(state, "home", carrier);
		expect(met === null || met.worth < open.worth).toBe(true);
	});

	it("keeps everyone but the Pivots out of the Cinder", () => {
		const { state, carrier } = attack();
		for (const slot of ["P1", "P2"] as const) player(state, state.teams.home.slots[slot]!).mode = "ball";
		const run = chooseBreak(state, "home", carrier);
		if (run) expect(polarOf(run.at).r).toBeGreaterThan(state.rs.cinderRadiusM);
	});

	it("is given up when the defence gets there first", () => {
		const { state } = attack();
		updateRuns(state, "home");
		const run = breakOf(state);
		state.t = state.teams.home.runNextT + 0.01;
		state.teams.away.onPitch.forEach((id, i) => place(player(state, id), polarOf(run.at).r - 0.9 + (i % 2) * 0.3, polarOf(run.at).bearing + (i - 3) * 5));
		updateRuns(state, "home");
		expect(state.teams.home.runs.some((r) => r.id === run.id && dist(r.at, run.at) < 0.1)).toBe(false);
	});

	it("ends, and the side rests before the next", () => {
		const { state } = attack();
		updateRuns(state, "home");
		const last = Math.max(...state.teams.home.runs.map((r) => r.untilT));
		state.t = last + 0.01;
		updateRuns(state, "home");
		expect(state.teams.home.runs).toEqual([]);
		state.t += RUN_REST_SEC + 0.01;
		updateRuns(state, "home");
		expect(breakOf(state)).toBeDefined();
	});

	it("is led to its spot and not past it", () => {
		const { state } = attack();
		updateRuns(state, "home");
		const run = breakOf(state);
		const p = player(state, run.id);
		expect(dist(foresee(state, p, 0.4), run.at)).toBeLessThan(dist(p.pos, run.at));
		expect(foresee(state, p, 10)).toEqual(expect.objectContaining({ x: expect.closeTo(run.at.x, 6), y: expect.closeTo(run.at.y, 6) }));
	});

	it("is waited for: the carrier's hold ends when the throw would meet the man", () => {
		const { state, carrier } = attack();
		const run = chooseBreak(state, "home", carrier)!;
		const wait = 0.5;
		state.teams.home.runs = [{ ...run, worth: 3, arriveT: state.t + wait + dist(carrier.pos, run.at) / 12 }];
		const held = Array.from({ length: 40 }, (_, i) => decide(state, carrier, new Rng(`wait:${i}`))).filter((d) => d.kind === "hold");
		expect(held.length).toBeGreaterThan(30);
		for (const d of held) if (d.kind === "hold") expect(d.untilT - state.t).toBeCloseTo(wait, 5);
	});
});

describe("the men round it", () => {
	it("clears a teammate whose marker is in the way of a break, and nobody else", () => {
		const { state, carrier } = attack();
		const run = chooseBreak(state, "home", carrier)!;
		const mate = player(state, state.teams.home.slots[run.id === state.teams.home.slots.S2 ? "P2" : "S2"]!);
		place(mate, polarOf(run.at).r, polarOf(run.at).bearing + 8);
		expect(chooseClears(state, "home", carrier, run)).toEqual([]);
		state.teams.away.marks = { S2: mate.id };
		place(player(state, state.teams.away.slots.S2!), polarOf(run.at).r - 1, polarOf(run.at).bearing + 8);
		const clear = chooseClears(state, "home", carrier, run).find((r) => r.id === mate.id)!;
		expect(clear.kind).toBe("clear");
		expect(dist(clear.at, run.at)).toBeGreaterThan(dist(mate.pos, run.at));
	});

	it("shows for a carrier who is short of time with every throw covered, and not for one who is fine", () => {
		const { state, carrier } = attack();
		expect(chooseShow(state, "home", carrier, 0)).toBeNull();
		// The one man already close enough to be safe is busy elsewhere.
		player(state, state.teams.home.slots.P1!).mode = "ball";
		const mates = state.teams.home.onPitch.filter((id) => id !== carrier.id && id !== state.teams.home.slots.P1).map((id) => player(state, id));
		mates.forEach((m, i) => {
			const d = player(state, state.teams.away.onPitch[i]!);
			d.pos = { x: m.pos.x + (carrier.pos.x - m.pos.x) * 0.15, y: m.pos.y + (carrier.pos.y - m.pos.y) * 0.15 };
		});
		const best = Math.max(...mates.map((m) => throwSafe(state, carrier, m, m.pos)));
		expect(best).toBeLessThan(SHOW_SAFE_P);
		const show = chooseShow(state, "home", carrier, 3)!;
		expect(show.kind).toBe("show");
		expect(throwSafe(state, carrier, player(state, show.id), show.at)).toBeGreaterThan(best);
	});
});

describe("the defence's answer", () => {
	it("picks up a breaking Pivot with the nearest free defender, after a beat, and stays with him", () => {
		const { state } = attack();
		const pivot = player(state, state.teams.home.slots.P1!);
		const at = vecOf({ r: 4.8, bearing: 5 });
		state.teams.home.runs = [{ kind: "break", id: pivot.id, at, startT: state.t, arriveT: state.t + 1, untilT: state.t + 2, by: null, worth: 0.5 }];
		const d = player(state, state.teams.away.slots.P1!);
		place(d, 6, 350);
		d.mode = "formation";
		expect(pickUps(state, "away").size).toBe(0);
		state.t += PICKUP_SEC * (1 + PICKUP_SWING);
		expect(pickUps(state, "away").get(d.id)).toBe(pivot);
		place(player(state, state.teams.away.slots.R!), 4.8, 5);
		expect(pickUps(state, "away").get(d.id)).toBe(pivot);
	});
});
