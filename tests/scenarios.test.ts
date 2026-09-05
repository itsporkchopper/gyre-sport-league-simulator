/**
 * TDD Appendix B worked scenarios, ruled by the exact functions the match runs.
 */
import { describe, expect, it } from "vitest";
import { resolveRuleset } from "../src/engine/ruleset";
import {
	classifyFoul,
	ruleAdvantageLapse,
	ruleOccupancy,
	rulePossessionLimit,
	ruleShotValue,
	ruleStoppage,
	type RulingContext,
} from "../src/rules/rulings";

const rs = resolveRuleset();
const ctx: RulingContext = {
	cinderRadiusM: rs.cinderRadiusM,
	ringRadiusM: rs.ringRadiusM,
	collarRadiusM: rs.collarRadiusM,
	cinderOccupancy: rs.cinderOccupancy,
	insidePoints: rs.insidePoints,
	outsidePoints: rs.outsidePoints,
	practicalHalfAngleDeg: rs.practicalHalfAngleDeg,
};

const shot = (over: Partial<Parameters<typeof ruleShotValue>[1]>) =>
	ruleShotValue(ctx, {
		releaseRadiusM: 10,
		kicked: false,
		defenderPropelled: false,
		defenderTipped: false,
		stillShot: false,
		...over,
	});

const occupancy = (over: Partial<Parameters<typeof ruleOccupancy>[1]>) =>
	ruleOccupancy(ctx, {
		radii: [2.2, 6, 7, 10, 11, 13, 12],
		playingBall: false,
		passingThrough: false,
		wearsBands: false,
		radiusM: 7.5,
		suspended: false,
		forcedIn: false,
		...over,
	});

const foul = (over: Partial<Parameters<typeof classifyFoul>[1]>) =>
	classifyFoul(ctx, {
		type: "holding",
		victimShootingOrOpenInCinder: false,
		preventedShot: false,
		offenderPriorMajors: 0,
		offenderPriorDissent: 0,
		victimOffsetDeg: 90,
		highContactDismissal: false,
		...over,
	});

describe("Appendix B", () => {
	it("B.1 the tipped two-pointer stays two", () => {
		expect(shot({ releaseRadiusM: 10, defenderTipped: true })).toEqual({ points: 2, deflected: false, tipped: true, kicked: false });
	});

	it("B.2 the block that goes in is one point to the attackers, deflected", () => {
		expect(shot({ releaseRadiusM: 10, defenderPropelled: true })).toMatchObject({ points: 1, deflected: true });
	});

	it("B.3 the fourth player: crowding when playing the ball, nothing when passing through", () => {
		// Warden + two pivots inside; a runner sprints through at 5 m.
		const radii = [2.2, 6, 7, 5, 11, 13, 12];
		expect(occupancy({ radii, radiusM: 5, playingBall: true })).toEqual({ zone: "cinder", foulType: "crowding" });
		expect(occupancy({ radii, radiusM: 5, passingThrough: true })).toBeNull();
		const ruling = foul({ type: "crowding" });
		expect(ruling.class).toBe("minor");
		expect(ruling.sanction).toBe("freePass");
	});

	it("B.4 a bandless teammate diving into the Ring is crowding even beside the Warden", () => {
		expect(occupancy({ radii: [2.2, 2.6, 7, 10, 11, 13, 12], radiusM: 2.6, wearsBands: false })).toEqual({
			zone: "ring",
			foulType: "crowding",
		});
	});

	it("B.5 the lodged ball counts and the clock stops for the apparatus", () => {
		expect(shot({ releaseRadiusM: 9 }).points).toBe(2);
		expect(ruleStoppage({ majorFoul: false, injury: false, ballOverCoping: false, apparatusFault: true })).toBe("apparatus");
	});

	it("B.6 the step-in that produces a shot is crowding, major, Still Shot and exclusion", () => {
		const radii = [2.2, 6, 7, 7.4, 11, 13, 12];
		expect(occupancy({ radii, radiusM: 7.4, playingBall: true })).toEqual({ zone: "cinder", foulType: "crowding" });
		const ruling = foul({ type: "crowding", preventedShot: true });
		expect(ruling).toMatchObject({ class: "major", sanction: "stillShotExclusion", exclusion: true, dismissal: false });
		// Released before the second step landed inside: one point, no foul.
		expect(shot({ releaseRadiusM: 7.9 }).points).toBe(1);
	});

	it("B.7 the Warden's arm inside the Throat is plugging, major, always", () => {
		expect(occupancy({ radiusM: 1.4, wearsBands: true })).toEqual({ zone: "collar", foulType: "plugging" });
		expect(foul({ type: "plugging" })).toMatchObject({ class: "major", exclusion: true });
	});

	it("B.8 the stalled drum stops the clock", () => {
		expect(ruleStoppage({ majorFoul: false, injury: false, ballOverCoping: false, apparatusFault: true })).toBe("apparatus");
	});
});

describe("section 7 laws", () => {
	it("two majors by one player is a dismissal (8.1)", () => {
		expect(foul({ type: "plugging", offenderPriorMajors: 1 })).toMatchObject({ dismissal: true, sanction: "dismissal" });
	});

	it("holding inside the cone on a shooter is major; outside it is minor (7.8 table)", () => {
		expect(foul({ type: "holding", victimShootingOrOpenInCinder: true, victimOffsetDeg: 5 })).toMatchObject({ class: "major", inCone: true });
		expect(foul({ type: "holding", victimOffsetDeg: 120 })).toMatchObject({ class: "minor", inCone: false });
	});

	it("warden contact is always major (5.5)", () => {
		expect(foul({ type: "wardenContact" }).class).toBe("major");
	});

	it("advantage lapses after four seconds or a change of hands (8.2)", () => {
		expect(ruleAdvantageLapse(3.9, false)).toBe(false);
		expect(ruleAdvantageLapse(4, false)).toBe(true);
		expect(ruleAdvantageLapse(1, true)).toBe(true);
	});

	it("kicked balls and Still Shots are one point (3.2, 4.2, 9.4)", () => {
		expect(shot({ kicked: true, releaseRadiusM: 12 }).points).toBe(1);
		expect(shot({ stillShot: true }).points).toBe(1);
	});

	it("shot value follows the take-off point (6.5)", () => {
		expect(shot({ releaseRadiusM: 8.2 }).points).toBe(2);
		expect(shot({ releaseRadiusM: 8.0 }).points).toBe(1);
	});

	it("four-and-four: whichever limit first (3.3)", () => {
		expect(rulePossessionLimit(4.1, 2, 4, 4)).toBe("seconds");
		expect(rulePossessionLimit(2, 5, 4, 4)).toBe("steps");
		expect(rulePossessionLimit(4, 4, 4, 4)).toBeNull();
	});

	it("occupancy is suspended after a Still Shot or contested Spout (9.3, 9.4)", () => {
		const radii = [2.2, 6, 7, 5, 11, 13, 12];
		expect(occupancy({ radii, radiusM: 5, playingBall: true, suspended: true })).toBeNull();
	});

	it("dissent is minor first and major thereafter", () => {
		expect(foul({ type: "dissent" }).class).toBe("minor");
		expect(foul({ type: "dissent", offenderPriorDissent: 1 }).class).toBe("major");
	});
});
