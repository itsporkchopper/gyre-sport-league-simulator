/**
 * probe:catching: what the hands do with the ball over a set of matches.
 *
 * No calibration band reads a catch directly: completion reaches the bands
 * only through Spout retention, shots per possession and passes per shot.
 * The catch model prices a posture and grades a contact, and every term in
 * it moves numbers that nothing else measures -- how many passes are
 * bobbled, how many taken one-handed or over the shoulder, how many balls
 * nobody threw are taken out of the air, how many passes a defender breaks
 * up. This reads them off the event stream, which is where they are
 * recorded. `--games n` averages over that many seeds. Draws nothing of its
 * own.
 */

import { orUsage, parseFlags } from "../cli/args";
import { buildRequest } from "../demo/request";
import { gyreEngine } from "../engine/engine";
import { Rng } from "../rng/Rng";
import { labels } from "../rng/labels";
import { generateTeam } from "../team/generate";

const USAGE = "probe:catching [--games n]";
const opts = orUsage(USAGE, () => {
	const a = parseFlags(process.argv.slice(2), { strings: [], numbers: ["games"], booleans: [] });
	return { games: Math.max(1, Math.round(a.num("games", 20))) };
});

const n = {
	passes: 0, complete: 0, broken: 0, drops: 0, intercepts: 0,
	catches: 0, bobbles: 0, oneHanded: 0,
	looseFloor: 0, looseAir: 0, looseAirBobbles: 0,
	turnoversOnLoose: 0,
};

for (let game = 0; game < opts.games; game++) {
	const seed = `probe:catching:${game}`;
	const rng = new Rng(seed);
	const home = generateTeam(rng.fork(labels.genTeam("home")), { id: "home", name: "Home", abbrev: "HOM" });
	const away = generateTeam(rng.fork(labels.genTeam("away")), { id: "away", name: "Away", abbrev: "AWY" });
	const result = gyreEngine.simulate(buildRequest(seed, home, away, { events: true }), rng.fork(labels.match(seed)));
	for (const e of result.events ?? []) {
		switch (e.kind) {
			case "pass":
			case "wallPass":
				n.passes++;
				if (e.complete) n.complete++;
				if (e.brokenBy) n.broken++;
				break;
			case "drop":
				n.drops++;
				break;
			case "turnover":
				if (e.cause === "intercept") n.intercepts++;
				break;
			case "catch":
				if (e.loose) {
					if (e.air) {
						n.looseAir++;
						if (e.grade === "bobble") n.looseAirBobbles++;
					} else n.looseFloor++;
				} else {
					n.catches++;
					if (e.grade === "bobble") n.bobbles++;
					if (e.hands === 1) n.oneHanded++;
				}
				break;
		}
	}
}

const per = (x: number): string => (x / opts.games).toFixed(1).padStart(7);
const pct = (x: number, of: number): string => (of > 0 ? ((100 * x) / of).toFixed(1) : "-").padStart(6) + "%";
console.log(`probe:catching over ${opts.games} match(es), per match\n`);
console.log(`passes            ${per(n.passes)}   complete ${pct(n.complete, n.passes)}`);
console.log(`  broken up       ${per(n.broken)}   of passes ${pct(n.broken, n.passes)}   (a defender's hand knocked it down)`);
console.log(`  dropped         ${per(n.drops)}   of passes ${pct(n.drops, n.passes)}   (the receiver's hands lost it)`);
console.log(`  intercepted     ${per(n.intercepts)}   of passes ${pct(n.intercepts, n.passes)}   (turnovers by intercept, floor pickups of a drop included)`);
console.log(`catches           ${per(n.catches)}`);
console.log(`  bobbled         ${per(n.bobbles)}   of catches ${pct(n.bobbles, n.catches)}`);
console.log(`  one-handed      ${per(n.oneHanded)}   of catches ${pct(n.oneHanded, n.catches)}`);
console.log(`loose balls taken ${per(n.looseFloor + n.looseAir)}`);
console.log(`  off the floor   ${per(n.looseFloor)}`);
console.log(`  out of the air  ${per(n.looseAir)}   bobbled ${pct(n.looseAirBobbles, n.looseAir)}`);
