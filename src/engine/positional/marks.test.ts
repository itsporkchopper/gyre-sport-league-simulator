import { describe, expect, it } from "vitest";
import { deriveAttributes, makeComposites } from "../../attributes";
import { centerOf } from "../../attributes/centers";
import { bearingFromOffset, toPolar, toVec } from "../../geometry/angles";
import { Rng } from "../../rng/Rng";
import { fixtureRequest } from "../../../tests/fixtures/teams";
import { resolveRuleset } from "../ruleset";
import { MARK_DRIFT_DEG } from "./constants";
import { assignMarks, believedPosition, chooseCut } from "./marks";
import { createMatchState } from "./setup";
import { player } from "./state";

const centre = centerOf("shadowing");
const heading = 90;
const dir = 1 as const;
const half = 30;

describe("defender attention", () => {
	const mark = (offset: number) => ({ pos: toVec({ r: 10, bearing: bearingFromOffset(heading, dir, offset) }), vel: { x: 0, y: 0 } });

	it("drifts toward the leading edge, fully on the trailing half of the cone", () => {
		const trailing = toPolar(believedPosition(mark(-15), centre, heading, dir, half));
		const outside = toPolar(believedPosition(mark(-60), centre, heading, dir, half));
		expect(trailing.bearing - bearingFromOffset(heading, dir, -15)).toBeCloseTo(MARK_DRIFT_DEG, 6);
		expect(outside.bearing - bearingFromOffset(heading, dir, -60)).toBeCloseTo(0.3 * MARK_DRIFT_DEG, 6);
	});

	it("shrinks with shadowing and never reverses", () => {
		const drift = (shadowing: number): number => toPolar(believedPosition(mark(-15), shadowing, heading, dir, half)).bearing - bearingFromOffset(heading, dir, -15);
		expect(drift(centre + 20)).toBeLessThan(drift(centre));
		expect(drift(centre - 20)).toBeGreaterThan(drift(centre));
		expect(drift(100)).toBeGreaterThanOrEqual(0);
	});

	it("leads a moving mark above the centre and lags it below", () => {
		const moving = { pos: { x: 0, y: 10 }, vel: { x: 2, y: 0 } };
		const at = believedPosition(moving, centre, heading, dir, half);
		const good = believedPosition(moving, centre + 20, heading, dir, half);
		const poor = believedPosition(moving, centre - 20, heading, dir, half);
		expect(good.x).toBeGreaterThan(at.x);
		expect(poor.x).toBeLessThan(at.x);
	});
});

describe("getting open", () => {
	const rs = { practicalHalfAngleDeg: half, rotationDegPerSec: 6, cinderRadiusM: 8 };
	const formation = { r: 10, bearing: bearingFromOffset(heading, dir, -40) };
	const base = { formation, current: null, marker: null, heading, dir, rs, windowTiming: centerOf("windowTiming", "S"), tolDeg: 15, exploitBonus: 0 };

	it("stays on the formation target when unmarked", () => {
		expect(chooseCut(base)).toEqual({ at: formation, held: false });
	});

	it("cuts away from a marker sitting on the formation target", () => {
		const marker = toVec({ r: 9, bearing: formation.bearing });
		const cut = chooseCut({ ...base, marker });
		expect(cut.at.bearing).not.toBe(formation.bearing);
		expect(cut.at.r).toBe(formation.r);
		expect(cut.held, "there was nothing to hold").toBe(false);
	});

	it("keeps the current cut unless another is clearly better", () => {
		const marker = toVec({ r: 9, bearing: formation.bearing });
		const first = chooseCut({ ...base, marker });
		const again = chooseCut({ ...base, marker, current: first.at });
		expect(again.at).toEqual(first.at);
		// And says so: the hysteresis is the only thing that knows a stride from a break.
		expect(again.held).toBe(true);
	});
});

describe("mark assignment", () => {
	it("puts the best shadower on the biggest threat, ties by id", () => {
		const state = createMatchState(fixtureRequest("marks"), resolveRuleset(undefined), new Rng("marks"));
		const home = state.teams.home;
		const away = state.teams.away;
		const flat = deriveAttributes(makeComposites(50));
		for (const id of [...home.onPitch, ...away.onPitch]) player(state, id).attrs = { ...flat };
		player(state, away.slots.S2!).attrs.lobShot = 80;
		player(state, home.slots.S1!).attrs.shadowing = 80;
		const marks = assignMarks(state, "home");
		expect(marks.S1).toBe(away.slots.S2);
		expect(marks.S2).toBe(away.slots.S1);
		expect(marks.P2).toBe(away.slots.R);
	});
});
