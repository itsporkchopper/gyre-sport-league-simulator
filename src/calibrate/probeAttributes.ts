/**
 * probe:attributes [--games N] [--shift SD] [--only k1,k2]
 *
 * The paired-arm wiring test from basketball-league-simulator. For each raw
 * attribute, shift it up and down by 1.5 sd across a subject roster, play
 * both arms against the same opponent on common random numbers (identical
 * forks), and report paired t statistics on the margin and on the metric
 * the attribute's name promises (attributes/claims.ts). An attribute that
 * moves margin but not its claim is laundered through the wrong composite;
 * one that moves its claim the wrong way is a bug; one that moves nothing
 * is dead.
 *
 * One claim is not about a level at all. `consistency` promises a narrower
 * match-to-match SPREAD, and night form is re-centred to a team mean of zero
 * on purpose, so a steadier roster cannot win more matches for it - reading
 * the margin at all is a category error there. Spread claims are measured
 * per player: each player's own cone conversion has a standard deviation
 * across the arm's matches, and the statistic is a paired t over players of
 * how much that shrinks. That is both the right question and a far better
 * powered one than the single team-level spread it replaces.
 */

import { CLAIMS, type ClaimMetric } from "../attributes/claims";
import { ATTRIBUTE_KEYS, PROBE_SHIFT, type RawKey } from "../attributes/keys";
import { orUsage, parseFlags, UsageError } from "../cli/args";
import { gyreEngine } from "../engine/engine";
import type { MatchResult } from "../engine/types";
import { buildRequest } from "../demo/request";
import { Rng } from "../rng/Rng";
import { labels } from "../rng/labels";
import { buildTeam, generateTeam } from "../team/generate";
import type { Player } from "../player/types";
import type { Team } from "../team/types";
import { pairedT, sd } from "./stats";

const USAGE = "probe:attributes [--games N] [--shift SD] [--only k1,k2]";
const { games, shift, keys } = orUsage(USAGE, () => {
	const a = parseFlags(process.argv.slice(2), { numbers: ["games", "shift"], multiple: ["only"] });
	const games = a.num("games", 60);
	if (!Number.isInteger(games) || games < 1) throw new UsageError(`--games expects a whole number of at least 1, got ${games}`);
	const only = a.list("only") as RawKey[];
	// A misspelled key used to reach CLAIMS as undefined and throw one match in.
	const unknown = only.filter((k) => !ATTRIBUTE_KEYS.includes(k));
	if (unknown.length) throw new UsageError(`--only names no such attribute: ${unknown.join(", ")}`);
	return { games, shift: a.num("shift", PROBE_SHIFT), keys: only.length > 0 ? only : ATTRIBUTE_KEYS };
});

const rng = new Rng("probe");
const subjectBase = generateTeam(rng.fork(labels.genTeam("subject")), { id: "subject", name: "Subject" });
const opponent = generateTeam(rng.fork(labels.genTeam("opponent")), { id: "opponent", name: "Opponent" });

const shifted = (team: Team, key: RawKey, delta: number): Team => {
	const players: Player[] = team.players.map((p) => ({ ...p, raw: { ...p.raw, [key]: Math.max(0, Math.min(100, p.raw[key] + delta)) } }));
	return buildTeam(team.id, team.name, team.abbrev, players, team.quality);
};

type Metrics = Record<ClaimMetric | "margin", number>;

const metricsOf = (r: MatchResult, side: "home" | "away"): Metrics => {
	const me = r[side];
	const opp = r[side === "home" ? "away" : "home"];
	const events = r.events ?? [];
	const receptions = events.filter((e) => (e.kind === "pass" || e.kind === "wallPass") && e.side === side).length;
	const drops = me.drops;
	const shotsDeep = events.filter((e) => (e.kind === "shot" || e.kind === "score") && e.side === side && e.radiusM >= 12).length;
	const scoresDeep = events.filter((e) => e.kind === "score" && e.side === side && e.radiusM >= 12).length;
	const oppTouches = Math.max(1, opp.passes);
	const oppAxis = events.filter((e) => (e.kind === "shot" || e.kind === "score") && e.side !== side && Math.abs(e.offsetDeg) <= 10).length;
	const firstShotSecs: number[] = [];
	let possStart: number | null = null;
	for (const e of events) {
		if ((e.kind === "spout" || e.kind === "freePass") && e.side === side) possStart = e.t;
		if ((e.kind === "shot" || e.kind === "score") && e.side === side && possStart !== null) {
			firstShotSecs.push(e.t - possStart);
			possStart = null;
		}
		if (e.kind === "turnover" && e.side === side) possStart = null;
	}
	const turn3 = events.filter((e) => (e.kind === "shot" || e.kind === "score") && e.side === side && e.turn === 3 && e.inCone);
	const turn1 = events.filter((e) => (e.kind === "shot" || e.kind === "score") && e.side === side && e.turn === 1 && e.inCone);
	const conv = (xs: typeof turn3): number => (xs.length ? xs.filter((e) => e.kind === "score").length / xs.length : 0);
	const r1 = (num: number, den: number): number => (den > 0 ? num / den : 0);
	return {
		margin: me.points - opp.points,
		coneConversion: r1(me.scoresInCone, me.shotsInCone),
		deepTwoRate: r1(scoresDeep, Math.max(1, shotsDeep)) + shotsDeep * 0.01,
		conversion1: r1(me.scores1, me.shots1),
		wallPassCompletion: r1(me.wallPassesComplete, me.wallPasses),
		dropRate: r1(drops, Math.max(1, receptions)),
		stripsConceded: opp.strips,
		spoutRetention: r1(me.ownSpoutsCollected, me.ownScores),
		secondsToFirstShot: firstShotSecs.length ? firstShotSecs.reduce((a, b) => a + b, 0) / firstShotSecs.length : 0,
		wardenBlockRateLate: r1(me.wardenOnAxisBlocks, me.wardenOnAxisShotsFaced),
		coneConversionTurn3Delta: conv(turn3) - conv(turn1),
		wardenBlockRate: r1(me.wardenOnAxisBlocks, me.wardenOnAxisShotsFaced),
		oppConeConversion: r1(opp.scoresInCone, opp.shotsInCone),
		stripsForced: me.strips,
		interceptRate: r1(me.intercepts, oppTouches),
		oppAxisShots: oppAxis,
		edgeRatio: r1(me.shotsLeading, Math.max(1, me.shotsTrailing)),
		assistedShare: r1(me.assists, Math.max(1, me.scores)),
		stepsSecondsRate: r1(me.turnoversBy.steps + me.turnoversBy.seconds, Math.max(1, me.possessions)),
		stillShotConversion: r1(me.stillShotMade, me.stillShotAttempts),
		coneFoulRate: r1(me.foulsInCone, Math.max(1, me.fouls)),
		foulsCommitted: me.fouls,
		spoutSteal: r1(me.oppSpoutsCollected, me.oppScores),
		coneConversionSd: r1(me.scoresInCone, me.shotsInCone),
		groundBallWinRate: r1(me.spoutsCollected, Math.max(1, me.ownScores + me.oppScores)),
		distanceM: r.players.filter((p) => p.side === side).reduce((s, p) => s + p.distanceM, 0),
		bandSwitches: me.bandSwitches,
	};
};

