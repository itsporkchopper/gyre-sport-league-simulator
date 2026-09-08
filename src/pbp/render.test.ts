import { describe, expect, it } from "vitest";
import { gyreEngine } from "../engine/engine";
import { MATCH_EVENT_KINDS, type MatchEvent } from "../engine/events";
import { Rng } from "../rng/Rng";
import { clockWord, mmss } from "./format";
import { edgeWord, inferRole } from "./labels";
import { renderPlayByPlay } from "./render";
import { BANKS } from "./phrases";
import { renderBoxScore, renderMatchSummary } from "./summary";
import { fixtureRequest } from "../../tests/fixtures/teams";

const opts = { homeName: "Home", awayName: "Away", nameOf: (id: string) => id.toUpperCase() };

describe("play-by-play renderer", () => {
	const result = gyreEngine.simulate(fixtureRequest(), new Rng("pbp"));
	const events = result.events!;

	it("is pure and deterministic", () => {
		expect(renderPlayByPlay(events, opts)).toEqual(renderPlayByPlay(events, opts));
	});

	it("highlights are a subset of the full call", () => {
		const full = new Set(renderPlayByPlay(events, opts));
		const hl = renderPlayByPlay(events, { ...opts, mode: "highlights" });
		expect(hl.length).toBeGreaterThan(10);
		expect(hl.length).toBeLessThan(full.size);
		for (const line of hl) expect(full.has(line), line).toBe(true);
	});

	it("renders every event kind without leaving a slot unfilled", () => {
		const seen = new Set(events.map((e) => e.kind));
		const lines = renderPlayByPlay(events, opts);
		for (const line of lines) expect(line, line).not.toMatch(/\{\w+\}/);
		// Kinds that never occur in this match are exercised by a synthetic stream.
		const synthetic: MatchEvent[] = MATCH_EVENT_KINDS.filter((k) => !seen.has(k)).map((kind) => syntheticEvent(kind));
		const extra = renderPlayByPlay(synthetic, opts);
		for (const line of extra) expect(line, line).not.toMatch(/\{\w+\}/);
	});

	it("speaks in clock positions and edges", () => {
		expect(clockWord(120)).toBe("four");
		expect(clockWord(0)).toBe("twelve");
		expect(mmss(754)).toBe("12:34");
		expect(edgeWord(5)).toBe("dead centre of the cone");
		expect(edgeWord(20)).toBe("on the leading edge");
		expect(edgeWord(-20)).toBe("on the trailing edge");
		expect(edgeWord(50)).toBe("outside the cone");
		expect(inferRole(2.5, 0, 0)).toBe("warden");
		expect(inferRole(13, 180, 0)).toBe("anchor");
	});

	it("names the offender, their team, the foul and the sanction on every foul call", () => {
		const base = { t: 10, turn: 1 as const, clock: 890, heading: 60, score: [1, 0] as [number, number] };
		const cases: MatchEvent[] = [
			{ ...base, kind: "foul", side: "away", offender: "a1", victim: "h1", class: "minor", type: "holding", inCone: false, sanction: "freePass" },
			{ ...base, kind: "foul", side: "away", offender: "a1", class: "minor", type: "crowding", inCone: false, sanction: "freePass" },
			{ ...base, kind: "foul", side: "home", offender: "h3", victim: "a2", class: "major", type: "wardenContact", inCone: true, sanction: "stillShotExclusion" },
			{ ...base, kind: "foul", side: "home", offender: "h3", victim: "a2", class: "major", type: "highContact", inCone: true, sanction: "dismissal" },
		];
		const lines = cases.map((e) => renderPlayByPlay([e], opts)[0]!);
		for (const [i, line] of lines.entries()) {
			const e = cases[i]! as Extract<MatchEvent, { kind: "foul" }>;
			expect(line, line).toContain(opts.nameOf(e.offender));
			expect(line, line).toContain(e.side === "home" ? "Home" : "Away");
			expect(line, line).toMatch(e.class === "major" ? /Major: clock stopped, Still Shot to/ : /Minor: free pass to/);
			expect(line, line).toContain(e.side === "home" ? "Away" : "Home");
		}
		expect(lines[0]).toMatch(/holding/i);
		expect(lines[1]).toMatch(/crowding/i);
		expect(lines[2]).toMatch(/warden contact/i);
		expect(lines[2]).toContain("to the bench for two minutes");
		expect(lines[3]).toMatch(/high contact/i);
		expect(lines[3]).toContain("dismissed for the match");
	});

	it("says the Arbiter is playing advantage instead of promising a free pass", () => {
		const base = { t: 10, turn: 1 as const, clock: 890, heading: 60, score: [1, 0] as [number, number] };
		const held: MatchEvent[] = [
			{ ...base, kind: "foul", side: "away", offender: "a1", victim: "h1", class: "minor", type: "pushing", inCone: false, sanction: "freePass" },
			{ ...base, kind: "advantage", side: "home" },
		];
		const line = renderPlayByPlay(held, opts)[0]!;
		expect(line).toContain("plays advantage");
		expect(line).not.toContain("free pass to Home");
	});

	it("prints a box score and a summary with the section 12.2 block", () => {
		const box = renderBoxScore(result, opts.nameOf, (s) => (s === "home" ? "Home" : "Away"));
		expect(box.length).toBeGreaterThan(20);
		const summary = renderMatchSummary(result, (s) => (s === "home" ? "Home" : "Away"));
		expect(summary.some((l) => l.includes("points per revolution"))).toBe(true);
		expect(summary.some((l) => l.includes("spout retention"))).toBe(true);
	});
});

