import { describe, expect, it } from "vitest";
import { resolveComposites } from "../../src/attributes/composites";
import { KNOCK_KEYS, MAJORS_ACCUMULATION_THRESHOLD } from "../../src/league/constants";
import { disciplineFor } from "../../src/league/discipline";
import { advanceMatchday, advanceToPhase } from "../../src/league/engine";
import { matchdaySquad } from "../../src/league/availability";
import { prepareFixture } from "../../src/league/request";
import { emptyPlayerLine } from "../../src/stats/fold";
import { engine, smallLeague } from "./helpers";

describe("availability", () => {
	it("omits injured and suspended players, ticks them down over the club's fixtures, and keeps the squad at 7..12", () => {
		const s = smallLeague("avail");
		advanceToPhase(s, engine, "regularSeason");
		const t = s.teamIds[0]!;
		const roster = s.teams[t]!.roster;
		const hurt = roster[0]!;
		const banned = roster[1]!;
		s.careers[hurt]!.injury = { kind: "minor", matchesOut: 2, season: 1, fixtureId: "x" };
		s.careers[banned]!.suspension = { matchesOut: 1, reason: "dismissal" };
		const squad = matchdaySquad(s, t);
		expect(squad.players.length).toBe(12);
		expect(squad.players.map((p) => p.id)).not.toContain(hurt);
		expect(squad.players.map((p) => p.id)).not.toContain(banned);
		expect(squad.lineup.bench.length).toBeLessThanOrEqual(5);
		advanceMatchday(s, engine);
		expect(s.careers[hurt]!.injury!.matchesOut).toBe(1);
		expect(s.careers[banned]!.suspension).toBeUndefined();
		advanceMatchday(s, engine);
		expect(s.careers[hurt]!.injury).toBeUndefined();
	});

	it("fields injured players only when fewer than seven are fit, with the emergency knock in the composites", () => {
		const s = smallLeague("emergency");
		advanceToPhase(s, engine, "regularSeason");
		const t = s.teamIds[0]!;
		const roster = s.teams[t]!.roster;
		for (const pid of roster.slice(0, 8)) s.careers[pid]!.injury = { kind: "minor", matchesOut: 3, season: 1, fixtureId: "x" };
		const squad = matchdaySquad(s, t);
		expect(squad.players.length).toBe(7);
		expect(squad.emergency.length).toBe(1);
		const fixture = s.active!.fixtures.find((f) => f.home === t || f.away === t)!;
		const prepared = prepareFixture(s, fixture, "regular");
		const side = fixture.home === t ? prepared.request.home : prepared.request.away;
		const em = side.roster.find((p) => p.playerId === squad.emergency[0])!;
		const plain = resolveComposites(s.players[em.playerId]!.raw, s.players[em.playerId]!.anthro);
		for (const k of KNOCK_KEYS) expect(em.composites[k]).toBeLessThan(plain[k]);
		const healthy = side.roster.find((p) => p.playerId !== em.playerId)!;
		expect(healthy.composites).toEqual(resolveComposites(s.players[healthy.playerId]!.raw, s.players[healthy.playerId]!.anthro));
	});

	it("a dismissal earns a one-match ban and majors accumulate to another", () => {
		const line = emptyPlayerLine("p", "home", true);
		line.dismissed = true;
		line.foulsMajor = 2;
		expect(disciplineFor(line, 0)).toEqual({ majorsAfter: 2, suspension: { matchesOut: 1, reason: "dismissal" } });
		const clean = emptyPlayerLine("p", "home", true);
		clean.foulsMajor = 1;
		expect(disciplineFor(clean, MAJORS_ACCUMULATION_THRESHOLD - 1)).toEqual({ majorsAfter: MAJORS_ACCUMULATION_THRESHOLD, suspension: { matchesOut: 1, reason: "accumulation" } });
		expect(disciplineFor(clean, 0)).toEqual({ majorsAfter: 1 });
	});
});
