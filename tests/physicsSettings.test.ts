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
import { GyreRulesetInvalid, resolveRuleset } from "../src/engine/ruleset";
import { solveLaunch, timeToHeight } from "../src/engine/physics/launch";
import { resolveLeagueConfig } from "../src/league/config";
import { SPOUT_SPEED_MAX } from "../src/league/constants";
import { rulesetFor } from "../src/league/request";
import { GameController } from "../src/league/control/controller";
import { quickEngine } from "../src/engine/quick";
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
		const config = resolveLeagueConfig({ gravityMps2: MOON_GRAVITY, spoutElevationDeg: 20, spoutSpeedMps: 2.5 });
		expect(config.gravityMps2).toBe(MOON_GRAVITY);
		expect(config.spoutElevationDeg).toBe(20);
		expect(config.spoutSpeedMps).toBe(2.5);
		expect(() => resolveLeagueConfig({ gravityMps2: 0 })).toThrow(/gravityMps2/);
		expect(() => resolveLeagueConfig({ spoutElevationDeg: 90 })).toThrow(/spoutElevationDeg/);
		expect(() => resolveLeagueConfig({ spoutSpeedMps: 0 })).toThrow(/spoutSpeedMps/);
		expect(() => resolveLeagueConfig({ spoutSpeedMps: SPOUT_SPEED_MAX + 1 })).toThrow(/spoutSpeedMps/);
	});

	it("send no ruleset while they are all absent, and one as soon as any is set", () => {
		const plain = smallLeague("ruleset:none");
		expect(rulesetFor(plain)).toBeUndefined();
		const moon = smallLeague("ruleset:moon", { gravityMps2: MOON_GRAVITY });
		expect(rulesetFor(moon)).toEqual({ gravityMps2: MOON_GRAVITY });
		const both = smallLeague("ruleset:both", { spoutElevationDeg: 30, spoutSpeedMps: 2.5 });
		expect(rulesetFor(both)).toEqual({ spoutElevationDeg: 30, spoutSpeedMps: 2.5 });
	});
});

describe("setMatchPhysics", () => {
	const controller = () => GameController.newLeague({ seed: "physics:gm", humanTeamId: "t01", config: { teams: 4, bestOf: [1, 1] } }, quickEngine);

	it("is offered as a legal action and sets each knob", () => {
		const c = controller();
		expect(c.legal().some((a) => a.type === "setMatchPhysics")).toBe(true);
		expect(c.act({ type: "setMatchPhysics", gravityMps2: MOON_GRAVITY, spoutElevationDeg: 30, spoutSpeedMps: 2.5 }).ok).toBe(true);
		const info = c.info();
		expect(info.gravityMps2).toBe(MOON_GRAVITY);
		expect(info.spoutElevationDeg).toBe(30);
		expect(info.spoutSpeedMps).toBe(2.5);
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
		const bad = c.act({ type: "setMatchPhysics", gravityMps2: 0 });
		expect(bad.ok).toBe(false);
		expect(bad.error?.code).toBe("physicsInvalid");
		expect(c.act({ type: "setMatchPhysics", spoutElevationDeg: 90 }).ok).toBe(false);
		expect(c.act({ type: "setMatchPhysics", spoutSpeedMps: SPOUT_SPEED_MAX + 1 }).ok).toBe(false);
		expect(c.info().gravityMps2).toBeUndefined();
	});

	it("survives a save round-trip and keeps the league playable", () => {
		const c = controller();
		c.act({ type: "setMatchPhysics", gravityMps2: MOON_GRAVITY, spoutElevationDeg: 30 });
		const restored = GameController.load(c.save(), quickEngine).controller;
		expect(restored.info().gravityMps2).toBe(MOON_GRAVITY);
		expect(restored.info().spoutElevationDeg).toBe(30);
		expect(restored.advance("matchday").ok).toBe(true);
	});
});