const syntheticEvent = (kind: MatchEvent["kind"]): MatchEvent => {
	const base = { t: 10, turn: 1 as const, clock: 890, heading: 60, score: [1, 0] as [number, number] };
	const attempt = { side: "home" as const, player: "h1", value: 2, radiusM: 10, radiusBin: 10, offsetDeg: 5, offsetBin: 5, inCone: true, kicked: false };
	switch (kind) {
		case "turnStart":
			return { ...base, kind, direction: "cw", durationSec: 900 };
		case "turnEnd":
			return { ...base, kind, lines: {} };
		case "spin":
			return { ...base, kind, spoutHeading: 180 };
		case "spout":
			return { ...base, kind, side: "home", player: "h1", contested: true, secondsLipToFirstTouch: 1.2, afterScoreBy: "away" };
		case "pass":
			return { ...base, kind, side: "home", from: "h1", to: "h2", distanceM: 8, complete: false };
		case "wallPass":
			return { ...base, kind, side: "home", from: "h1", to: "h2", distanceM: 14, complete: true, copingBearing: 90 };
		case "catch":
			return { ...base, kind, side: "home", player: "h1", radiusM: 9, bearing: 30, loose: true };
		case "drop":
			return { ...base, kind, side: "home", player: "h1" };
		case "release":
		case "recover":
			return { ...base, kind, side: "home", player: "h1" };
		case "carry":
			return { ...base, kind, side: "home", player: "h1", steps: 3, seconds: 1.2, fromRadiusM: 10, toRadiusM: 9 };
		case "shot":
			return { ...base, kind, outcome: "rim", ...attempt };
		case "score":
			return { ...base, kind, points: 1, headingAtEntry: 60, deflected: true, ...attempt };
		case "turnover":
			return { ...base, kind, side: "home", player: "h1", cause: "coping_out" };
		case "foul":
			return { ...base, kind, side: "away", offender: "a1", victim: "h1", class: "major", type: "wardenContact", inCone: true, sanction: "stillShotExclusion" };
		case "advantage":
			return { ...base, kind, side: "home", lapsed: true };
		case "freePass":
			return { ...base, kind, side: "home", taker: "h1", radiusM: 9, bearing: 30 };
		case "stillShot":
			return { ...base, kind, side: "home", shooter: "h1", made: false, context: "shootout", bearing: 30 };
		case "spoutRestart":
			return { ...base, kind, contested: true };
		case "clockStop":
			return { ...base, kind, reason: "injury" };
		case "clockStart":
			return { ...base, kind };
		case "band":
			return { ...base, kind, side: "home", outgoing: "h1", incoming: "h2", botched: true };
		case "sub":
			return { ...base, kind, side: "home", out: "h1", in: "h9" };
		case "play":
			return { ...base, kind, side: "home", attack: "meet", defence: "axisDefence" };
		case "plan":
			return { ...base, kind, side: "home", turn: 1, notes: ["rest the Warden"] };
		case "exclusionStart":
			return { ...base, kind, side: "home", player: "h1", untilT: 130 };
		case "exclusionEnd":
		case "dismissal":
			return { ...base, kind, side: "home", player: "h1" };
		case "injury":
			return { ...base, kind, side: "home", player: "h1", severity: "knock" };
		case "matchEnd":
			return { ...base, kind, winner: "home", method: "shootout" };
	}
};

