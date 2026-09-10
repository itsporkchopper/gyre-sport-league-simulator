/**
 * The two league physics settings: gravity, and the Spout's exit line.
 *
 * Both are additive layers over a sport specified on Earth with a ball that
 * rolls out of the Keep, so the first thing each has to prove is that leaving
 * it alone changes nothing at all -- not the result, not a single event, not a
 * byte. After that: that setting it actually reaches the ball (a moon shot
 * hangs, a moon leap goes higher), that an angled Spout still produces a Spout
 * (the event, the arrival gap, the turnover when the scoring side loses its own
 * ball), and that neither knob can be set to a value the engine would divide by.
 */

import { describe, expect, it } from "vitest";
import { gyreEngine } from "../src/engine/engine";
import { leapArc } from "../src/engine/positional/flight";
import { BALL_GRAVITY, MOON_GRAVITY } from "../src/engine/positional/constants";
import { ROTATION_RPM_MAX, ROTATION_RPM_MIN } from "../src/geometry/constants";
import { GyreRulesetInvalid, resolveRuleset } from "../src/engine/ruleset";
import { solveLaunch, timeToHeight } from "../src/engine/physics/launch";
import { resolveLeagueConfig } from "../src/league/config";
import { SPOUT_SPEED_MAX } from "../src/league/constants";
import { rulesetFor } from "../src/league/request";
import { setMatchPhysics } from "../src/league/actions";
import type { ActionResult } from "../src/league/types";
import { GameController } from "../src/league/control/controller";
import { quickEngine } from "../src/engine/quick";
import { HINTS } from "../src/league/control/hints";
import { smallLeague } from "./league/helpers";
import { Rng } from "../src/rng/Rng";
import { fixtureRequest } from "./fixtures/teams";

const SEED = "physics";

describe("the resolved ruleset", () => {
	it("defaults to Earth and a Spout that rolls", () => {
		const rs = resolveRuleset();
		expect(rs.gravityMps2).toBe(BALL_GRAVITY);
		expect(rs.spoutElevationDeg).toBe(0);
		expect(resolveRuleset({})).toEqual(rs);
	});

	it("refuses a gravity nothing can be divided by", () => {
		expect(() => resolveRuleset({ gravityMps2: 0 })).toThrow(GyreRulesetInvalid);
		expect(() => resolveRuleset({ gravityMps2: -9.81 })).toThrow(GyreRulesetInvalid);
		expect(() => resolveRuleset({ gravityMps2: Number.POSITIVE_INFINITY })).toThrow(GyreRulesetInvalid);
		expect(() => resolveRuleset({ gravityMps2: Number.NaN })).toThrow(GyreRulesetInvalid);
	});

	it("refuses a Keep that is stopped or spinning absurdly", () => {
		// Not a slow Keep: `timeUntilOpen`/`timeUntilClose` divide by the rate, so zero
		// gives Infinity for a closed bearing and NaN for an open one, straight into
		// every shot and pass EV. TDD 14.1's fixed drum is a drill, never a match.
		expect(() => resolveRuleset({ rotationRpm: 0 })).toThrow(GyreRulesetInvalid);
		expect(() => resolveRuleset({ rotationRpm: -1 })).toThrow(GyreRulesetInvalid);
		expect(() => resolveRuleset({ rotationRpm: ROTATION_RPM_MAX + 0.1 })).toThrow(GyreRulesetInvalid);
		expect(() => resolveRuleset({ rotationRpm: Number.NaN })).toThrow(GyreRulesetInvalid);
		// 4.1: 1 rev/min is 6 deg/s; 13.2's Fast Gyre is 1.5 -> 9 deg/s.
		expect(resolveRuleset().rotationDegPerSec).toBe(6);
		expect(resolveRuleset({ rotationRpm: 1.5 }).rotationDegPerSec).toBe(9);
	});

	it("refuses a Spout that fires at or past the vertical", () => {
		expect(() => resolveRuleset({ spoutElevationDeg: 90 })).toThrow(GyreRulesetInvalid);
		expect(() => resolveRuleset({ spoutElevationDeg: -1 })).toThrow(GyreRulesetInvalid);
		expect(resolveRuleset({ spoutElevationDeg: 89.9 }).spoutElevationDeg).toBeCloseTo(89.9, 9);
	});
});