console.log(`probe:attributes  games/arm=${games} shift=+-${shift}`);
console.log(`${"attribute".padEnd(16)} ${"margin t".padStart(9)}  ${"claim".padEnd(26)} ${"claim t".padStart(8)}  verdict`);
for (const key of keys) {
	const plus = shifted(subjectBase, key, shift);
	const minus = shifted(subjectBase, key, -shift);
	const dMargin: number[] = [];
	const dClaim: Record<string, number[]> = {};
	// Spread claims only: per player, that player's cone conversion in each
	// match of each arm. sd over matches, then a paired t over players.
	const spreadPlus = new Map<string, number[]>();
	const spreadMinus = new Map<string, number[]>();
	const wantsSpread = CLAIMS[key].some((c) => c.kind === "spread");
	for (let g = 0; g < games; g++) {
		const home = g % 2 === 0;
		const seedFor = (): Rng => new Rng("probe-arm").fork(labels.probe(key, g));
		// Night form is on so consistency has a channel; every other layer stays at its default.
		const cfg = { tacticsConfig: { nightForm: true as const } };
		const req = (h: Team, a: Team) => buildRequest(`p${g}`, h, a, { home: cfg, away: cfg });
		const rp = gyreEngine.simulate(home ? req(plus, opponent) : req(opponent, plus), seedFor());
		const rm = gyreEngine.simulate(home ? req(minus, opponent) : req(opponent, minus), seedFor());
		const side = home ? "home" : "away";
		const mp = metricsOf(rp, side);
		const mm = metricsOf(rm, side);
		dMargin.push(mp.margin - mm.margin);
		for (const c of CLAIMS[key]) {
			if (c.kind === "spread") continue;
			(dClaim[c.metric] ??= []).push((mp[c.metric] - mm[c.metric]) * c.sign);
		}
		if (wantsSpread) {
			for (const [result, into] of [
				[rp, spreadPlus],
				[rm, spreadMinus],
			] as const) {
				for (const line of result.players) {
					if (line.side !== side || line.shotsInCone < 1) continue;
					(into.get(line.playerId) ?? into.set(line.playerId, []).get(line.playerId)!).push(line.scoresInCone / line.shotsInCone);
				}
			}
		}
	}
	const tMargin = pairedT(dMargin);
	if (CLAIMS[key].length === 0) {
		// An attribute whose only channel is outside the match cannot be judged
		// here; report the margin and say so rather than calling it dead.
		console.log(`${key.padEnd(16)} ${tMargin.toFixed(2).padStart(9)}  ${"-".padEnd(26)} ${"-".padStart(8)}  NO-MATCH-CLAIM`);
		continue;
	}
	for (const c of CLAIMS[key]) {
		let tClaim: number;
		if (c.kind === "spread") {
			// Per player: how much narrower is his own conversion across matches in
			// the steadier arm? One paired difference per player who shot at all.
			const diffs: number[] = [];
			for (const [pid, plusVals] of spreadPlus) {
				const minusVals = spreadMinus.get(pid);
				if (minusVals === undefined || plusVals.length < 3 || minusVals.length < 3) continue;
				diffs.push((sd(minusVals) - sd(plusVals)) * c.sign * -1);
			}
			tClaim = pairedT(diffs);
		} else tClaim = pairedT(dClaim[c.metric] ?? []);
		// A spread claim makes no promise about the margin, so margin cannot
		// convict it of anything: it is LIVE or it is texture the engine carries
		// without it deciding matches.
		const verdict =
			c.kind === "spread"
				? tClaim >= 2
					? "LIVE"
					: tClaim <= -2
						? "WRONG-SIGN"
						: "TEXTURE-ONLY"
				: Math.abs(tClaim) >= 2 && tClaim > 0
					? "LIVE"
					: tClaim <= -2
						? "WRONG-SIGN"
						: Math.abs(tMargin) >= 2
							? "OFF-CHANNEL"
							: "DEAD";
		console.log(`${key.padEnd(16)} ${tMargin.toFixed(2).padStart(9)}  ${c.metric.padEnd(26)} ${tClaim.toFixed(2).padStart(8)}  ${verdict}`);
	}
}
