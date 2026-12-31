/**
 * probe:physics: does the price match the physics?
 *
 * Engine 0.3 split what a shot or a pass *is* (the flight resolver) from what
 * the carrier *believes* it is (the estimator the decision layer prices with).
 * Nothing keeps the two honest by construction: the estimator is a closed
 * form over the same spreads, not the same code. This probe Monte Carlos the
 * physical model on a grid of postures through `stepFlight` on a bare match
 * state and prints it beside `shotProbabilities` / `passProbabilities`, so a
 * lever that moves one and not the other is visible before a 400-match run
 * pays for it. `probePhysics.test.ts` pins a few cells.
 */

import { offsetFromHeading } from "../geometry/angles";
import { orUsage, parseFlags, UsageError } from "../cli/args";
import { createEventSink } from "../engine/events";
import { DT } from "../engine/positional/constants";
import { laneBlocker, releaseContest } from "../engine/positional/contest";
import { MatchLoop } from "../engine/positional/loop";
import { passProbabilities } from "../engine/positional/actions/pass";
import { shotProbabilities } from "../engine/positional/actions/shot";
import { createMatchState } from "../engine/positional/setup";
import { dist, onPitchPlayers, otherSide, polarOf, vecOf, wardenOf, type MatchState, type PlayerLive } from "../engine/positional/state";
import { resolveRuleset } from "../engine/ruleset";
import { fatigueEffects } from "../tactics/fatigue";
import { Rng } from "../rng/Rng";
import { fixtureRequest } from "../../tests/fixtures/teams";

/** The private release/resolve surface of the loop the probe drives directly. */
interface Resolver {
	resolveBall(dt: number): void;
	hold(player: PlayerLive): void;
	releasePass(from: PlayerLive, to: PlayerLive, wall: null): void;
	releaseShot(from: PlayerLive): void;
}

export interface ShotCell {
	distanceM: number;
	offsetDeg: number;
	wardenGapDeg: number;
	/** False: the Ring is empty, the open-shot anchor. */
	warden: boolean;
	/** Monte Carlo through stepFlight. */
	pScore: number;
	pBlock: number;
	/** shotProbabilities on the same posture. */
	estScore: number;
	estBlock: number;
	n: number;
}

export interface PassCell {
	distanceM: number;
	lanePerpM: number;
	pComplete: number;
	pIntercept: number;
	estComplete: number;
	estIntercept: number;
	n: number;
}

const RING_R = 2.2;
const PARK_R = 17;

const freshState = (): MatchState => createMatchState(fixtureRequest(), resolveRuleset(), new Rng("physics-probe"));

/** Park everyone outside the play so only the placed players are in the flight. */
const park = (s: MatchState): void => {
	let i = 0;
	for (const p of s.players.values()) {
		p.pos = vecOf({ r: PARK_R, bearing: (i * 360) / s.players.size });
		p.vel = { x: 0, y: 0 };
		p.fatigue = 0;
		i += 1;
	}
};

const place = (p: PlayerLive, r: number, bearing: number): void => {
	p.pos = vecOf({ r, bearing });
	p.vel = { x: 0, y: 0 };
};

/** Step the ball until the flight settles or `until` seconds pass; nobody moves. */
const fly = (s: MatchState, loop: Resolver, until = 4): void => {
	const end = s.t + until;
	while (s.ball.kind === "flight" && s.t < end) {
		s.t += DT;
		s.elapsedSec += DT;
		loop.resolveBall(DT);
	}
};

/** One shot posture: the shooter on the heading + offset, the Warden `gap` off the shot line in the Ring. */
export const probeShots = (cell: { distanceM: number; offsetDeg: number; wardenGapDeg: number; warden: boolean; markerM?: number }, n: number, seed: string): ShotCell => {
	let scores = 0;
	let blocks = 0;
	let estScore = 0;
	let estBlock = 0;
	for (let i = 0; i < n; i++) {
		const s = freshState();
		park(s);
		s.heading = 0;
		s.keepStopped = false;
		const shooter = s.players.get(s.teams.home.onPitch[0]!)!;
		place(shooter, cell.distanceM, cell.offsetDeg);
		const w = cell.warden ? wardenOf(s, "away") : null;
		if (w) place(w, RING_R, cell.offsetDeg + cell.wardenGapDeg);
		// A marker goal side of the shooter, this far off him.
		if (cell.markerM !== undefined) place(s.players.get(s.teams.away.slots.S1!)!, cell.distanceM - cell.markerM, cell.offsetDeg);
		const sink = createEventSink();
		const loop = new MatchLoop(s, { sink, rng: new Rng(`${seed}:${i}`) }, "probe") as unknown as Resolver;
		loop.hold(shooter);
		if (i === 0) {
			const cp = polarOf(shooter.pos);
			const est = shotProbabilities(
				shooter.attrs,
				shooter.fatigue,
				{
					distanceM: cp.r,
					offsetDeg: offsetFromHeading(cp.bearing, s.heading, s.dir),
					warden: w ? { attrs: w.attrs, bearing: polarOf(w.pos).bearing, r: polarOf(w.pos).r, fatigue: w.fatigue, distM: dist(w.pos, shooter.pos) } : null,
					otherBlocker: laneBlocker(s, shooter, shooter.pos),
					shooterBearing: cp.bearing,
					rotationDegPerSec: s.rs.rotationDegPerSec,
				},
				s.rs,
				{ contest: releaseContest(s, shooter, shooter.pos) },
			);
			estScore = est.pScore;
			estBlock = est.pBlockWarden;
		}
		loop.releaseShot(shooter);
		fly(s, loop);
		for (const e of sink.events) {
			if (e.kind === "score") scores += 1;
			if (e.kind === "shot" && (e.outcome === "blocked_warden" || e.outcome === "blocked_other")) blocks += 1;
		}
	}
	return { ...cell, pScore: scores / n, pBlock: blocks / n, estScore, estBlock, n };
};

