import { describe, expect, it } from "vitest";
import { deriveAttributes, makeComposites } from "../attributes";
import { gyreEngine } from "../engine/engine";
import { Rng } from "../rng/Rng";
import { generateTeam } from "../team/generate";
import { SLOT_IDS, type SlotId } from "../team/types";
import { fixtureRequest } from "../../tests/fixtures/teams";
import { applyTacticsOverride, buildCoachProfile } from "./coachProfile";
import { ATTACK_VARIANTS, DEFENCE_VARIANTS, SWEEP_ATTACK, SWEEP_DEFENCE, composeFormation, validateFormation, withoutSlot } from "./formations";
import { createMatchIntel, playBandit, recordPossession } from "./intel";
import { rollNightForm } from "./nightForm";
import { PLAYS, buildPlayCall } from "./playbook";
import { chooseAttackPlay, chooseDefencePlay, type Situation } from "./playSelect";

const team = generateTeam(new Rng("tactics"), { id: "t" });
const profileInput = { slots: team.depthChart.starters.slots, bench: team.depthChart.bench, attrs: team.attrs };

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

describe("formations", () => {
	it("every base formation, variant and play override respects laws 6.1-6.3", () => {
		validateFormation(SWEEP_ATTACK);
		validateFormation(SWEEP_DEFENCE);
		for (const v of Object.values(ATTACK_VARIANTS)) validateFormation(composeFormation(SWEEP_ATTACK, v));
		for (const v of Object.values(DEFENCE_VARIANTS)) validateFormation(composeFormation(SWEEP_DEFENCE, v));
		for (const play of Object.values(PLAYS)) validateFormation(composeFormation(play.side === "attack" ? SWEEP_ATTACK : SWEEP_DEFENCE, play.formation));
		validateFormation(withoutSlot(SWEEP_ATTACK, "R"));
		validateFormation(withoutSlot(SWEEP_ATTACK, "S2"));
	});

	it("the Spout press keeps both pressers outside the Cinder line", () => {
		const f = composeFormation(SWEEP_DEFENCE, DEFENCE_VARIANTS.spoutPress);
		expect(f.A.r).toBeGreaterThan(8);
		expect(f.R.r).toBeGreaterThan(8);
	});

	it("rejects a formation with four inside the Cinder", () => {
		expect(() => validateFormation({ ...SWEEP_ATTACK, S1: { r: 7, offsetDeg: 0, mode: "track" } })).toThrow();
	});
});

describe("coach profile", () => {
	const profile = buildCoachProfile(profileInput);

	it("keeps every dial inside its band", () => {
		for (const k of ["tempo", "twoPointBias", "shelfEmphasis", "trailBias", "wallAndGo", "ownAxis", "shadeLead", "anchorEarly", "foulDiscipline", "spoutPress", "subTightness"] as const) {
			expect(profile[k]).toBeGreaterThanOrEqual(0);
			expect(profile[k]).toBeLessThanOrEqual(1);
		}
	});

	it("an empty override is the identity and each field moves what the sim reads", () => {
		expect(applyTacticsOverride(profile, {})).toEqual(profile);
		expect(applyTacticsOverride(profile, { shots: "twos" }).twoPointBias).toBe(0.8);
		expect(applyTacticsOverride(profile, { bandSwitch: "never" }).bandSwitch.orbitLoadTrigger).toBe(Number.POSITIVE_INFINITY);
		expect(applyTacticsOverride(profile, { defence: "press" }).spoutPress).toBe(0.85);
		expect(applyTacticsOverride(profile, { formation: "doubleShelf" }).formation).toBe("doubleShelf");
	});

	it("a six-man call drops the configured slot", () => {
		const call = buildPlayCall("meet", profile, 6);
		expect(Object.keys(call.targets)).toHaveLength(7);
		expect(call.rushLeadSec).toBeGreaterThan(8);
	});

	it("reaches every formation somewhere in a league", () => {
		const seen = new Set<string>();
		for (let i = 0; i < 60; i++) {
			const t = generateTeam(new Rng(`league:${i}`), { id: `t${i}` });
			seen.add(buildCoachProfile({ slots: t.depthChart.starters.slots, bench: t.depthChart.bench, attrs: t.attrs }).formation);
		}
		expect(seen.size).toBeGreaterThanOrEqual(3);
	});
});

