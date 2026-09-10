/**
 * demo:match [--seed s] [--highlights] [--n N] [--no-pbp] [--json]
 *              [--moon | --gravity g] [--spout-elevation deg] [--spout-speed mps] [--rotation-rpm rev]
 *
 * Generates two teams from the seed, simulates, prints the summary, both box
 * scores and the play-by-play. With --n plays N nights of mirrored pairs from
 * a generated pool and prints the calibration band report.
 *
 * The two physics flags are for looking at the sport under other conditions,
 * one match at a time. They apply to the single-match path only: the --n path
 * measures against the TDD 14 bands, which are Earth's, and a moon night
 * measured against them would be reporting a FAIL for having been asked for.
 */

import { gyreEngine } from "../engine/engine";
import { MOON_GRAVITY } from "../engine/positional/constants";
import type { GyreRuleset } from "../engine/ruleset";
import { orUsage, parseFlags, UsageError } from "../cli/args";
import { buildRequest } from "./request";
import { playByPlayText } from "../pbp/render";
import { renderAdvancedBox, renderBoxScore, renderMatchSummary } from "../pbp/summary";
import { stableStringify } from "../replay/fingerprint";
import { Rng } from "../rng/Rng";
import { labels } from "../rng/labels";
import { generateLeague, generateTeam } from "../team/generate";
import { collectMatches } from "../calibrate/collect";
import { describe, measure } from "../calibrate/measure";
import { GYRE_TARGETS, summarizeReport } from "../calibrate/targets";
import type { Role } from "../engine/types";
import type { Team } from "../team/types";

const USAGE = "demo:match [--seed s] [--highlights] [--n N] [--no-pbp] [--json] [--moon | --gravity g] [--spout-elevation deg] [--spout-speed mps] [--rotation-rpm rev]";
const opts = orUsage(USAGE, () => {
	const a = parseFlags(process.argv.slice(2), { strings: ["seed"], numbers: ["n", "gravity", "spout-elevation", "spout-speed", "rotation-rpm"], booleans: ["highlights", "no-pbp", "json", "moon"] });
	const n = a.num("n", 0);
	if (!Number.isInteger(n) || n < 0) throw new UsageError(`--n expects a whole number of nights, got ${n}`);
	const gravity = a.num("gravity") ?? (a.bool("moon") ? MOON_GRAVITY : undefined);
	const spoutElevationDeg = a.num("spout-elevation");
	const spoutSpeedMps = a.num("spout-speed");
	const rotationRpm = a.num("rotation-rpm");
	if (n > 0 && (gravity !== undefined || spoutElevationDeg !== undefined || spoutSpeedMps !== undefined || rotationRpm !== undefined)) throw new UsageError("--moon, --gravity, --spout-elevation, --spout-speed and --rotation-rpm apply to a single match; they cannot be combined with --n, whose bands are Earth's");
	return { seed: a.str("seed", "gyre"), n, highlights: a.bool("highlights"), pbp: !a.bool("no-pbp"), json: a.bool("json"), gravity, spoutElevationDeg, spoutSpeedMps, rotationRpm };
});
const { seed, n } = opts;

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
	const ruleset: GyreRuleset = {
		...(opts.gravity === undefined ? {} : { gravityMps2: opts.gravity }),
		...(opts.spoutElevationDeg === undefined ? {} : { spoutElevationDeg: opts.spoutElevationDeg }),
		...(opts.spoutSpeedMps === undefined ? {} : { spoutSpeedMps: opts.spoutSpeedMps }),
		...(opts.rotationRpm === undefined ? {} : { rotationRpm: opts.rotationRpm }),
	};
	// Absent stays absent: no flags means the request is the one it always was.
	const request = buildRequest(`demo:${seed}`, home, away, Object.keys(ruleset).length > 0 ? { ruleset } : {});
	const { result, telemetry } = gyreEngine.simulateDetailed!(request, rng.fork(labels.match(`demo:${seed}`)));
	if (opts.json) {
		console.log(stableStringify(result));
	} else {
		const names = new Map<string, string>();
		for (const p of [...home.players, ...away.players]) names.set(p.id, p.name);
		const nameOf = (id: string): string => names.get(id) ?? id;
		const teamName = (side: "home" | "away"): string => (side === "home" ? home.name : away.name);
		console.log(renderMatchSummary(result, teamName).join("\n"));
		console.log("");
		console.log(renderBoxScore(result, nameOf, teamName).join("\n"));
		console.log(renderAdvancedBox(result, nameOf, teamName).join("\n"));
		console.log(`ticks ${telemetry.ticks}, events ${result.events?.length ?? 0}, possessions ${telemetry.possessions.length}`);
		if (opts.pbp) {
			console.log("");
			console.log(
				playByPlayText(result.events ?? [], {
					homeName: home.name,
					awayName: away.name,
					nameOf,
					roles: { ...rolesOf(home), ...rolesOf(away) },
					mode: opts.highlights ? "highlights" : "full",
				}),
			);
		}
	}
}