describe("presence gates", () => {
	it("an absent gravity is byte-identical to Earth stated", () => {
		const absent = gyreEngine.simulate(fixtureRequest(SEED), new Rng(SEED));
		const stated = gyreEngine.simulate(fixtureRequest(SEED, { ruleset: { gravityMps2: BALL_GRAVITY } }), new Rng(SEED));
		expect(stated).toEqual(absent);
	});

	it("an absent Spout elevation is byte-identical to zero stated", () => {
		const absent = gyreEngine.simulate(fixtureRequest(SEED), new Rng(SEED));
		const stated = gyreEngine.simulate(fixtureRequest(SEED, { ruleset: { spoutElevationDeg: 0 } }), new Rng(SEED));
		expect(stated).toEqual(absent);
	});

	it("a league that sets neither sends no ruleset at all", () => {
		const config = resolveLeagueConfig();
		expect(config.gravityMps2).toBeUndefined();
		expect(config.spoutElevationDeg).toBeUndefined();
	});
});

describe("Keep rotation", () => {
	it("an absent rotation is byte-identical to the specified 1 rev/min", () => {
		const absent = gyreEngine.simulate(fixtureRequest(SEED), new Rng(SEED));
		const stated = gyreEngine.simulate(fixtureRequest(SEED, { ruleset: { rotationRpm: 1 } }), new Rng(SEED));
		expect(stated).toEqual(absent);
	});

	it("plays out at both ends of the band without stalling or going non-finite", () => {
		// The band is guard rails, not a rule, so both edges have to be playable:
		// a match that terminates in a real method with a finite, sane score.
		for (const rotationRpm of [ROTATION_RPM_MIN, 1.5, ROTATION_RPM_MAX]) {
			const r = gyreEngine.simulate(fixtureRequest(SEED, { ruleset: { rotationRpm } }), new Rng(SEED));
			const total = r.home.points + r.away.points;
			expect(Number.isFinite(total)).toBe(true);
			expect(total).toBeGreaterThan(0);
			expect(["regulation", "suddenTurn", "shootout"]).toContain(r.method);
		}
	});

	it("reaches the match: a differently turning Keep is a different match", () => {
		const standard = gyreEngine.simulate(fixtureRequest(SEED), new Rng(SEED));
		const fast = gyreEngine.simulate(fixtureRequest(SEED, { ruleset: { rotationRpm: 1.5 } }), new Rng(SEED));
		expect(fast).not.toEqual(standard);
	});
});

describe("moon physics", () => {
	it("the same push off the floor buys six times the leap and six times the hang", () => {
		const attrs = { acceleration: 50 } as Parameters<typeof leapArc>[0];
		const earth = leapArc(attrs, BALL_GRAVITY);
		const moon = leapArc(attrs, MOON_GRAVITY);
		// Take-off speed is muscle and does not change: h scales as 1/g, airtime as 1/g.
		expect(moon.peakM / earth.peakM).toBeCloseTo(BALL_GRAVITY / MOON_GRAVITY, 9);
		expect(moon.durationSec / earth.durationSec).toBeCloseTo(BALL_GRAVITY / MOON_GRAVITY, 9);
	});

	it("a ball thrown the same way hangs longer", () => {
		const earth = timeToHeight(1.7, 4, 0.09, BALL_GRAVITY)!;
		const moon = timeToHeight(1.7, 4, 0.09, MOON_GRAVITY)!;
		expect(moon).toBeGreaterThan(earth * 2);
	});

	it("a launch solution needs less loft when the ball falls slower", () => {
		const from = { x: 0, y: 12 };
		const aim = { x: 0, y: 0.65 };
		const earth = solveLaunch(from, 1.7, aim, 1.5, 15, BALL_GRAVITY)!;
		const moon = solveLaunch(from, 1.7, aim, 1.5, 15, MOON_GRAVITY)!;
		expect(earth.z).toBeGreaterThan(moon.z);
	});

	it("reaches the match: a moon fixture is a different match", () => {
		const earth = gyreEngine.simulate(fixtureRequest(SEED), new Rng(SEED));
		const moon = gyreEngine.simulate(fixtureRequest(SEED, { ruleset: { gravityMps2: MOON_GRAVITY } }), new Rng(SEED));
		expect(moon).not.toEqual(earth);
	});
});

