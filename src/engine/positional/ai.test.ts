import { describe, expect, it } from "vitest";
import { deriveAttributes, makeComposites } from "../../attributes";
import { centerOf } from "../../attributes/centers";
import { bearingFromOffset, toPolar } from "../../geometry/angles";
import { Rng } from "../../rng/Rng";
import { fixtureRequest } from "../../../tests/fixtures/teams";
import { createEventSink } from "../events";
import { resolveRuleset } from "../ruleset";
import { buildPlayCall } from "../../tactics/playbook";
import { shotProbabilities } from "./actions/shot";
import { HELP_REACT_SEC, LOOK_KEEP, LOOK_STEP_SEC, MARK_STANDOFF, REACQUIRE_SEC } from "./constants";
import { contestDamp } from "./contest";
import { believedPosition, refreshMarks } from "./marks";
import { assignTargets, placeAt } from "./movement";
import { rosterTick } from "./roster";
import { decide, type Decision } from "./select";
import { createMatchState } from "./setup";
import { player, polarOf, radiusOf, type MatchState, type PlayerLive } from "./state";
import { ballValue, pScoreFrom, receiverValue, shotValue } from "./values";

const rs = resolveRuleset(undefined);
const flat = deriveAttributes(makeComposites(50));

const scene = (seed = "ai"): MatchState => {
	const state = createMatchState(fixtureRequest(seed), rs, new Rng(seed));
	for (const p of state.players.values()) p.attrs = { ...flat };
	state.heading = 0;
	state.dir = 1;
	state.t = 100;
	state.elapsedSec = 100;
	state.clock = rs.turnSeconds - 100;
	return state;
};

const slotOf = (state: MatchState, side: "home" | "away", slot: "W" | "P1" | "P2" | "S1" | "S2" | "A" | "R"): PlayerLive => player(state, state.teams[side].slots[slot]!);

const hold = (state: MatchState, c: PlayerLive): void => {
	state.possession = { side: c.side, startT: state.t, startHeading: state.heading, index: 1, shots: 0, passes: 0, openSec: 0, windowsSeen: 0 };
	state.ball = { kind: "held", by: c.id, heldSinceT: state.t, steps: 0, releaseUsed: false, actionEndT: null, action: null };
	state.teams[c.side].rushing = true;
	state.teams[c.side].holdHeading = state.heading;
};

describe("marking in the loop", () => {
	it("a shelf marker stands goal-side of where he believes his assigned mark is", () => {
		const state = scene();
		const carrier = slotOf(state, "away", "R");
		placeAt(carrier, 13, 180);
		hold(state, carrier);
		const mark = slotOf(state, "away", "S2");
		mark.attrs.lobShot = 80;
		const marker = slotOf(state, "home", "S1");
		marker.attrs.shadowing = 80;
		placeAt(mark, 10, bearingFromOffset(0, 1, -15));
		placeAt(marker, 12, 40);
		// The other pair stands well upstream so the markers have not crossed.
		placeAt(slotOf(state, "away", "S1"), 10, 300);
		placeAt(slotOf(state, "home", "S2"), 12, 300);
		refreshMarks(state, "home");
		expect(state.teams.home.marks.S1).toBe(mark.id);
		assignTargets(state);
		const believed = polarOf(believedPosition(mark, marker.attrs.shadowing, state.heading, state.dir, rs.practicalHalfAngleDeg));
		const target = polarOf(marker.target!);
		expect(target.bearing).toBeCloseTo(believed.bearing, 6);
		expect(target.r).toBeCloseTo(Math.max(1.6, believed.r - MARK_STANDOFF), 6);
	});

	it("a free defender helps on a carrier whose man has been beaten, after a beat", () => {
		const state = scene();
		const carrier = slotOf(state, "away", "P1");
		placeAt(carrier, 9, 0);
		hold(state, carrier);
		// Both home pivots are far from the carrier; the shelf marker is near and his mark is out of the cone.
		placeAt(slotOf(state, "home", "P1"), 6.5, 70);
		placeAt(slotOf(state, "home", "P2"), 7, -70);
		const helper = slotOf(state, "home", "S1");
		placeAt(helper, 10.5, 6);
		placeAt(slotOf(state, "away", "S2"), 10, 300);
		placeAt(slotOf(state, "home", "S2"), 12, 300);
		refreshMarks(state, "home");
		const mark = player(state, state.teams.home.marks.S1!);
		placeAt(mark, 10, bearingFromOffset(0, 1, -50));
		assignTargets(state);
		const before = polarOf(helper.target!);
		expect(Math.min(before.bearing, 360 - before.bearing)).toBeGreaterThan(1);
		state.t += HELP_REACT_SEC * 1.5;
		assignTargets(state);
		const after = polarOf(helper.target!);
		expect(after.bearing).toBeCloseTo(0, 6);
		expect(after.r).toBeLessThan(9);
	});
});