/** One pass posture: passer and receiver `d` apart across the pitch, one lane defender `perp` off the line. */
export const probePasses = (cell: { distanceM: number; lanePerpM: number }, n: number, seed: string): PassCell => {
	let complete = 0;
	let intercepted = 0;
	let estComplete = 0;
	let estIntercept = 0;
	for (let i = 0; i < n; i++) {
		const s = freshState();
		park(s);
		const from = s.players.get(s.teams.home.onPitch[0]!)!;
		const to = s.players.get(s.teams.home.onPitch[1]!)!;
		from.pos = { x: -cell.distanceM / 2, y: 12 };
		from.vel = { x: 0, y: 0 };
		to.pos = { x: cell.distanceM / 2, y: 12 };
		to.vel = { x: 0, y: 0 };
		const lane = s.players.get(s.teams.away.onPitch[1]!)!;
		lane.pos = { x: 0, y: 12 + cell.lanePerpM };
		lane.vel = { x: 0, y: 0 };
		const sink = createEventSink();
		const loop = new MatchLoop(s, { sink, rng: new Rng(`${seed}:${i}`) }, "probe") as unknown as Resolver;
		loop.hold(from);
		if (i === 0) {
			const fx = fatigueEffects(from.fatigue);
			const est = passProbabilities(from, to, from.pos, to.pos, [...onPitchPlayers(s, otherSide(from.side))], { wall: false, outputMult: fx.outputMult, mistakeGain: fx.mistakeGain, gravityMps2: s.rs.gravityMps2 });
			estComplete = est.pComplete;
			estIntercept = 1 - est.interceptors.reduce((acc, x) => acc * (1 - x.p), 1);
		}
		loop.releasePass(from, to, null);
		fly(s, loop);
		for (const e of sink.events) {
			if (e.kind === "pass" && e.complete) complete += 1;
			if (e.kind === "turnover" && e.cause === "intercept") intercepted += 1;
		}
	}
	return { ...cell, pComplete: complete / n, pIntercept: intercepted / n, estComplete, estIntercept, n };
};

export const SHOT_GRID = [
	...[4, 9, 14].flatMap((distanceM) => [0, 20].flatMap((offsetDeg) => [0, 10].map((wardenGapDeg) => ({ distanceM, offsetDeg, wardenGapDeg, warden: true })))),
	// The open anchors of `ANCHOR_P_*` in constants.ts: an empty Ring.
	...[4, 9].map((distanceM) => ({ distanceM, offsetDeg: 0, wardenGapDeg: 0, warden: false })),
];
export const PASS_GRID = [5, 10].flatMap((distanceM) => [0.3, 0.8].map((lanePerpM) => ({ distanceM, lanePerpM })));

const main = (): void => {
	const USAGE = "probe:physics [--n samples] [--seed s]";
	const { n, seed } = orUsage(USAGE, () => {
		const a = parseFlags(process.argv.slice(2), { numbers: ["n"], strings: ["seed"] });
		const n = a.num("n", 400);
		if (!Number.isInteger(n) || n < 1) throw new UsageError(`--n expects a whole number of at least 1, got ${JSON.stringify(n)}`);
		return { n, seed: a.str("seed", "physics") };
	});
	const pct = (x: number): string => `${(100 * x).toFixed(1)}%`.padStart(6);
	console.log(`probe:physics  seed=${seed}  n=${n} per cell\n`);
	console.log("shots: the flight resolver against shotProbabilities");
	console.log("   d(m)  offset  gap    score(mc)  score(est)   block(mc)  block(est)");
	for (const c of SHOT_GRID) {
		const r = probeShots(c, n, `${seed}:shot:${c.distanceM}:${c.offsetDeg}:${c.wardenGapDeg}:${c.warden}`);
		const gap = c.warden ? String(r.wardenGapDeg) : "--";
		console.log(`  ${String(r.distanceM).padStart(5)}  ${String(r.offsetDeg).padStart(6)}  ${gap.padStart(3)}     ${pct(r.pScore)}      ${pct(r.estScore)}      ${pct(r.pBlock)}     ${pct(r.estBlock)}`);
	}
	console.log("\npasses: the flight resolver against passProbabilities");
	console.log("   d(m)  perp(m)   complete(mc)  complete(est)   intercept(mc)  intercept(est)");
	for (const c of PASS_GRID) {
		const r = probePasses(c, n, `${seed}:pass:${c.distanceM}:${c.lanePerpM}`);
		console.log(`  ${String(r.distanceM).padStart(5)}  ${r.lanePerpM.toFixed(1).padStart(7)}      ${pct(r.pComplete)}       ${pct(r.estComplete)}         ${pct(r.pIntercept)}        ${pct(r.estIntercept)}`);
	}
};

if (process.argv[1] && process.argv[1].endsWith("probePhysics.ts")) main();