describe("play selection", () => {
	const profile = buildCoachProfile(profileInput);

	it("is deterministic and exclusions zero out the seven-man plays", () => {
		const a = Array.from({ length: 20 }, (_, i) => chooseAttackPlay(profile, situation(), new Rng(`p:${i}`)));
		const b = Array.from({ length: 20 }, (_, i) => chooseAttackPlay(profile, situation(), new Rng(`p:${i}`)));
		expect(a).toEqual(b);
		for (let i = 0; i < 40; i++) {
			const play = chooseAttackPlay(profile, situation({ ownPlayers: 6 }), new Rng(`six:${i}`));
			expect(PLAYS[play].needsSeven).toBe(false);
			const def = chooseDefencePlay(profile, situation({ ownPlayers: 6 }), new Rng(`six:${i}`));
			expect(PLAYS[def].needsSeven).toBe(false);
		}
	});

	it("a second window favours the simple play", () => {
		const meets = (s: Situation): number => {
			let n = 0;
			for (let i = 0; i < 300; i++) if (chooseAttackPlay(profile, s, new Rng(`w:${i}`)) === "meet") n++;
			return n;
		};
		expect(meets(situation({ windowsSeen: 1 }))).toBeGreaterThan(meets(situation()));
	});

	it("an opponent in foul trouble lifts the Cinder plays", () => {
		const inside = (s: Situation): number => {
			let n = 0;
			for (let i = 0; i < 300; i++) {
				const play = chooseAttackPlay(profile, s, new Rng(`ft:${i}`));
				if (play === "meet" || play === "trail") n++;
			}
			return n;
		};
		expect(inside(situation({ oppInFoulTrouble: 1 }))).toBeGreaterThan(inside(situation()));
	});

	it("trailing late lifts the double shelf", () => {
		const count = (s: Situation): number => {
			let n = 0;
			for (let i = 0; i < 300; i++) if (chooseAttackPlay(profile, s, new Rng(`ds:${i}`)) === "doubleShelf") n++;
			return n;
		};
		expect(count(situation({ margin: -4, secondsLeftMatch: 120 }))).toBeGreaterThan(count(situation({ margin: 4, secondsLeftMatch: 120 })));
	});
});

describe("intel and night form", () => {
	it("the bandit shrinks toward 1 and is neutral when unused", () => {
		const intel = createMatchIntel();
		expect(playBandit(intel, "meet")).toBe(1);
		expect(playBandit(undefined, "meet")).toBe(1);
		recordPossession(intel, "meet", 2);
		const one = playBandit(intel, "meet");
		for (let i = 0; i < 20; i++) recordPossession(intel, "meet", 2);
		const many = playBandit(intel, "meet");
		expect(one).toBeGreaterThan(1);
		expect(many).toBeGreaterThan(one);
		expect(many).toBeLessThanOrEqual(1.3);
	});

	it("night form sums to zero over minutes and shrinks with consistency", () => {
		const attrs = deriveAttributes(makeComposites(50));
		const players = Array.from({ length: 12 }, (_, i) => ({ id: `p${i}`, attrs, minutesTarget: i < 7 ? 1900 : 700 }));
		const form = rollNightForm(new Rng("form"), players);
		let sum = 0;
		for (const p of players) sum += (form.get(p.id) ?? 0) * p.minutesTarget;
		expect(Math.abs(sum)).toBeLessThan(1e-9);
		const steady = deriveAttributes(makeComposites(80));
		const spread = (a: typeof attrs): number => {
			const xs = Array.from({ length: 400 }, (_, i) => rollNightForm(new Rng(`f:${i}`), [{ id: "a", attrs: a, minutesTarget: 1 }, { id: "b", attrs, minutesTarget: 1 }]).get("a") ?? 0);
			return Math.sqrt(xs.reduce((s, x) => s + x * x, 0) / xs.length);
		};
		expect(spread(steady)).toBeLessThan(spread(attrs));
	});
});

describe("presence-gated layers in a match", () => {
	it("intel, night form and adaptive plans change the match but stay deterministic", () => {
		const base = gyreEngine.simulate(fixtureRequest("g"), new Rng("layers"));
		const cfg = { tacticsConfig: { intel: true as const, nightForm: true as const, adaptive: true as const } };
		const on = gyreEngine.simulate(fixtureRequest("g", { home: cfg, away: cfg }), new Rng("layers"));
		const again = gyreEngine.simulate(fixtureRequest("g", { home: cfg, away: cfg }), new Rng("layers"));
		expect(on).toEqual(again);
		expect(on.events).not.toEqual(base.events);
		// The adaptive coach leaves notes at the interval and none exist without him.
		const notes = on.events!.filter((e) => e.kind === "plan");
		expect(notes.length).toBeGreaterThan(0);
		expect(notes.every((e) => e.kind === "plan" && Array.isArray(e.notes))).toBe(true);
		expect(base.events!.some((e) => e.kind === "plan")).toBe(false);
	});

	it("slot ids cover the seven roles", () => {
		expect(SLOT_IDS).toHaveLength(7);
		const s: SlotId = "W";
		expect(s).toBe("W");
	});
});