describe("what the carrier does with a look", () => {
	/** `n` decisions by the home S1 at `at`, the rest of his side parked in the empty half and the defence out of the play. */
	const choices = (n: number, set: (state: MatchState, c: PlayerLive) => void): Decision[] => {
		const out: Decision[] = [];
		for (let i = 0; i < n; i++) {
			const state = scene("look");
			const c = slotOf(state, "home", "S1");
			state.teams.home.onPitch.forEach((id, k) => placeAt(player(state, id), 11, 150 + k * 12));
			state.teams.away.onPitch.forEach((id, k) => placeAt(player(state, id), 16, 100 + k * 25));
			// The defending Warden is beaten: across the Ring from the Window.
			placeAt(slotOf(state, "away", "W"), 2.2, 180);
			hold(state, c);
			set(state, c);
			out.push(decide(state, c, new Rng(`look:${i}`)));
		}
		return out;
	};
	const share = (ds: Decision[], f: (d: Decision) => boolean): number => ds.filter(f).length / ds.length;

	it("takes an open shot with the Warden beaten, from the Cinder and from the shelf", () => {
		for (const r of [3.5, 5, 9]) {
			const ds = choices(100, (_, c) => placeAt(c, r, 0));
			expect(share(ds, (d) => d.kind === "shot"), `from ${r} m`).toBeGreaterThan(0.7);
		}
	});

	it("does not throw from the shelf with the Window gone: he finds the man who has the look", () => {
		let open = "";
		const ds = choices(100, (state, c) => {
			placeAt(c, 9.5, bearingFromOffset(0, 1, -75));
			const mate = slotOf(state, "home", "P1");
			placeAt(mate, 5.5, bearingFromOffset(0, 1, 5));
			open = mate.id;
		});
		expect(share(ds, (d) => d.kind === "shot")).toBe(0);
		expect(share(ds, (d) => d.kind === "pass" && d.to.id === open)).toBeGreaterThan(0.6);
	});

	it("does not hand the ball straight back when nothing has changed", () => {
		// Two men level with each other and the Window away: the one it came from is the worse pass.
		const back = (from: boolean): number => {
			let mate = "";
			const ds = choices(200, (state, c) => {
				placeAt(c, 11, 150);
				const m = slotOf(state, "home", "S2");
				placeAt(m, 11, 125);
				mate = m.id;
				// Late in the hold, when a swing pass is what he is looking for: on the catch he throws none and there is nothing to compare.
				if (state.ball.kind === "held") state.ball.heldSinceT = state.t - 2.4;
				if (from) state.lastPasser = { id: m.id, t: state.t, wall: false };
			});
			return share(ds, (d) => d.kind === "pass" && d.to.id === mate);
		};
		expect(back(true)).toBeLessThan(back(false));
	});

	it("a pass is dear on the catch and cheap at the deadline", () => {
		const passes = (heldSec: number): number =>
			share(choices(200, (state, c) => {
				placeAt(c, 11, 150);
				if (state.ball.kind === "held") state.ball.heldSinceT = state.t - heldSec;
			}), (d) => d.kind === "pass");
		expect(passes(2.4)).toBeGreaterThan(passes(0.4) + 0.2);
	});

	it("prices a shot now and the same shot a moment later alike", () => {
		const state = scene();
		const c = slotOf(state, "home", "S1");
		placeAt(slotOf(state, "away", "W"), 2.2, 180);
		placeAt(c, 5, 0);
		hold(state, c);
		const now = shotValue(state, c.pos, pScoreFrom(state, c, c.pos));
		expect(now).toBeGreaterThan(ballValue(state, c, c.pos, LOOK_STEP_SEC, 2, LOOK_KEEP));
	});
});

describe("the carrier's second beat", () => {
	it("values a receiver by his best next pass when he is not open himself", () => {
		const state = scene();
		const carrier = slotOf(state, "away", "A");
		placeAt(carrier, 12, 200);
		hold(state, carrier);
		const relay = slotOf(state, "away", "R");
		placeAt(relay, 11, bearingFromOffset(0, 1, 75));
		const shooter = slotOf(state, "away", "S1");
		placeAt(shooter, 9.5, bearingFromOffset(0, 1, 20)); // where the Window will be when two passes have been thrown
		for (const id of state.teams.home.onPitch) placeAt(player(state, id), 14, 120);
		const now = ballValue(state, relay, relay.pos, 0);
		const ahead = receiverValue(state, carrier, relay, relay.pos);
		expect(ahead).toBeGreaterThan(now);
	});

	it("discounts a receiver whose cone is about to close on him", () => {
		const state = scene();
		const carrier = slotOf(state, "away", "A");
		placeAt(carrier, 12, 200);
		hold(state, carrier);
		placeAt(slotOf(state, "home", "W"), 2.2, 180); // a real look to lose: the Warden is beaten
		const s = slotOf(state, "away", "S1");
		placeAt(s, 9.5, bearingFromOffset(0, 1, -10));
		const open = ballValue(state, s, s.pos, 1);
		placeAt(s, 9.5, bearingFromOffset(0, 1, -29));
		const closing = ballValue(state, s, s.pos, 1);
		expect(closing).toBeLessThan(open);
	});
});

