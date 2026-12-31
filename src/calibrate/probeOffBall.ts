/**
 * probe:offball: what the six without the ball are doing, and whether it helps.
 *
 * A box score cannot see a man who gets open, and the calibration bands read
 * only what the ball did. So the off-ball game could be decoration without a
 * number moving: until December 2026 it was. This walks the live state and
 * reads, five times a second while a side holds the ball, how many teammates
 * the carrier could find, whether any of them has a shot, and how closely each
 * is guarded; and off the events, where passes went, what became of the men
 * who ran, and what the carrier had open when the four seconds beat him.
 *
 * `--games n` seeds, from `--from k`, so that a long run splits across
 * processes. `--json` prints the raw sums. Draws nothing of its own.
 */

import { orUsage, parseFlags } from "../cli/args";
import { buildRequest } from "../demo/request";
import { createEventSink, type MatchEventBody } from "../engine/events";
import { passProbabilities } from "../engine/positional/actions/pass";
import { PASS_MAX_M, PASS_SPEED } from "../engine/positional/constants";
import { MatchLoop } from "../engine/positional/loop";
import { foresee } from "../engine/positional/movement";
import { createMatchState } from "../engine/positional/setup";
import { dist, onPitchPlayers, otherSide, player, radiusOf, type MatchState, type PlayerLive } from "../engine/positional/state";
import { laneClearsKeep, pScoreFrom, reactionSec, shotValue } from "../engine/positional/values";
import { resolveRuleset } from "../engine/ruleset";
import { hypot } from "../geometry/angles";
import { Rng } from "../rng/Rng";
import { labels } from "../rng/labels";
import { generateTeam } from "../team/generate";

const USAGE = "probe:offball [--games n] [--from k] [--json]";
const opts = orUsage(USAGE, () => {
	const a = parseFlags(process.argv.slice(2), { strings: [], numbers: ["games", "from"], booleans: ["json"] });
	return { games: Math.max(1, Math.round(a.num("games", 6))), from: Math.max(0, Math.round(a.num("from", 0))), json: a.bool("json") };
});

/** A throw he would expect to complete; a shot worth stopping for, points; a shooter nobody is near, m. */
const SAFE_P = 0.85;
const LOOK_EV = 0.45;
const FREE_M = 2.4;
const SAMPLE_SEC = 0.2;

const n: Record<string, number> = {};
const add = (k: string, v = 1): void => { n[k] = (n[k] ?? 0) + v; };

/** The chance the throw to `m` gets there, and what the shot he would have on the catch is worth. */
const option = (state: MatchState, c: PlayerLive, m: PlayerLive): { safe: number; look: number } => {
	const sec = dist(c.pos, m.pos) / PASS_SPEED;
	const to = foresee(state, m, sec);
	if (dist(c.pos, to) > PASS_MAX_M || !laneClearsKeep(c.pos, to)) return { safe: 0, look: 0 };
	const probs = passProbabilities(c, m, c.pos, to, onPitchPlayers(state, otherSide(c.side)), { wall: false, outputMult: 1, mistakeGain: 1, gravityMps2: state.rs.gravityMps2 });
	const safe = probs.pComplete * probs.interceptors.reduce((acc, i) => acc * (1 - i.p), 1);
	return { safe, look: shotValue(state, to, pScoreFrom(state, m, to, sec + reactionSec(m))) };
};

