/**
 * probe:centers: measure the minute-weighted on-pitch centre of every derived
 * attribute by role over a generated league, for pasting into
 * attributes/centers.ts. A lever centred on 50 when its selected population
 * sits at 58 carries a standing bias; this is how the centres get measured.
 */

import { GYRE_ATTRIBUTE_KEYS, type GyreAttributeKey } from "../attributes/derive";
import { orUsage, parseFlags, UsageError } from "../cli/args";
import { Rng } from "../rng/Rng";
import { generateLeague } from "../team/generate";
import { SLOT_IDS, SLOT_ROLE, type Role } from "../team/types";

const USAGE = "probe:centers [seed] [teams]";
const { seed, teams } = orUsage(USAGE, () => {
	const a = parseFlags(process.argv.slice(2), {});
	const raw = a.positionals[1];
	const teams = raw === undefined ? 60 : Number(raw);
	if (!Number.isInteger(teams) || teams < 1) throw new UsageError(`teams expects a whole number of at least 1, got ${JSON.stringify(raw)}`);
	return { seed: a.positionals[0] ?? "centers", teams };
});
const league = generateLeague(new Rng(seed).fork("league"), { teams, spreadSd: 0.08 });

const sums: Record<Role | "any", Record<string, number>> = { W: {}, P: {}, S: {}, A: {}, R: {}, any: {} };
const counts: Record<Role | "any", number> = { W: 0, P: 0, S: 0, A: 0, R: 0, any: 0 };
for (const t of league) {
	for (const slot of SLOT_IDS) {
		const role = SLOT_ROLE[slot];
		const a = t.attrs[t.depthChart.starters.slots[slot]]!;
		for (const k of GYRE_ATTRIBUTE_KEYS) {
			sums[role][k] = (sums[role][k] ?? 0) + a[k];
			sums.any[k] = (sums.any[k] ?? 0) + a[k];
		}
		counts[role] += 1;
		counts.any += 1;
	}
}
const roles: (Role | "any")[] = ["W", "P", "S", "A", "R", "any"];
console.log(`// Measured over ${teams} generated teams (seed "${seed}"), starting sevens, unweighted by minutes.`);
console.log("export const CENTERS = {");
for (const r of roles) {
	const parts = GYRE_ATTRIBUTE_KEYS.map((k: GyreAttributeKey) => `${k}: ${(sums[r][k]! / counts[r]).toFixed(1)}`);
	console.log(`\t${r}: { ${parts.join(", ")} },`);
}
console.log("};");
