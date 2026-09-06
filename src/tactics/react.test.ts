import { describe, expect, it } from "vitest";
import { Rng } from "../rng/Rng";
import { generateTeam } from "../team/generate";
import { reactInTurn, type MatchPlan } from "./adjust";
import { buildCoachProfile } from "./coachProfile";
import { createMatchIntel, recordBeaten } from "./intel";
import type { Situation } from "./playSelect";

const team = generateTeam(new Rng("react"), { id: "t" });
const base = buildCoachProfile({ slots: team.depthChart.starters.slots, bench: team.depthChart.bench, attrs: team.attrs });
const profile = { ...base, adaptability: 100, formation: "sweep" as const };

const situation = (over: Partial<Situation> = {}): Situation => ({
	turn: 3,
	secondsLeftTurn: 500,
	secondsLeftMatch: 500,
	margin: 0,
	possessionsLeft: 10,
	ownPlayers: 7,
	oppPlayers: 7,
	wardenOrbitLoadRevs: 0,
	wardenFatigue: 0,
	sudden: false,
	unansweredAgainst: 0,
	oppHot: 0,
	...over,
});

const plan = (): MatchPlan => ({
	scout: { shelfThreat: 50, jabThreat: 50, wardenBlock: 50, spoutCollect: 50, pressPropensity: 50, discipline: 50, wardenStamina: 50, confidence: 0.5 },
	turnsSeen: 1,
	game: {
		formation: "sweep",
		pace: 0.5,
		shotMix: 0.5,
		exploit: null,
		protect: null,
		marks: {},
		press: "situational",
		contingencies: [{ when: "trailingBy", threshold: 3, move: { kind: "formation", to: "doubleShelf" } }],
		notes: [],
	},
	fired: [],
	notes: [],
	reactions: 0,
});

describe("in-Turn reactions", () => {
	it("fires a contingency once, pays the impose cost and writes a note", () => {
		const first = reactInTurn(profile, plan(), undefined, situation({ margin: -4 }), new Rng("r1"), () => null);
		expect(first.profile.formation).toBe("doubleShelf");
		expect(first.reorganise).toBe(true);
		expect(first.plan.fired).toEqual([0]);
		expect(first.plan.notes.length).toBe(1);
		const again = reactInTurn(first.profile, first.plan, undefined, situation({ margin: -4 }), new Rng("r2"), () => null);
		expect(again.reorganise).toBe(false);
		expect(again.plan.notes.length).toBe(1);
	});

	it("does nothing when no condition holds", () => {
		const out = reactInTurn(profile, plan(), undefined, situation(), new Rng("r3"), () => null);
		expect(out.profile).toEqual(profile);
		expect(out.plan.notes).toEqual([]);
	});

	it("moves the exploit to the most-beaten defender once the evidence is real", () => {
		const intel = createMatchIntel();
		for (let i = 0; i < 3; i++) recordBeaten(intel, "d2");
		const out = reactInTurn(profile, plan(), intel, situation(), new Rng("r4"), (id) => (id === "d2" ? "S2" : null));
		expect(out.plan.game?.exploit?.slot).toBe("S2");
	});

	it("is deterministic on its fork", () => {
		const a = reactInTurn(profile, plan(), undefined, situation({ margin: -4 }), new Rng("same"), () => null);
		const b = reactInTurn(profile, plan(), undefined, situation({ margin: -4 }), new Rng("same"), () => null);
		expect(a).toEqual(b);
	});
});