for (let game = opts.from; game < opts.from + opts.games; game++) {
	const seed = `probe:offball:${game}`;
	const rng = new Rng(seed);
	const home = generateTeam(rng.fork(labels.genTeam("home")), { id: "home", name: "Home", abbrev: "HOM" });
	const away = generateTeam(rng.fork(labels.genTeam("away")), { id: "away", name: "Away", abbrev: "AWY" });
	const request = buildRequest(seed, home, away);
	const state = createMatchState(request, resolveRuleset(request.ruleset), rng.fork(labels.match(seed)));
	let nextT = 0;
	const known = new Set<string>();
	const showedAt = new Map<string, number>();
	/** Who last broke for goal and when, so a catch and a shot can be credited to the run. */
	const ranAt = new Map<string, number>();
	const passedAt = new Map<string, number>();
	const sink = createEventSink();
	const emit = sink.emit;
	const nearestTo = (p: PlayerLive): number => onPitchPlayers(state, otherSide(p.side)).reduce((b, d) => Math.min(b, dist(d.pos, p.pos)), Number.POSITIVE_INFINITY);
	const seen = (e: MatchEventBody): void => {
		if (e.kind === "pass" || e.kind === "wallPass") {
			add("passes");
			if (state.t - (ranAt.get(e.to) ?? -9) < 1.5) add("passToRunner");
			if (state.t - (showedAt.get(e.to) ?? -9) < 1.5) add("passToShow");
			passedAt.set(e.from, state.t);
		} else if (e.kind === "turnover") {
			add(`to:${e.cause}`);
			if (e.cause === "seconds" && state.ball.kind === "held") {
				const c = player(state, state.ball.by);
				const best = Math.max(0, ...onPitchPlayers(state, c.side).filter((m) => m.id !== c.id).map((m) => option(state, c, m).safe));
				if (best < SAFE_P) add("secondsNoOutlet");
			}
		} else if (e.kind === "shot" || e.kind === "score") {
			const p = player(state, e.player);
			const slot = p.isWarden ? "W" : (p.slot ?? "-");
			if (e.kind === "score") {
				add(`pts:${slot[0]}`, e.points);
				add("points", e.points);
				if (e.assist) add("assistedPts", e.points);
			}
			add("attempts");
			if (state.t - (ranAt.get(p.id) ?? -9) < 3) { add("runShots"); if (e.kind === "score") add("runPts", e.points); }
			if (e.assist && state.t - (passedAt.get(p.id) ?? -9) < 5) add("giveGoShots");
		}
	};
	sink.emit = (body) => { seen(body); emit(body); };
	const onFrame = (s: MatchState): void => {
		if (s.phase !== "play" || s.stoppage || s.ball.kind !== "held") return;
		const c = player(s, s.ball.by);
		for (const r of s.teams[c.side].runs) {
			const key = `${r.kind}:${r.id}:${r.startT}`;
			if (!known.has(key)) {
				known.add(key);
				add(`run:${r.kind}`);
			}
			if (r.kind === "break") {
				ranAt.set(r.id, s.t);
				if (r.by !== null && !known.has(`${key}:by`)) {
					known.add(`${key}:by`);
					add("pickedUp");
				}
			} else if (r.kind === "show") showedAt.set(r.id, s.t);
		}
		if (s.t < nextT) return;
		nextT = s.t + SAMPLE_SEC;
		add("samples");
		let outlets = 0;
		let looks = 0;
		for (const m of onPitchPlayers(s, c.side)) {
			if (m.id === c.id || m.mode === "gate" || m.mode === "procedure") continue;
			const o = option(s, c, m);
			if (o.safe >= SAFE_P) outlets++;
			if (o.safe >= 0.7 && o.look >= LOOK_EV) { looks++; add(`look:${m.isWarden ? "W" : (m.slot ?? "-")[0]}`); }
			if (m.isWarden) continue;
			add("bodies");
			if (hypot(m.vel.x, m.vel.y) > 1) add("moving");
			if (radiusOf(m.pos) <= 11 && nearestTo(m) >= FREE_M) add("free");
		}
		add("outlets", outlets);
		if (outlets === 0) add("noOutlet");
		if (looks > 0) add("anyLook");
		if (pressedBy(s, c) < 1.6) { add("pressed"); add("pressedOutlets", outlets); }
	};
	const pressedBy = (s: MatchState, c: PlayerLive): number => onPitchPlayers(s, otherSide(c.side)).reduce((b, d) => Math.min(b, dist(d.pos, c.pos)), Number.POSITIVE_INFINITY);
	new MatchLoop(state, { sink, rng: rng.fork(labels.match(seed)), onFrame }, request.matchId).run();
	add("games");
}

if (opts.json) console.log(JSON.stringify(n));
else {
	const g = n.games ?? 1;
	const v = (k: string): number => n[k] ?? 0;
	const pct = (a: string, b: string): string => `${((100 * v(a)) / Math.max(1, v(b))).toFixed(1)}%`;
	const per = (k: string): string => (v(k) / g).toFixed(1);
	const rows: [string, string][] = [
		["carrier has a teammate with a shot", pct("anyLook", "samples")],
		["safe throws open to him", (v("outlets") / Math.max(1, v("samples"))).toFixed(2)],
		["safe throws when pressed", (v("pressedOutlets") / Math.max(1, v("pressed"))).toFixed(2)],
		["no safe throw at all", pct("noOutlet", "samples")],
		["teammates on the move", pct("moving", "bodies")],
		["breaks a match", per("run:break")],
		["  of them thrown to", pct("passToRunner", "run:break")],
		["  of them picked up by a free defender", pct("pickedUp", "run:break")],
		["clear-outs a match", per("run:clear")],
		["shows for the ball a match", per("run:show")],
		["  of them thrown to", pct("passToShow", "run:show")],
		["shots off a break, share of attempts", pct("runShots", "attempts")],
		["points off a break, share", pct("runPts", "points")],
		["give-and-go shots a match", per("giveGoShots")],
		["assisted share of points", pct("assistedPts", "points")],
		["seconds violations a match", per("to:seconds")],
		["  of them with no safe throw", pct("secondsNoOutlet", "to:seconds")],
		["points a match", per("points")],
		...["W", "P", "S", "R", "A"].map((k): [string, string] => [`  points by ${k}`, pct(`pts:${k}`, "points")]),
		...["W", "P", "S", "R", "A"].map((k): [string, string] => [`  looks held by ${k}, per sample`, pct(`look:${k}`, "samples")]),
	];
	for (const [k, x] of rows) console.log(`${k.padEnd(40)}${x.padStart(8)}`);
	console.log(`${g} matches`);
}