describe("the Warden after a band switch", () => {
	it("blocks less while reacquiring", () => {
		const warden = { attrs: flat, bearing: 0, r: 2.2, fatigue: 0, distM: 7 };
		const geometry = { distanceM: 9, offsetDeg: 0, otherBlocker: null, shooterBearing: 0, rotationDegPerSec: 6 };
		const fresh = shotProbabilities(flat, 0, { ...geometry, warden }, rs);
		const lost = shotProbabilities(flat, 0, { ...geometry, warden: { ...warden, reacquiring: true } }, rs);
		expect(lost.pBlockWarden).toBeLessThan(fresh.pBlockWarden);
	});

	it("the defending Warden must reacquire when the attacking side switches bands", () => {
		const state = scene();
		const carrier = slotOf(state, "away", "R");
		placeAt(carrier, 13, 180);
		hold(state, carrier);
		const team = state.teams.away;
		const out = slotOf(state, "away", "W");
		const inc = slotOf(state, "away", "P1");
		placeAt(out, 3.6, 90);
		placeAt(inc, 4.2, 90);
		team.band = { out: out.id, in: inc.id, phase: "handoff", startedT: state.elapsedSec - 3, phaseT: state.elapsedSec - 2, reason: "tactical" };
		team.lastBandT = -1e9;
		rosterTick(state, createEventSink(), new Rng("band"), { onCrowding() {} }, false);
		expect(team.band).toBeNull();
		expect(inc.isWarden).toBe(true);
		const opposing = slotOf(state, "home", "W");
		expect(opposing.reacquireUntilT).toBeGreaterThan(state.t);
		expect(opposing.reacquireUntilT).toBeLessThan(state.t + 2 * REACQUIRE_SEC);
	});

	it("an eager coach times the switch to the cone, not to the call", () => {
		const trial = (headingOffset: number): string | null => {
			const state = scene();
			const team = state.teams.home;
			team.profile = { ...team.profile, bandSwitch: { ...team.profile.bandSwitch, eager: true } };
			const carrier = slotOf(state, "home", "R");
			placeAt(carrier, 13, 180);
			hold(state, carrier);
			team.attackCall = buildPlayCall("bandSwitchAttack", team.profile, 7);
			team.holdHeading = 0;
			team.rushing = false;
			state.heading = headingOffset;
			team.lastBandT = -1e9;
			team.nextSubCheckT = 0;
			rosterTick(state, createEventSink(), new Rng("band"), { onCrowding() {} }, true);
			return team.band?.reason ?? null;
		};
		// The shelf holds at offset 25 from the hold heading; with the heading 5 deg behind it the cone opens in seconds.
		expect(trial(0)).toBe("tactical");
		expect(trial(-90)).toBeNull();
	});
});

describe("foul trouble", () => {
	it("a defender on one major contests less, more so under a disciplined coach", () => {
		const d = { foulsMajor: 0 } as PlayerLive;
		expect(contestDamp(d, 0.5)).toBe(1);
		const trouble = { foulsMajor: 1 } as PlayerLive;
		expect(contestDamp(trouble, 0.5)).toBeLessThan(1);
		expect(contestDamp(trouble, 0.9)).toBeLessThan(contestDamp(trouble, 0.5));
	});
});

describe("clock management in the decision", () => {
	it("a side leading late in a Turn shoots less from the same spot", () => {
		const shotShare = (margin: number): number => {
			let shots = 0;
			for (let i = 0; i < 120; i++) {
				const state = scene(`clock:${i}`);
				state.clock = 25;
				state.score = margin > 0 ? [margin, 0] : [0, -margin];
				const c = slotOf(state, "home", "S1");
				placeAt(c, 9.5, bearingFromOffset(0, 1, 5));
				hold(state, c);
				for (const id of state.teams.away.onPitch) if (!player(state, id).isWarden) placeAt(player(state, id), 14, 150);
				c.reactUntilT = 0;
				if (decide(state, c, new Rng(`d:${i}`)).kind === "shot") shots += 1;
			}
			return shots / 120;
		};
		expect(shotShare(3)).toBeLessThan(shotShare(0));
		expect(shotShare(-3)).toBeGreaterThanOrEqual(shotShare(0));
	});
});

describe("state helpers", () => {
	it("radiusOf and toPolar agree", () => {
		expect(radiusOf({ x: 3, y: 4 })).toBe(5);
		expect(toPolar({ x: 0, y: 5 }).bearing).toBe(0);
		expect(centerOf("shadowing")).toBeGreaterThan(0);
	});
});