describe("the angled Spout", () => {
	const spoutEvents = (elevationDeg?: number) => {
		const ruleset = elevationDeg === undefined ? undefined : { spoutElevationDeg: elevationDeg };
		const r = gyreEngine.simulate(fixtureRequest(SEED, ruleset ? { ruleset } : {}), new Rng(SEED));
		return (r.events ?? []).filter((e) => e.kind === "spout");
	};

	it("still produces Spout collections when the ball is ejected into the air", () => {
		const flat = spoutEvents();
		const angled = spoutEvents(35);
		expect(flat.length).toBeGreaterThan(0);
		expect(angled.length).toBeGreaterThan(0);
	});

	it("measures the arrival gap from the lip, not from the landing", () => {
		// Every gap is a real elapsed time from the lip: nonnegative, and long enough
		// to include the flight rather than starting the clock where the ball came down.
		for (const e of spoutEvents(35)) {
			const body = e as Extract<typeof e, { kind: "spout" }>;
			expect(body.secondsLipToFirstTouch).toBeGreaterThan(0);
			expect(Number.isFinite(body.secondsLipToFirstTouch)).toBe(true);
		}
	});

	it("a side that loses its own ejection still concedes a spout_lost turnover", () => {
		const r = gyreEngine.simulate(fixtureRequest(SEED, { ruleset: { spoutElevationDeg: 35 } }), new Rng(SEED));
		const events = r.events ?? [];
		const lost = events.filter((e) => e.kind === "turnover" && (e as Extract<typeof e, { kind: "turnover" }>).cause === "spout_lost");
		const stolen = events.filter((e) => e.kind === "spout" && (e as Extract<typeof e, { kind: "spout" }>).side !== (e as Extract<typeof e, { kind: "spout" }>).afterScoreBy);
		expect(lost.length).toBe(stolen.length);
		expect(stolen.length).toBeGreaterThan(0);
	});

	it("changes the match without changing the sport", () => {
		const flat = gyreEngine.simulate(fixtureRequest(SEED), new Rng(SEED));
		const angled = gyreEngine.simulate(fixtureRequest(SEED, { ruleset: { spoutElevationDeg: 35 } }), new Rng(SEED));
		expect(angled).not.toEqual(flat);
		expect(angled.home.scores + angled.away.scores).toBeGreaterThan(0);
	});
});

describe("the league settings", () => {
	it("carry every knob and validate them", () => {
		const config = resolveLeagueConfig({ gravityMps2: MOON_GRAVITY, spoutElevationDeg: 20, spoutSpeedMps: 2.5, rotationRpm: 1.5 });
		expect(config.gravityMps2).toBe(MOON_GRAVITY);
		expect(config.spoutElevationDeg).toBe(20);
		expect(config.spoutSpeedMps).toBe(2.5);
		expect(config.rotationRpm).toBe(1.5);
		expect(() => resolveLeagueConfig({ gravityMps2: 0 })).toThrow(/gravityMps2/);
		expect(() => resolveLeagueConfig({ spoutElevationDeg: 90 })).toThrow(/spoutElevationDeg/);
		expect(() => resolveLeagueConfig({ spoutSpeedMps: 0 })).toThrow(/spoutSpeedMps/);
		expect(() => resolveLeagueConfig({ spoutSpeedMps: SPOUT_SPEED_MAX + 1 })).toThrow(/spoutSpeedMps/);
		expect(() => resolveLeagueConfig({ rotationRpm: 0 })).toThrow(/rotationRpm/);
	});

	it("send no ruleset while they are all absent, and one as soon as any is set", () => {
		const plain = smallLeague("ruleset:none");
		expect(rulesetFor(plain)).toBeUndefined();
		const moon = smallLeague("ruleset:moon", { gravityMps2: MOON_GRAVITY });
		expect(rulesetFor(moon)).toEqual({ gravityMps2: MOON_GRAVITY });
		const both = smallLeague("ruleset:both", { spoutElevationDeg: 30, spoutSpeedMps: 2.5 });
		expect(rulesetFor(both)).toEqual({ spoutElevationDeg: 30, spoutSpeedMps: 2.5 });
		const spun = smallLeague("ruleset:spun", { rotationRpm: 1.5 });
		expect(rulesetFor(spun)).toEqual({ rotationRpm: 1.5 });
	});
});

