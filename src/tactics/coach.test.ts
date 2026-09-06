import { describe, expect, it } from "vitest";
import { Rng } from "../rng/Rng";
import { labels } from "../rng/labels";
import { generateTeam } from "../team/generate";
import { NEUTRAL_COACH, generateCoach, imprintCoach } from "./coach";
import { buildCoachProfile } from "./coachProfile";
import { chooseAttackPlay, chooseDefencePlay, needOf, type Situation } from "./playSelect";
import { createMatchIntel, recordOppPlay } from "./intel";

const team = generateTeam(new Rng("coach"), { id: "t" });
const profile = buildCoachProfile({ slots: team.depthChart.starters.slots, bench: team.depthChart.bench, attrs: team.attrs });

const situation = (over: Partial<Situation> = {}): Situation => ({
	turn: 1,
	secondsLeftTurn: 600,
	secondsLeftMatch: 2400,
	margin: 0,
	possessionsLeft: 50,
	ownPlayers: 7,
	oppPlayers: 7,
	wardenOrbitLoadRevs: 0,
	wardenFatigue: 0,
	sudden: false,
	unansweredAgainst: 0,
	oppHot: 0,
	...over,
});

const share = (draws: number, pick: () => string): Record<string, number> => {
	const out: Record<string, number> = {};
	for (let i = 0; i < draws; i++) {
		const id = pick();
		out[id] = (out[id] ?? 0) + 1;
	}
	return out;
};

describe("coach identity", () => {
	it("generates deterministically on its own fork and inside the dial ranges", () => {
		const a = generateCoach(new Rng("x").fork(labels.genCoach("c1")), "c1");
		const b = generateCoach(new Rng("x").fork(labels.genCoach("c1")), "c1");
		expect(a).toEqual(b);
		expect(generateCoach(new Rng("x").fork(labels.genCoach("c2")), "c2")).not.toEqual(a);
		for (const k of ["tempo", "risk", "twoPoint", "press", "axis", "rotation", "discipline", "scouting", "imprint"] as const) {
			expect(a[k]).toBeGreaterThanOrEqual(0);
			expect(a[k]).toBeLessThanOrEqual(1);
		}
		expect(a.adaptability).toBeGreaterThanOrEqual(20);
		expect(a.adaptability).toBeLessThanOrEqual(88);
		expect(a.name.length).toBeGreaterThan(2);
	});

	it("the neutral coach is the identity on the personnel profile", () => {
		expect(imprintCoach(profile, NEUTRAL_COACH)).toEqual(profile);
	});

	it("imprint moves every dial monotonically toward the coach and never outside its clamp", () => {
		const fast = { ...NEUTRAL_COACH, tempo: 0.95, press: 0.95, rotation: 0.95, scouting: 0.9, imprint: 1 };
		const slow = { ...NEUTRAL_COACH, tempo: 0.05, press: 0.05, rotation: 0.05, scouting: 0.05, imprint: 1 };
		const half = { ...fast, imprint: 0.5 };
		const f = imprintCoach(profile, fast);
		const s = imprintCoach(profile, slow);
		const h = imprintCoach(profile, half);
		expect(f.tempo).toBeGreaterThan(h.tempo);
		expect(h.tempo).toBeGreaterThan(profile.tempo);
		expect(s.tempo).toBeLessThan(profile.tempo);
		expect(f.spoutPress).toBeGreaterThan(s.spoutPress);
		expect(f.subTightness).toBeLessThan(s.subTightness);
		expect(f.bandSwitch.fatigueTrigger).toBeLessThan(s.bandSwitch.fatigueTrigger);
		expect(f.scoutNoise).toBeLessThan(s.scoutNoise);
		for (const p of [f, s, h]) {
			expect(p.tempo).toBeGreaterThanOrEqual(0.1);
			expect(p.tempo).toBeLessThanOrEqual(0.95);
			expect(p.subTightness).toBeGreaterThanOrEqual(0.3);
			expect(p.subTightness).toBeLessThanOrEqual(0.85);
		}
	});

	it("a favoured formation only replaces an undemanding personnel choice at a strong imprint", () => {
		const base = { ...profile, formation: "sweep" as const };
		const fan = { ...NEUTRAL_COACH, favoured: "doubleShelf" as const, imprint: 0.8 };
		expect(imprintCoach(base, fan).formation).toBe("doubleShelf");
		expect(imprintCoach(base, { ...fan, imprint: 0.3 }).formation).toBe("sweep");
		expect(imprintCoach({ ...profile, formation: "highPivot" }, fan).formation).toBe("highPivot");
	});

	it("the playbook emphasis reshapes play frequencies", () => {
		const trailer = imprintCoach(profile, { ...NEUTRAL_COACH, playbook: { trail: 1.6, doubleShelf: 0.6 }, imprint: 1 });
		const rng = () => new Rng("book");
		const a = share(400, ((r) => () => chooseAttackPlay(profile, situation(), r))(rng()));
		const b = share(400, ((r) => () => chooseAttackPlay(trailer, situation(), r))(rng()));
		expect(b.trail ?? 0).toBeGreaterThan(a.trail ?? 0);
	});
});

describe("situation", () => {
	it("need is zero at a level score, positive when trailing, negative when leading, and grows as the clock runs down", () => {
		expect(needOf(situation())).toBe(0);
		const early = needOf(situation({ margin: -4, possessionsLeft: 40, secondsLeftMatch: 2000 }));
		const late = needOf(situation({ margin: -4, possessionsLeft: 6, secondsLeftMatch: 300 }));
		expect(early).toBeGreaterThan(0);
		expect(late).toBeGreaterThan(early);
		expect(needOf(situation({ margin: 4, possessionsLeft: 6, secondsLeftMatch: 300 }))).toBeLessThan(0);
	});

	it("a risk-averse coach calls fewer high-variance plays than a gambler", () => {
		const gambler = imprintCoach(profile, { ...NEUTRAL_COACH, risk: 0.95, imprint: 1 });
		const careful = imprintCoach(profile, { ...NEUTRAL_COACH, risk: 0.05, imprint: 1 });
		const risky = (p: typeof profile) => {
			const r = new Rng("risk");
			const s = share(400, () => chooseAttackPlay(p, situation(), r));
			return (s.trail ?? 0) + (s.wallAndGo ?? 0) + (s.doubleShelf ?? 0);
		};
		expect(risky(gambler)).toBeGreaterThan(risky(careful));
	});

	it("a run against settles a disciplined coach onto the meet", () => {
		const calm = imprintCoach(profile, { ...NEUTRAL_COACH, discipline: 0.95, imprint: 1 });
		const r1 = new Rng("run");
		const r2 = new Rng("run");
		const quiet = share(400, () => chooseAttackPlay(calm, situation(), r1));
		const run = share(400, () => chooseAttackPlay(calm, situation({ unansweredAgainst: 8 }), r2));
		expect(run.meet ?? 0).toBeGreaterThan(quiet.meet ?? 0);
	});

	it("the defence counters an attack that keeps opening with the double shelf", () => {
		const intel = createMatchIntel();
		for (let i = 0; i < 12; i++) recordOppPlay(intel, "doubleShelf");
		const r1 = new Rng("counter");
		const r2 = new Rng("counter");
		const blind = share(400, () => chooseDefencePlay(profile, situation(), r1));
		const read = share(400, () => chooseDefencePlay(profile, situation(), r2, intel));
		expect(read.spoutPress ?? 0).toBeGreaterThan(blind.spoutPress ?? 0);
	});
});
