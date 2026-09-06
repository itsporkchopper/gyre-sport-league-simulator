import { describe, expect, it } from "vitest";
import { gyreEngine } from "../src/engine/engine";
import { GameController } from "../src/league/control/controller";

describe("GM on the positional engine", () => {
	it("plays one matchday of a four-club league and keeps play-by-play for the human fixture only", { timeout: 180_000 }, () => {
		const c = GameController.newLeague({ seed: "pos", humanTeamId: "t01", config: { teams: 4, playoffTeams: 2, eventWindow: 1 } }, gyreEngine);
		const report = c.advance("matchday");
		expect(report.matchdaysPlayed).toBe(1);
		expect(report.yourResults.length).toBe(1);
		const mine = report.yourResults[0]!.fixtureId;
		const box = c.boxScore(mine)!;
		expect(box.home.lines.length + box.away.lines.length).toBe(24);
		expect(box.home.lines.filter((l) => l.min > 0).length).toBeGreaterThanOrEqual(7);
		expect(box.hasEvents).toBe(true);
		const pbp = c.playByPlay(mine)!;
		expect(pbp.lines.length).toBeGreaterThan(5);
		const boxes = Object.values(c.state().active!.boxScores);
		expect(boxes.length).toBe(2);
		for (const b of boxes) expect(b.events !== undefined).toBe(b.home === "t01" || b.away === "t01");
	});
});
