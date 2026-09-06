import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const gm = (args: string[], input?: string): { status: number | null; stdout: string; stderr: string } => {
	const r = spawnSync(process.execPath, ["--import", "tsx", "src/cli/gm.ts", ...args], { encoding: "utf8", input, timeout: 120_000 });
	return { status: r.status, stdout: r.stdout, stderr: r.stderr };
};
const json = (s: string): unknown => JSON.parse(s);

describe("gm CLI", () => {
	const dir = mkdtempSync(join(tmpdir(), "gyre-gm-"));
	const save = join(dir, "league.json");

	it("help is a JSON document naming every verb and action", () => {
		const r = gm(["help"]);
		expect(r.status).toBe(0);
		const doc = json(r.stdout) as { verbs: { name: string }[]; actions: Record<string, unknown>; advanceModes: unknown[] };
		expect(doc.verbs.map((v) => v.name)).toContain("advance");
		expect(Object.keys(doc.actions)).toContain("draftPick");
		expect(doc.advanceModes.length).toBe(6);
	});

	it("new -> observe -> act -> advance -> undo, with pure reads leaving the file byte-identical", () => {
		const created = gm(["new", save, "--seed", "cli", "--team", "t02", "--teams", "8", "--engine", "quick"]);
		expect(created.status, created.stderr).toBe(0);
		expect(existsSync(save)).toBe(true);
		const before = readFileSync(save);
		const obs = gm(["observe", save, "--sections", "clock,you", "--compact"]);
		expect(obs.status).toBe(0);
		const o = json(obs.stdout) as { clock: { humanTeamId: string }; you: { teamId: string } };
		expect(o.clock.humanTeamId).toBe("t02");
		expect(o.you.teamId).toBe("t02");
		for (const verb of [["legal"], ["standings"], ["schedule"], ["leaders"], ["history"], ["info"], ["news"], ["trades", "--top", "1"], ["inspect", "t02-01"]]) {
			const r = gm([verb[0]!, save, ...verb.slice(1)]);
			expect(r.status, `${verb[0]} ${r.stderr}`).toBe(0);
		}
		expect(readFileSync(save).equals(before)).toBe(true);

		const rejected = gm(["act", save, '{"type":"waive","playerId":"t01-01"}']);
		expect(rejected.status).toBe(0);
		expect((json(rejected.stdout) as { ok: boolean }).ok).toBe(false);
		expect(readFileSync(save).equals(before)).toBe(true);
		const strict = gm(["act", save, '{"type":"waive","playerId":"t01-01"}', "--strict"]);
		expect(strict.status).toBe(4);

		const acted = gm(["act", save, '{"type":"setTactics","tactics":{"tempo":"fast"}}']);
		expect(acted.status, acted.stderr).toBe(0);
		expect((json(acted.stdout) as { ok: boolean }).ok).toBe(true);
		const afterAct = readFileSync(save);
		expect(afterAct.equals(before)).toBe(false);

		const adv = gm(["advance", save, "matchday"]);
		expect(adv.status, adv.stderr).toBe(0);
		const report = json(adv.stdout) as { matchdaysPlayed: number; yourResults: { fixtureId: string }[] };
		expect(report.matchdaysPlayed).toBe(1);
		const box = gm(["box", save, report.yourResults[0]!.fixtureId]);
		expect(box.status).toBe(0);
		expect((json(box.stdout) as { home: { lines: unknown[] } }).home.lines.length).toBeGreaterThan(6);
		const pbp = gm(["pbp", save, report.yourResults[0]!.fixtureId]);
		expect((json(pbp.stdout) as { error?: string }).error).toMatch(/quick engine/);

		const undone = gm(["undo", save]);
		expect(undone.status, undone.stderr).toBe(0);
		expect(readFileSync(save).equals(afterAct)).toBe(true);
	});

	it("exits 2 on an unknown verb and 3 on a missing save", () => {
		expect(gm(["dance", save]).status).toBe(2);
		expect(gm(["observe", join(dir, "missing.json")]).status).toBe(3);
		expect(gm(["new", save, "--seed", "x", "--engine", "quick"]).status).toBe(2);
	});

	it("repl reads verbs from stdin and prints one JSON line per command", () => {
		const script = ['observe --sections clock', 'legal', 'act {"type":"setAutoMode","on":true}', 'act {"type":"waive"}', 'bogus', '.quit', ''].join("\n");
		const r = gm(["repl", save], script);
		expect(r.status, r.stderr).toBe(0);
		const lines = r.stdout.trim().split("\n");
		expect(lines.length).toBe(5);
		const parsed = lines.map((l) => json(l) as { cmd: string; ok: boolean });
		expect(parsed.map((p) => p.cmd)).toEqual(["observe", "legal", "act", "act", "bogus"]);
		expect(parsed.map((p) => p.ok)).toEqual([true, true, true, false, false]);
		const saved = json(readFileSync(save, "utf8")) as { state: { autoMode?: true } };
		expect(saved.state.autoMode).toBe(true);
	});

	it("a sharded advance is byte-identical to the inline one", () => {
		const a = join(dir, "a.json");
		const b = join(dir, "b.json");
		expect(gm(["new", a, "--seed", "shard", "--teams", "8", "--engine", "quick"]).status).toBe(0);
		expect(gm(["new", b, "--seed", "shard", "--teams", "8", "--engine", "quick"]).status).toBe(0);
		expect(gm(["advance", a, "week", "--shards", "1"]).status).toBe(0);
		const sharded = gm(["advance", b, "week", "--shards", "3"]);
		expect(sharded.status, sharded.stderr).toBe(0);
		expect(readFileSync(a).equals(readFileSync(b))).toBe(true);
	});
});
