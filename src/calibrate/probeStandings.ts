/**
 * probe:standings: fit the Pythagorean exponent for Gyre.
 *
 * A club's expected win share from points for and against is
 * `pf^k / (pf^k + pa^k)`, and `k` is not a universal constant -- baseball fits
 * near 1.83, basketball near 14. It depends on how much a point is worth
 * relative to the spread of scores, so a sport that finishes 15-25 has its own
 * value and it has to be measured. This plays whole seasons with the quick
 * engine, then sweeps `k` for the one that minimises the root mean squared
 * error against the win percentage the clubs actually posted.
 *
 * Paste the result into `PYTHAGOREAN_EXPONENT` in `league/standings.ts`.
 */

import { orUsage, parseFlags, UsageError } from "../cli/args";
import { quickEngine } from "../engine/quick";
import { advanceToPhase, createLeague } from "../league/engine";
import { standingsTable } from "../league/standings";

const USAGE = "probe:standings [--seasons n] [--teams n]";
const { seasons, teams } = orUsage(USAGE, () => {
	const a = parseFlags(process.argv.slice(2), { numbers: ["seasons", "teams"] });
	const seasons = a.num("seasons", 12);
	const teams = a.num("teams", 12);
	if (!Number.isInteger(seasons) || seasons < 1) throw new UsageError(`--seasons expects a whole number of at least 1, got ${seasons}`);
	if (!Number.isInteger(teams) || teams < 4) throw new UsageError(`--teams expects a whole number of at least 4, got ${teams}`);
	return { seasons, teams };
});

const rows: { pf: number; pa: number; winPct: number }[] = [];
for (let i = 0; i < seasons; i++) {
	const state = createLeague({ seed: `pythag:${i}`, config: { teams, playoffTeams: 4 } });
	advanceToPhase(state, quickEngine, "playoffs");
	for (const row of standingsTable(state.teamIds, state.active!.results)) {
		if (row.played > 0 && row.pointsFor > 0 && row.pointsAgainst > 0) rows.push({ pf: row.pointsFor, pa: row.pointsAgainst, winPct: row.winPct });
	}
}

const rmse = (k: number): number => {
	let sum = 0;
	for (const r of rows) {
		const pred = r.pf ** k / (r.pf ** k + r.pa ** k);
		sum += (pred - r.winPct) ** 2;
	}
	return Math.sqrt(sum / rows.length);
};

let best = { k: 1, err: Number.POSITIVE_INFINITY };
for (let k = 0.5; k <= 20.001; k += 0.05) {
	const err = rmse(Math.round(k * 100) / 100);
	if (err < best.err) best = { k: Math.round(k * 100) / 100, err };
}

console.log(`club-seasons ${rows.length} (${seasons} seasons x ${teams} clubs)`);
console.log(`best exponent ${best.k.toFixed(2)}  rmse ${best.err.toFixed(4)}`);
for (const k of [1, 2, 4, 6, 8, 10, 14, best.k]) console.log(`  k=${String(k).padStart(5)}  rmse ${rmse(k).toFixed(4)}`);
// A baseline a fitted exponent must beat: predicting everyone at .500.
const flat = Math.sqrt(rows.reduce((a, r) => a + (0.5 - r.winPct) ** 2, 0) / rows.length);
console.log(`  flat .500 rmse ${flat.toFixed(4)}`);
