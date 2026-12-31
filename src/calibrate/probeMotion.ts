/**
 * probe:motion: how a match's bodies actually move.
 *
 * Two layers here are decided by the engine and drawn by the renderer, and
 * neither shows up in a box score, so neither has a calibration band: which
 * gait an athlete is in (a stride, a slide across the chest, or a backpedal),
 * and how often anybody leaves the floor. Both are answers to a physical
 * question that a number can be wrong about -- a floor of athletes all sliding
 * at five metres a second is as wrong as one where nobody ever jumps -- so this
 * reads them off the presentation snapshot, which is where they are decided.
 *
 * The third reading is the hunt: an athlete who keeps turning round on the spot
 * because the thing steering him flips. It is read four ways, none of them off the
 * acceleration alone (softening the acceleration would zero a reading built on it
 * without removing a single turn): reversals of direction, debounced so one turn is
 * one event; the share of 2 s windows whose path is more than twice the ground it
 * made; the median acceleration, which says whether bodies cruise or are always at
 * full throttle; and the share of samples whose facing turns faster than 720 deg/s.
 *
 * `--games n` averages over that many seeds. Draws nothing of its own: every
 * number below is a reading of a match that would have happened anyway.
 */

import { createLiveMatch } from "../engine/engine";
import { buildRequest } from "../demo/request";
import { signedDelta, toPolar, hypot } from "../geometry/angles";
import { orUsage, parseFlags } from "../cli/args";
import { Rng } from "../rng/Rng";
import { labels } from "../rng/labels";
import { generateTeam } from "../team/generate";

const USAGE = "probe:motion [--games n] [--hz n]";
const opts = orUsage(USAGE, () => {
	const a = parseFlags(process.argv.slice(2), { strings: [], numbers: ["games", "hz"], booleans: [] });
	return { games: Math.max(1, Math.round(a.num("games", 3))), hz: Math.max(1, Math.round(a.num("hz", 20))) };
});

/** Travel this far off the facing and the athlete is not running where they look. */
const ANGLED = 25;
const SLIDING = 60;
const BACKPEDALLING = 120;

const bins = [0, 0, 0, 0];
let moving = 0;
let worstAcross = 0;
let leaps = 0;
let airSamples = 0;
let playerSamples = 0;
let peakLift = 0;
let seconds = 0;
/** A reversal: travel now and REVERSAL_LAG_SEC ago more than 120 deg apart, both between a walk and a run, at most once per REVERSAL_DEBOUNCE_SEC. */
const REVERSAL_LAG_SEC = 0.2;
const REVERSAL_DEBOUNCE_SEC = 0.6;
const lag = Math.max(1, Math.round(REVERSAL_LAG_SEC * opts.hz));
let reversals = 0;
let groundedSec = 0;
let windows = 0;
let tortuous = 0;
let fastTurns = 0;
let turnSamples = 0;
const accels: number[] = [];

