/**
 * probe:roleValue: what a slot is actually worth.
 *
 * `valueOfAttrs` prices every role identically -- a Warden and a Runner at
 * equal role fit are worth the same number -- which is a claim about the sport
 * that nobody has ever checked. In a game built around one rotating goal with
 * one man in the bands, it is unlikely to be true.
 *
 * The design is a controlled upgrade. For each slot, the same two teams play
 * the same fixture twice: once as generated, once with that slot's starter's
 * composites lifted by a fixed amount. The mean swing in points differential
 * is what a unit of quality at that slot buys. The engine is chaotic, so a
 * paired seed does not cancel much noise; the answer comes from volume, and
 * the standard error is printed beside every figure so a reading that has not
 * separated from zero can be seen not to have.
 */

import { orUsage, parseFlags, UsageError } from "../cli/args";
import { buildRequest } from "../demo/request";
import { gyreEngine } from "../engine/engine";
import type { MatchRequest } from "../engine/types";
import { Rng } from "../rng/Rng";
import { labels } from "../rng/labels";
import { generateTeam } from "../team/generate";
import { SLOT_IDS, type SlotId } from "../team/types";

const USAGE = "probe:roleValue [--games n] [--lift x] [--slots W,P1,...]";
const { games, lift, slots } = orUsage(USAGE, () => {
	const a = parseFlags(process.argv.slice(2), { numbers: ["games", "lift"], strings: ["slots"] });
	const games = a.num("games", 40);
	const lift = a.num("lift", 8);
	if (!Number.isInteger(games) || games < 1) throw new UsageError(`--games expects a whole number of at least 1, got ${games}`);
	if (!(lift > 0)) throw new UsageError(`--lift expects a positive number of composite points, got ${lift}`);
	const raw = a.str("slots", "");
	const slots = raw === "" ? [...SLOT_IDS] : (raw.split(",") as SlotId[]);
	for (const s of slots) if (!SLOT_IDS.includes(s)) throw new UsageError(`unknown slot ${s}`);
	return { games, lift, slots };
});

/** Lift every composite of the player in `slot` by `lift` points, capped at 99. */
const upgraded = (request: MatchRequest, slot: SlotId, lift: number): MatchRequest => {
	const home = request.home;
	const playerId = home.lineup.slots[slot];
	return {
		...request,
		home: {
			...home,
			roster: home.roster.map((p) =>
				p.playerId === playerId
					? { ...p, composites: Object.fromEntries(Object.entries(p.composites).map(([k, v]) => [k, Math.min(99, v + lift)])) as typeof p.composites }
					: p,
			),
		},
	};
};

const stat = (xs: number[]): { mean: number; se: number } => {
	const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
	const varr = xs.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, xs.length - 1);
	return { mean, se: Math.sqrt(varr / xs.length) };
};

const margin = (request: MatchRequest, seed: string): number => {
	const r = gyreEngine.simulate(request, new Rng(seed).fork(labels.match(request.matchId)));
	return r.score.home - r.score.away;
};

console.log(`probe:roleValue  games=${games} lift=${lift} slots=${slots.join(",")}`);
const baseline: number[] = [];
const requests: MatchRequest[] = [];
for (let i = 0; i < games; i++) {
	const seed = `role:${i}`;
	const rng = new Rng(seed);
	const home = generateTeam(rng.fork(labels.genTeam("home")), { id: "home", name: "H", abbrev: "H" });
	const away = generateTeam(rng.fork(labels.genTeam("away")), { id: "away", name: "A", abbrev: "A" });
	const request = buildRequest(seed, home, away);
	requests.push(request);
	baseline.push(margin(request, seed));
}
const base = stat(baseline);
console.log(`baseline margin  mean ${base.mean.toFixed(2)} +- ${base.se.toFixed(2)}`);

const rows: { slot: SlotId; mean: number; se: number }[] = [];
for (const slot of slots) {
	const swings: number[] = [];
	for (let i = 0; i < games; i++) swings.push(margin(upgraded(requests[i]!, slot, lift), `role:${i}`) - baseline[i]!);
	const s = stat(swings);
	rows.push({ slot, ...s });
	console.log(`  ${slot.padEnd(3)} swing ${s.mean >= 0 ? "+" : ""}${s.mean.toFixed(2)} +- ${s.se.toFixed(2)}  ${Math.abs(s.mean) > 2 * s.se ? "separated" : "NOT separated from zero"}`);
}

const total = rows.reduce((a, r) => a + Math.max(0, r.mean), 0);
if (total > 0) {
	console.log("\nrelative slot value (positive swings, normalised to a mean of 1):");
	for (const r of rows) console.log(`  ${r.slot.padEnd(3)} ${((Math.max(0, r.mean) * rows.length) / total).toFixed(3)}`);
}
