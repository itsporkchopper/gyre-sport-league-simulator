import { describe, expect, it } from "vitest";
import { centerOf } from "../../attributes/centers";
import { LANE_WIDTH_M, SPACING_M } from "./constants";
import { chooseSpacing, laneOccluded, spacingScore, type SpacingInput } from "./spacing";
import { vecOf } from "./state";

const formation = { r: 10, bearing: 90 };
const base: SpacingInput = {
	formation,
	current: null,
	tolDeg: 15,
	dir: 1,
	carrier: null,
	teammates: [],
	opponents: [],
	laneReading: centerOf("laneReading", "P"),
	vision: centerOf("vision", "P"),
	role: "P",
};

describe("spacing", () => {
	it("an empty pitch is the formation point, scored at zero", () => {
		expect(chooseSpacing(base)).toEqual({ at: formation, held: false });
		expect(spacingScore(base, formation, 0) + 0).toBe(0);
	});

	it("a teammate on the formation point pushes the player along the arc to at least SPACING_M", () => {
		const chosen = chooseSpacing({ ...base, teammates: [vecOf(formation)] }).at;
		expect(chosen.bearing).not.toBe(formation.bearing);
		expect(Math.hypot(vecOf(chosen).x - vecOf(formation).x, vecOf(chosen).y - vecOf(formation).y)).toBeGreaterThanOrEqual(SPACING_M);
	});

	it("an occluded lane from the carrier moves the receiver to a clear one", () => {
		const carrier = vecOf({ r: 6, bearing: 90 });
		const between = vecOf({ r: 8, bearing: 90 });
		expect(laneOccluded(carrier, vecOf(formation), [between])).toBe(true);
		const chosen = chooseSpacing({ ...base, carrier, opponents: [between] }).at;
		expect(chosen.bearing).not.toBe(formation.bearing);
		expect(laneOccluded(carrier, vecOf(chosen), [between])).toBe(false);
	});

	it("a lane through the Keep is no lane", () => {
		expect(laneOccluded(vecOf({ r: 6, bearing: 90 }), vecOf({ r: 6, bearing: 270 }), [])).toBe(true);
		expect(laneOccluded(vecOf({ r: 6, bearing: 90 }), vecOf({ r: 6, bearing: 120 }), [])).toBe(false);
	});

	it("an opponent beside the lane, outside its width, does not occlude it", () => {
		const from = { x: 0, y: 6 };
		const to = { x: 0, y: 12 };
		expect(laneOccluded(from, to, [{ x: LANE_WIDTH_M + 0.1, y: 9 }])).toBe(false);
		expect(laneOccluded(from, to, [{ x: LANE_WIDTH_M - 0.1, y: 9 }])).toBe(true);
		expect(laneOccluded(from, to, [{ x: 0, y: 13 }])).toBe(false);
	});

	it("the crowding swing is the identity at the measured centre", () => {
		const crowded = { ...base, teammates: [vecOf({ r: 10, bearing: 95 })] };
		const atCentre = spacingScore(crowded, formation, 0);
		const above = spacingScore({ ...crowded, laneReading: crowded.laneReading + 25 }, formation, 0);
		const below = spacingScore({ ...crowded, laneReading: crowded.laneReading - 25 }, formation, 0);
		expect(atCentre).toBeLessThan(0);
		expect(above).toBeLessThan(atCentre);
		expect(below).toBeGreaterThan(atCentre);
		expect(above - atCentre).toBeCloseTo(atCentre - below, 9);
	});

	it("keeps the current point unless another is clearly better", () => {
		const current = chooseSpacing({ ...base, teammates: [vecOf(formation)] }).at;
		// The teammate steps off the formation point by a hair: the held point is kept within hysteresis.
		const nudged = { ...base, teammates: [vecOf({ r: 10, bearing: 90.5 })], current };
		// And the answer says it was kept, which is what tells a stride from a break upstream.
		expect(chooseSpacing(nudged)).toEqual({ at: current, held: true });
		// With nobody there the formation point is worth clearly more than the held one.
		expect(chooseSpacing({ ...base, current })).toEqual({ at: formation, held: false });
	});

	it("is deterministic and never leaves the tolerance", () => {
		for (const bearing of [0, 45, 133, 270, 359]) {
			const i = { ...base, formation: { r: 10, bearing }, teammates: [vecOf({ r: 10, bearing })], opponents: [vecOf({ r: 10, bearing: bearing + 10 })] };
			const a = chooseSpacing(i).at;
			const b = chooseSpacing(i).at;
			expect(a).toEqual(b);
			const delta = Math.abs(((a.bearing - bearing + 540) % 360) - 180);
			expect(delta).toBeLessThanOrEqual(15 + 1e-9);
		}
	});
});