for (let game = 0; game < opts.games; game++) {
	const seed = `probe:motion:${game}`;
	const rng = new Rng(seed);
	const home = generateTeam(rng.fork(labels.genTeam("home")), { id: "home", name: "Home", abbrev: "HOM" });
	const away = generateTeam(rng.fork(labels.genTeam("away")), { id: "away", name: "Away", abbrev: "AWY" });
	const match = createLiveMatch(buildRequest(seed, home, away), rng.fork(labels.match(seed)));
	const airborne = new Set<string>();
	const trail = new Map<string, { vx: number; vy: number; facing: number }[]>();
	const lastReversal = new Map<string, number>();
	const path = new Map<string, { len: number; x0: number; y0: number; t0: number; px: number; py: number }>();
	const step = 1 / opts.hz;
	let done = false;
	for (let t = 0; !done; t += step) {
		const frame = match.advanceTo(t);
		done = frame.result !== null;
		seconds = Math.max(seconds, t);
		for (const p of frame.snapshot.players) {
			if (!p.visible) continue;
			playerSamples++;
			if (!p.onPitch || p.lift > 0) {
				trail.delete(p.id);
				path.delete(p.id);
			} else {
				groundedSec += step;
				const tr = trail.get(p.id) ?? [];
				tr.push({ vx: p.vel.x, vy: p.vel.y, facing: p.facing });
				if (tr.length > lag + 1) tr.shift();
				trail.set(p.id, tr);
				const prev = tr[tr.length - 2];
				if (prev) {
					accels.push(hypot(p.vel.x - prev.vx, p.vel.y - prev.vy) / step);
					turnSamples++;
					if (Math.abs(signedDelta(prev.facing, p.facing)) / step > 720) fastTurns++;
				}
				const then = tr.length > lag ? tr[0]! : null;
				const sNow = hypot(p.vel.x, p.vel.y);
				const sThen = then ? hypot(then.vx, then.vy) : 0;
				const turned = then !== null && sNow > 0.3 && sThen > 0.3 && sNow < 2.5 && sThen < 2.5 && (then.vx * p.vel.x + then.vy * p.vel.y) / (sNow * sThen) < -0.5;
				if (turned && t - (lastReversal.get(p.id) ?? -Infinity) >= REVERSAL_DEBOUNCE_SEC) {
					reversals++;
					lastReversal.set(p.id, t);
				}
				const w = path.get(p.id) ?? { len: 0, x0: p.pos.x, y0: p.pos.y, t0: t, px: p.pos.x, py: p.pos.y };
				w.len += hypot(p.pos.x - w.px, p.pos.y - w.py);
				w.px = p.pos.x;
				w.py = p.pos.y;
				if (t - w.t0 >= 2) {
					if (w.len > 0.5) {
						windows++;
						if (w.len > 2 * hypot(p.pos.x - w.x0, p.pos.y - w.y0)) tortuous++;
					}
					path.set(p.id, { len: 0, x0: p.pos.x, y0: p.pos.y, t0: t, px: p.pos.x, py: p.pos.y });
				} else path.set(p.id, w);
			}
			if (p.lift > 0) {
				airSamples++;
				peakLift = Math.max(peakLift, p.lift);
				if (!airborne.has(p.id)) {
					airborne.add(p.id);
					leaps++;
				}
			} else airborne.delete(p.id);
			const speed = hypot(p.vel.x, p.vel.y);
			if (speed < 0.4) continue;
			const off = Math.abs(signedDelta(p.facing, toPolar(p.vel).bearing));
			moving++;
			bins[off < ANGLED ? 0 : off < SLIDING ? 1 : off < BACKPEDALLING ? 2 : 3]! += 1;
			// A slide's step length and its base are the same measurement, so travel
			// across a chest is the number the rig cannot draw its way out of.
			if (!["pass", "wallPass", "shot", "releaseRecover"].includes(p.action)) {
				worstAcross = Math.max(worstAcross, speed * Math.abs(Math.sin((off * Math.PI) / 180)));
			}
		}
	}
}

const share = (n: number): string => `${((n / moving) * 100).toFixed(1)}%`;
console.log(`${opts.games} match(es) sampled at ${opts.hz} Hz; ${moving} moving player-samples of ${playerSamples}\n`);
console.log("gait mix (travel against the facing)");
console.log(`  running where they look  <${ANGLED} deg   ${share(bins[0]!)}`);
console.log(`  angled                ${ANGLED}-${SLIDING} deg   ${share(bins[1]!)}`);
console.log(`  sliding               ${SLIDING}-${BACKPEDALLING} deg  ${share(bins[2]!)}`);
console.log(`  backpedalling           >${BACKPEDALLING} deg   ${share(bins[3]!)}`);
console.log(`  worst travel across a chest, throws aside: ${worstAcross.toFixed(2)} m/s`);
console.log("\nthe leap (6.5)");
console.log(`  leaps per match      ${(leaps / opts.games).toFixed(1)}`);
console.log(`  airborne share       ${((airSamples / playerSamples) * 100).toFixed(2)}% of player-samples`);
console.log(`  highest hips         ${peakLift.toFixed(2)} m`);
accels.sort((a, b) => a - b);
console.log("\nthe hunt (turning round on the spot)");
console.log(`  reversals of direction    ${(reversals / (groundedSec / 60)).toFixed(2)} per player-minute`);
console.log(`  tortuous 2 s windows      ${((tortuous / Math.max(1, windows)) * 100).toFixed(1)}% (path over twice the ground made)`);
console.log(`  median acceleration       ${(accels[Math.floor(accels.length / 2)] ?? 0).toFixed(2)} m/s^2`);
console.log(`  facing turned >720 deg/s  ${((fastTurns / Math.max(1, turnSamples)) * 100).toFixed(2)}% of samples`);