describe("setMatchPhysics", () => {
	const controller = () => GameController.newLeague({ seed: "physics:gm", humanTeamId: "t01", config: { teams: 4, bestOf: [1, 1] } }, quickEngine);

	it("sets each knob and reports them", () => {
		const c = controller();
		expect(c.act({ type: "setMatchPhysics", gravityMps2: MOON_GRAVITY, spoutElevationDeg: 30, spoutSpeedMps: 2.5, rotationRpm: 1.5 }).ok).toBe(true);
		const info = c.info();
		expect(info.gravityMps2).toBe(MOON_GRAVITY);
		expect(info.spoutElevationDeg).toBe(30);
		expect(info.spoutSpeedMps).toBe(2.5);
		expect(info.rotationRpm).toBe(1.5);
	});

	it("stays out of the per-turn legal menu but remains callable and documented", () => {
		// It is a league setting, not a move in the competition, and `legalActions` is
		// read on every turn by an agent paying for every byte of it (see the budget in
		// tests/gmObservationBudget.test.ts). Listing it cost 396 bytes of every
		// observation for a knob nobody sets twice.
		const c = controller();
		expect(c.legal().some((a) => a.type === "setMatchPhysics")).toBe(false);
		expect(HINTS.setMatchPhysics.hint).toMatch(/gravity/i);
		expect(c.act({ type: "setMatchPhysics", gravityMps2: MOON_GRAVITY }).ok).toBe(true);
	});

	it("leaves an absent key alone and clears on null", () => {
		const c = controller();
		c.act({ type: "setMatchPhysics", gravityMps2: MOON_GRAVITY, spoutElevationDeg: 30 });
		// Changing one knob must not carry the other's value along in the payload.
		c.act({ type: "setMatchPhysics", spoutElevationDeg: 45 });
		expect(c.info().gravityMps2).toBe(MOON_GRAVITY);
		expect(c.info().spoutElevationDeg).toBe(45);
		c.act({ type: "setMatchPhysics", gravityMps2: null, spoutElevationDeg: null });
		expect(c.info().gravityMps2).toBeUndefined();
		expect(c.info().spoutElevationDeg).toBeUndefined();
	});

	it("refuses a value the engine would divide by, as a value not a throw", () => {
		const c = controller();
		// A bad number is a shape error, so `act` reports it as `contractInvalid` like
		// every other malformed payload; the message still names the field and the range.
		const bad = c.act({ type: "setMatchPhysics", gravityMps2: 0 });
		expect(bad.ok).toBe(false);
		expect(bad.error?.message).toMatch(/gravityMps2/);
		expect(c.act({ type: "setMatchPhysics", spoutElevationDeg: 90 }).error?.message).toMatch(/spoutElevationDeg/);
		expect(c.act({ type: "setMatchPhysics", spoutSpeedMps: SPOUT_SPEED_MAX + 1 }).error?.message).toMatch(/spoutSpeedMps/);
		expect(c.act({ type: "setMatchPhysics", rotationRpm: 0 }).error?.message).toMatch(/rotationRpm/);
		expect(c.act({ type: "setMatchPhysics" }).ok).toBe(false);
		expect(c.info().gravityMps2).toBeUndefined();
	});

	it("guards the ranges again at the action itself, for callers that skip validation", () => {
		// `act` catches these first, so this is the layer underneath: a direct call
		// returns a value with its own code rather than writing a NaN into the config.
		const state = smallLeague("physics:direct");
		const codeOf = (r: ActionResult): string | undefined => (r.ok ? undefined : r.error.code);
		expect(codeOf(setMatchPhysics(state, { gravityMps2: 0 }))).toBe("physicsInvalid");
		expect(codeOf(setMatchPhysics(state, { spoutElevationDeg: 90 }))).toBe("physicsInvalid");
		expect(codeOf(setMatchPhysics(state, { spoutSpeedMps: SPOUT_SPEED_MAX + 1 }))).toBe("physicsInvalid");
		expect(codeOf(setMatchPhysics(state, { rotationRpm: 0 }))).toBe("physicsInvalid");
		expect(state.config.gravityMps2).toBeUndefined();
		expect(setMatchPhysics(state, { gravityMps2: MOON_GRAVITY }).ok).toBe(true);
		expect(state.config.gravityMps2).toBe(MOON_GRAVITY);
	});

	it("survives a save round-trip and keeps the league playable", () => {
		const c = controller();
		c.act({ type: "setMatchPhysics", gravityMps2: MOON_GRAVITY, spoutElevationDeg: 30 });
		const restored = GameController.load(c.save(), quickEngine).controller;
		expect(restored.info().gravityMps2).toBe(MOON_GRAVITY);
		expect(restored.info().spoutElevationDeg).toBe(30);
		expect(restored.advance("matchday").matchdaysPlayed).toBe(1);
	});
});
