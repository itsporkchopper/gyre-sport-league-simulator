/**
 * demo:match [--seed s] [--highlights] [--n N] [--no-pbp] [--json]
 *
 * Generates two teams from the seed, simulates, prints the summary, both box
 * scores and the play-by-play. With --n plays N nights of mirrored pairs from
 * a generated pool and prints the calibration band report.
 */

import { gyreEngine } from "../engine/engine";
import { buildRequest } from "./request";
import { playByPlayText } from "../pbp/render";
import { renderBoxScore, renderMatchSummary } from "../pbp/summary";
import { stableStringify } from "../replay/fingerprint";
import { Rng } from "../rng/Rng";
import { labels } from "../rng/labels";
import { generateLeague, generateTeam } from "../team/generate";
import { collectMatches } from "../calibrate/collect";
import { describe, measure } from "../calibrate/measure";
import { GYRE_TARGETS, summarizeReport } from "../calibrate/targets";
import type { Role } from "../engine/types";
import type { Team } from "../team/types";

const argv = process.argv.slice(2);
const flag = (f: string): boolean => argv.includes(f);
const opt = (f: string, d: string): string => {
	const i = argv.indexOf(f);
	return i >= 0 && argv[i + 1] ? argv[i + 1]! : d;
};
const seed = opt("--seed", "gyre");
const n = Number(opt("--n", "0"));

const ROLE_OF_SLOT: Record<string, Role> = { W: "warden", P1: "pivot", P2: "pivot", S1: "shelf", S2: "shelf", A: "anchor", R: "runner" };
const rolesOf = (t: Team): Record<string, Role> => {
	const out: Record<string, Role> = {};
	for (const [slot, id] of Object.entries(t.depthChart.starters.slots)) out[id] = ROLE_OF_SLOT[slot]!;
	return out;
};

if (n > 0) {
	const samples = collectMatches({ seed, n });
	const league = generateLeague(new Rng(seed).fork("league"), { teams: 16, spreadSd: 0.08 });
	void league;
	for (const s of samples) console.log(`#${String(s.i).padStart(3)}  ${String(s.homePts).padStart(2)}-${String(s.awayPts).padEnd(2)} ${s.method.padEnd(10)} scores ${s.scores} poss ${s.possessions} TO ${s.turnovers} fouls ${s.fouls} (maj ${s.majors})`);
	console.log("");
	console.log(summarizeReport(measure(samples, GYRE_TARGETS.match, seed, "demo nights")));
	const d = describe(samples);
	console.log(JSON.stringify(d, (_k, v) => (typeof v === "number" ? +v.toFixed(2) : v)));
} else {
	const rng = new Rng(seed);
	const home = generateTeam(rng.fork(labels.genTeam("home")), { id: "home", name: "Harbour Gyre", abbrev: "HAR" });
	const away = generateTeam(rng.fork(labels.genTeam("away")), { id: "away", name: "Northgate Keep", abbrev: "NOR" });
	const request = buildRequest(`demo:${seed}`, home, away);
	const { result, telemetry } = gyreEngine.simulateDetailed!(request, rng.fork(labels.match(`demo:${seed}`)));
	if (flag("--json")) {
		console.log(stableStringify(result));
	} else {
		const names = new Map<string, string>();
		for (const p of [...home.players, ...away.players]) names.set(p.id, p.name);
		const nameOf = (id: string): string => names.get(id) ?? id;
		const teamName = (side: "home" | "away"): string => (side === "home" ? home.name : away.name);
		console.log(renderMatchSummary(result, teamName).join("\n"));
		console.log("");
		console.log(renderBoxScore(result, nameOf, teamName).join("\n"));
		console.log(`ticks ${telemetry.ticks}, events ${result.events?.length ?? 0}, possessions ${telemetry.possessions.length}`);
		if (!flag("--no-pbp")) {
			console.log("");
			console.log(
				playByPlayText(result.events ?? [], {
					homeName: home.name,
					awayName: away.name,
					nameOf,
					roles: { ...rolesOf(home), ...rolesOf(away) },
					mode: flag("--highlights") ? "highlights" : "full",
				}),
			);
		}
	}
}