describe("the call reads the situation", () => {
	const score = (over: Partial<Extract<MatchEvent, { kind: "score" }>> = {}): MatchEvent => ({
		kind: "score",
		t: 10,
		turn: 3,
		clock: 60,
		heading: 0,
		score: [20, 19],
		side: "home",
		player: "h1",
		points: 2,
		value: 2,
		radiusM: 10,
		radiusBin: 10,
		offsetDeg: 5,
		offsetBin: 0,
		inCone: true,
		kicked: false,
		deflected: false,
		tipped: false,
		headingAtEntry: 0,
		...over,
	});

	it("does not read a blowout as a tight finish, nor the reverse", () => {
		const tight = renderPlayByPlay([score({ score: [20, 19] })], opts)[0]!;
		const gone = renderPlayByPlay([score({ score: [40, 12] })], opts)[0]!;
		expect(tight).not.toBe(gone);
		expect(gone).toMatch(/decided|gone|record/i);
	});

	it("keeps the plain call when the moment is ordinary", () => {
		// First Turn, wide margin still inside the blowout line: nothing special.
		const line = renderPlayByPlay([score({ turn: 1, clock: 600, score: [8, 4] })], opts)[0]!;
		expect(line).not.toMatch(/decided|gone|record|matters/i);
	});

	it("calls a run only once one side has scored enough of them unanswered", () => {
		// Chasing from 0-6, so the margin never reaches the blowout line and the
		// run is the situation that reads.
		const events: MatchEvent[] = [];
		for (let i = 0; i < 4; i++) events.push(score({ turn: 1, clock: 600 - i, points: 1, value: 1, radiusM: 5, score: [i + 1, 6], t: 10 + i }));
		const lines = renderPlayByPlay(events, opts);
		expect(lines[0]).not.toMatch(/run|not stopped|keep coming|Another/i);
		expect(lines[1]).not.toMatch(/run|not stopped|keep coming|Another/i);
		expect(lines.slice(2).filter((l) => /run|not stopped|keep coming|Another/i.test(l)).length).toBeGreaterThan(0);
	});

	it("resets the run when the other side answers", () => {
		const events: MatchEvent[] = [
			score({ turn: 1, clock: 600, points: 1, value: 1, radiusM: 5, score: [1, 6], t: 10 }),
			score({ turn: 1, clock: 599, points: 1, value: 1, radiusM: 5, score: [2, 6], t: 11 }),
			score({ turn: 1, clock: 598, points: 1, value: 1, radiusM: 5, score: [2, 7], t: 12, side: "away", player: "a1" }),
			score({ turn: 1, clock: 597, points: 1, value: 1, radiusM: 5, score: [3, 7], t: 13 }),
		];
		const lines = renderPlayByPlay(events, opts);
		expect(lines[3]).not.toMatch(/not stopped|keep coming|on a run|Another/i);
	});

	it("gives every bank a match leans on more than a pair of sentences", () => {
		for (const bank of ["pass", "carry", "score1", "score2", "catchLoose", "shotWide", "foulWithVictim"] as const) {
			expect(BANKS[bank].length, bank).toBeGreaterThanOrEqual(5);
		}
	});

	it("keeps every situational bank a variant of a real one", () => {
		for (const id of Object.keys(BANKS)) {
			if (!id.includes(".")) continue;
			expect(Object.keys(BANKS), id).toContain(id.split(".")[0]);
		}
	});
});
