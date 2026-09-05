/**
 * The match loop.
 *
 * A variable-dt event loop: each tick advances to the next instant of
 * interest (a ball arrival, the Keep releasing a scored ball, the carrier's
 * action ending, the possession clock, an exclusion ending, the Turn end),
 * integrates the Keep, every player and the ball over that interval, then
 * resolves whatever fired. Time is a conserved quantity: the last tick of a
 * Turn is clamped so the Turn ends at exactly its length (law 1.1), and
 * stoppage procedures spend wall time, never match time. The loop draws
 * from one stream in a fixed per-tick order; tactics and procedures draw on
 * their own forks; telemetry observes after the draws.
 */

import { centerOf } from "../../attributes/centers";
import { z50 } from "../../attributes/scale";
import { offsetFromHeading, signedDelta, wrapDeg } from "../../geometry/angles";
import { ballSpeedForDistance } from "../../geometry/lead";
import { reboundVelocity } from "../../geometry/coping";
import type { Rng } from "../../rng/Rng";
import { labels } from "../../rng/labels";
import { ruleOccupancy, ruleShotValue } from "../../rules/rulings";
import { adjustBetweenTurns } from "../../tactics/adjust";
import { recoverTurnBreak, fatigueEffects } from "../../tactics/fatigue";
import { recordConceded, recordOppShot, recordOppSpout, recordPossession, recordShotResult } from "../../tactics/intel";
import { nightFormOf } from "../../tactics/nightForm";
import { buildPlayCall } from "../../tactics/playbook";
import { chooseAttackPlay, chooseDefencePlay, type Situation } from "../../tactics/playSelect";
import type { EventSink, RotationDirection, Side, TurnLine, TurnNumber } from "../events";
import { offsetBin, radiusBin } from "../events";
import type { MatchTelemetry } from "../telemetry";
import type { TurnScore } from "../types";
import { samplePass, passProbabilities } from "./actions/pass";
import { sampleShot, shotProbabilities, reachM } from "./actions/shot";
import {
	ADVANTAGE_SEC,
	BLOCK_OTHER_RANGE,
	CLUTCH_MARGIN,
	CLUTCH_SECONDS,
	CLUTCH_SWING,
	DRUM_REBOUND,
	DT_MAX,
	DT_MIN,
	GROUND_DECEL,
	GROUND_FOUL_P,
	MARK_FOUL_RANGE,
	MARK_FOUL_RATE,
	MAX_TICKS_PER_TURN,
	MISS_REBOUND_MAX,
	MISS_REBOUND_MIN,
	PASS_SPEED,
	PLUG_P,
	REACT_BASE,
	REACT_GAIN,
	RELEASE_STEAL_P,
	SPOUT_CONTEST_RANGE,
	SPOUT_DECEL,
	STEP_LENGTH,
	TRANSIT_SD,
	WARDEN_CONTACT_RANGE,
	WARDEN_CONTACT_RATE,
} from "./constants";
import { contestFoulP, groundContest, stripHazard } from "./contest";
import { exclusionLength, recordFoul, removeFromPitch, rulingContext } from "./fouls";
import { assignTargets, integrateMovement, placeAt } from "./movement";
import { observePossessionEnd, observeTick, observeTurnEnd } from "./observe";
import { freePass, nearestOf, reenter, spin, stillShot, stillShooter } from "./restarts";
import { rosterTick } from "./roster";
import { decide, type Decision } from "./select";
import {
	carrier,
	dist,
	emptyTurnLine,
	isClutch,
	onPitchPlayers,
	otherSide,
	player,
	polarOf,
	radiusOf,
	secondsLeftMatch,
	vecOf,
	wardenOf,
	type MatchState,
	type PlayerLive,
	type Vec2,
} from "./state";

export interface LoopDeps {
	sink: EventSink;
	rng: Rng;
	telemetry?: MatchTelemetry;
}

export interface LoopResult {
	byTurn: TurnScore[];
	winner: Side;
	method: "regulation" | "suddenTurn" | "shootout";
	durationSec: number;
}

const dirName = (d: 1 | -1): RotationDirection => (d === 1 ? "cw" : "ccw");

const syncSink = (state: MatchState, sink: EventSink): void => {
	sink.t = state.t;
	sink.turn = state.turn;
	sink.clock = state.clock;
	sink.heading = state.heading;
	sink.score = [state.score[0], state.score[1]];
};

const reactionSec = (p: PlayerLive): number => Math.max(0.15, REACT_BASE - REACT_GAIN * (p.attrs.decision / 100));

const situationFor = (state: MatchState, side: Side): Situation => {
	const w = wardenOf(state, side);
	const me = side === "home" ? state.score[0] : state.score[1];
	const them = side === "home" ? state.score[1] : state.score[0];
	return {
		turn: state.turn,
		secondsLeftTurn: state.clock,
		secondsLeftMatch: secondsLeftMatch(state),
		margin: me - them,
		ownPlayers: state.teams[side].onPitch.length,
		oppPlayers: state.teams[otherSide(side)].onPitch.length,
		wardenOrbitLoadRevs: w?.orbitLoadRevs ?? 0,
		wardenFatigue: w?.fatigue ?? 0,
		sudden: state.sudden,
	};
};

export class MatchLoop {
	private readonly state: MatchState;
	private readonly sink: EventSink;
	private readonly rng: Rng;
	private readonly tel: MatchTelemetry | undefined;
	private readonly matchId: string;
	private suddenScored = false;

	constructor(state: MatchState, deps: LoopDeps, matchId: string) {
		this.state = state;
		this.sink = deps.sink;
		this.rng = deps.rng;
		this.tel = deps.telemetry;
		this.matchId = matchId;
	}

	run(): LoopResult {
		const s = this.state;
		const byTurn: TurnScore[] = [];
		for (let turn = 1; turn <= s.rs.turns; turn++) {
			byTurn.push(this.runTurn(turn as TurnNumber, s.rs.turnSeconds, turn === 2 ? -1 : 1, false));
		}
		let method: LoopResult["method"] = "regulation";
		if (s.score[0] === s.score[1]) {
			method = "suddenTurn";
			byTurn.push(this.runTurn(4, s.rs.suddenTurnMaxSeconds, 1, true));
			if (s.score[0] === s.score[1]) {
				method = "shootout";
				byTurn.push(this.shootout());
			}
		}
		const winner: Side = s.score[0] > s.score[1] ? "home" : "away";
		syncSink(s, this.sink);
		this.sink.emit({ kind: "matchEnd", winner, method });
		return { byTurn, winner, method, durationSec: s.t };
	}

	private runTurn(turn: TurnNumber, length: number, dir: 1 | -1, sudden: boolean): TurnScore {
		const s = this.state;
		s.turn = turn;
		s.dir = dir;
		s.clock = length;
		s.turnLength = length;
		s.turnStartT = s.t;
		s.sudden = sudden;
		s.ticksThisTurn = 0;
		this.suddenScored = false;
		const startScore: [number, number] = [s.score[0], s.score[1]];
		for (const p of s.players.values()) {
			p.line = emptyTurnLine();
			p.orbitLoadRevs = 0;
		}
		// Benches change between Turns 1 and 2 only (1.3).
		s.teams.home.gateBearing = turn === 1 ? 0 : 180;
		s.teams.away.gateBearing = turn === 1 ? 180 : 0;
		for (const side of ["home", "away"] as const) {
			const team = s.teams[side];
			team.sub = null;
			team.band = null;
			team.nextSubCheckT = s.t + 30;
			team.defenceCall = buildPlayCall(chooseDefencePlay(team.profile, situationFor(s, side), this.rng.fork(labels.play(team.teamId, team.possessionIndex)), team.intel), team.profile, team.onPitch.length);
		}
		syncSink(s, this.sink);
		this.sink.emit({ kind: "turnStart", direction: dirName(dir), durationSec: length });
		spin(s, this.sink);
		this.assignChasers();
		while (s.clock > 1e-9 && !(sudden && this.suddenScored)) {
			this.tick();
			if (++s.ticksThisTurn > MAX_TICKS_PER_TURN) throw new Error(`livelock: Turn ${turn} exceeded ${MAX_TICKS_PER_TURN} ticks at t=${s.t.toFixed(2)} ball=${s.ball.kind}`);
		}
		s.clock = Math.max(0, s.clock);
		this.endTurn(sudden);
		return { turn, direction: dirName(dir), home: s.score[0] - startScore[0], away: s.score[1] - startScore[1], seconds: s.t - s.turnStartT };
	}

	private endTurn(sudden: boolean): void {
		const s = this.state;
		observePossessionEnd(this.tel, s, "turnEnd");
		observeTurnEnd(this.tel, s);
		s.possession = { ...s.possession, side: null };
		const lines: Record<string, TurnLine> = {};
		for (const p of s.players.values()) lines[p.id] = { ...p.line, zoneSec: { ...p.line.zoneSec } };
		syncSink(s, this.sink);
		this.sink.emit({ kind: "turnEnd", lines });
		if (!sudden) {
			for (const p of s.players.values()) p.fatigue = recoverTurnBreak(p.fatigue, p.attrs);
			// The five-minute interval (1.3): adaptive coaches fold the Turn's evidence into their plan.
			for (const side of ["home", "away"] as const) {
				const team = s.teams[side];
				if (!team.plan) continue;
				const margin = side === "home" ? s.score[0] - s.score[1] : s.score[1] - s.score[0];
				const adj = adjustBetweenTurns(team.profile, team.plan, margin, team.intel, this.rng.fork(labels.adjust(team.teamId, s.turn)));
				team.profile = adj.profile;
				team.plan = adj.plan;
			}
		}
		// Excluded players do not serve through the interval; the clock is stopped (law 1.1 implies running time only).
		s.ball = { kind: "dead", reason: "apparatus" };
		s.advantage = null;
	}

	private shootout(): TurnScore {
		const s = this.state;
		s.turn = 5;
		s.clock = 0;
		s.sudden = false;
		const rng = this.rng.fork(labels.shootout(this.matchId));
		const start: [number, number] = [s.score[0], s.score[1]];
		syncSink(s, this.sink);
		this.sink.emit({ kind: "turnStart", direction: "cw", durationSec: 0 });
		const order: Side[] = ["home", "away"];
		const shooters: Record<Side, string[]> = { home: [...s.teams.home.stillShotOrder], away: [...s.teams.away.stillShotOrder] };
		let round = 0;
		for (;;) {
			for (const side of order) {
				const list = shooters[side];
				const id = list[round % Math.max(1, list.length)];
				const shooter = id ? player(s, id) : stillShooter(s, side);
				if (!shooter) continue;
				stillShot(s, this.sink, rng, side, "shootout", shooter);
				syncSink(s, this.sink);
			}
			round += 1;
			const diff = s.score[0] - s.score[1];
			if (round >= 3 && diff !== 0) break;
			if (round >= 3 && diff === 0 && round >= 3) {
				// Sudden death from the fourth round onward: continue until one side leads after a pair.
			}
			if (round > 40) break;
		}
		s.ball = { kind: "dead", reason: "apparatus" };
		syncSink(s, this.sink);
		this.sink.emit({ kind: "turnEnd", lines: {} });
		return { turn: 5, direction: "cw", home: s.score[0] - start[0], away: s.score[1] - start[1], seconds: 0 };
	}

	// --- the tick -------------------------------------------------------------

	private nextDt(): number {
		const s = this.state;
		let dt = DT_MAX;
		const consider = (until: number): void => {
			const d = until - s.t;
			if (d > 1e-9 && d < dt) dt = d;
		};
		const b = s.ball;
		if (b.kind === "flight") consider(b.arriveT);
		else if (b.kind === "transit") consider(b.exitT);
		else if (b.kind === "held") {
			consider(b.heldSinceT + s.rs.possessionSeconds);
			if (b.actionEndT !== null) consider(b.actionEndT);
			else consider(player(s, b.by).reactUntilT);
			if (b.action?.kind === "releaseRecover") consider(b.action.recoverT);
		}
		for (const p of s.players.values()) if (p.excludedUntilT !== null) consider(p.excludedUntilT);
		if (s.advantage) consider(s.advantage.sinceT + ADVANTAGE_SEC);
		if (dt < DT_MIN) dt = DT_MIN;
		if (dt > s.clock) dt = s.clock;
		return dt;
	}

	private tick(): void {
		const s = this.state;
		const dt = this.nextDt();
		// 1. Integrate.
		if (!s.keepStopped) s.heading = wrapDeg(s.heading + s.omega * dt);
		assignTargets(s);
		integrateMovement(s, dt);
		this.integrateCarrier(dt);
		this.integrateBall(dt);
		s.t += dt;
		s.clock -= dt;
		s.matchSeconds += dt;
		s.ticks += 1;
		if (s.ball.kind === "held") {
			const c = player(s, s.ball.by);
			if (Math.abs(offsetFromHeading(polarOf(c.pos).bearing, s.heading, s.dir)) <= s.rs.practicalHalfAngleDeg) s.possession.openSec += dt;
		}
		syncSink(s, this.sink);
		// 2. Resolve.
		this.resolveExclusions();
		this.resolveAdvantage();
		this.resolveBall(dt);
		this.assignChasers();
		this.hazards(dt);
		rosterTick(s, this.sink, this.rng, { onCrowding: (side, offender) => this.crowdingFoul(offender, side) });
		// 3. Observe.
		observeTick(this.tel, s, dt);
	}

	private integrateCarrier(dt: number): void {
		const s = this.state;
		if (s.ball.kind !== "held") return;
		const b = s.ball;
		const c = player(s, b.by);
		if (b.action?.kind === "carry") {
			const moved = Math.hypot(c.vel.x * dt, c.vel.y * dt);
			b.steps = Math.min(s.rs.possessionSteps, b.steps + moved / STEP_LENGTH);
			const arrived = dist(c.pos, b.action.target) <= 0.35;
			if (arrived || b.steps >= s.rs.possessionSteps - 1e-6 || Math.hypot(c.vel.x, c.vel.y) < 0.05) {
				this.sink.emit({
					kind: "carry",
					side: c.side,
					player: c.id,
					steps: Math.round(b.steps),
					seconds: s.t - b.heldSinceT,
					fromRadiusM: radiusOf(b.action.startPos),
					toRadiusM: radiusOf(c.pos),
				});
				b.action = null;
				b.actionEndT = null;
				c.mode = "formation";
				c.target = null;
			}
		}
	}

	private integrateBall(dt: number): void {
		const s = this.state;
		if (s.ball.kind !== "ground") return;
		const b = s.ball;
		const speed = Math.hypot(b.vel.x, b.vel.y);
		if (speed > 1e-6) {
			const ns = Math.max(0, speed - b.decel * dt);
			b.vel = { x: (b.vel.x / speed) * ns, y: (b.vel.y / speed) * ns };
			b.pos = { x: b.pos.x + b.vel.x * dt, y: b.pos.y + b.vel.y * dt };
			const r = radiusOf(b.pos);
			if (r >= s.rs.pitchRadiusM - 0.1) {
				// Live rebound off the coping (3.7).
				const bearing = polarOf(b.pos).bearing;
				b.vel = reboundVelocity(b.vel, bearing);
				b.pos = vecOf({ r: s.rs.pitchRadiusM - 0.15, bearing });
			} else if (r <= 0.9) {
				// Dead rebound off the drum exterior (4.1).
				const bearing = polarOf(b.pos).bearing;
				const v = reboundVelocity(b.vel, wrapDeg(bearing + 180));
				b.vel = { x: v.x * DRUM_REBOUND, y: v.y * DRUM_REBOUND };
				b.pos = vecOf({ r: 0.95, bearing });
			}
		}
		// A ball at rest inside the Collar is unreachable (6.1): the Keepwright rolls it clear after a beat.
		if (radiusOf(b.pos) < s.rs.collarRadiusM + 0.15 && Math.hypot(b.vel.x, b.vel.y) < 0.3 && s.t - b.sinceT > 2) {
			const bearing = polarOf(b.pos).bearing;
			b.pos = vecOf({ r: s.rs.collarRadiusM + 0.5, bearing });
			b.sinceT = s.t;
		}
	}

	// --- resolution -------------------------------------------------------------

	private resolveExclusions(): void {
		const s = this.state;
		for (const p of s.players.values()) {
			if (p.excludedUntilT !== null && s.t >= p.excludedUntilT - 1e-9 && !p.dismissed) reenter(s, this.sink, p);
		}
	}

	private resolveAdvantage(): void {
		const s = this.state;
		const a = s.advantage;
		if (!a) return;
		const stillTheirs = (s.ball.kind === "held" && player(s, s.ball.by).side === a.side) || (s.ball.kind === "flight" && s.ball.side === a.side);
		if (!stillTheirs) {
			// Lapsed on a change of hands: bring it back for the free pass (8.2).
			s.advantage = null;
			const victim = player(s, a.victim);
			this.sink.emit({ kind: "advantage", side: a.side, lapsed: true });
			this.giveFreePass(a.side, victim.pos, victim);
			return;
		}
		if (s.t - a.sinceT >= ADVANTAGE_SEC - 1e-9) {
			s.advantage = null;
			this.sink.emit({ kind: "advantage", side: a.side, lapsed: true });
		}
	}

	private resolveBall(dt: number): void {
		const s = this.state;
		const b = s.ball;
		switch (b.kind) {
			case "flight":
				if (s.t >= b.arriveT - 1e-9) this.resolveArrival();
				return;
			case "transit":
				if (s.t >= b.exitT - 1e-9) this.spoutExit();
				return;
			case "ground":
				this.resolveGround();
				return;
			case "held":
				this.resolveHeld(dt);
				return;
			default:
				return;
		}
	}

	private resolveHeld(dt: number): void {
		const s = this.state;
		if (s.ball.kind !== "held") return;
		const b = s.ball;
		const c = player(s, b.by);
		const heldSec = s.t - b.heldSinceT;
		// Four-and-four (3.3).
		if (heldSec >= s.rs.possessionSeconds - 1e-9 || b.steps > s.rs.possessionSteps + 1e-6) {
			this.violation(c, b.steps > s.rs.possessionSteps + 1e-6 ? "steps" : "seconds");
			return;
		}
		// Release and recover (3.4).
		if (b.action?.kind === "releaseRecover") {
			if (s.t >= b.action.recoverT - 1e-9) {
				const near = onPitchPlayers(s, otherSide(c.side)).filter((d) => dist(d.pos, c.pos) <= 1.0);
				const stolen =
					near.length > 0 &&
					this.rng.chance(
						Math.max(0, RELEASE_STEAL_P * fatigueEffects(c.fatigue).mistakeGain * (1 - 0.6 * z50(c.attrs.security, centerOf("security"))) * (1 + 0.8 * z50(near[0]!.attrs.stripping, centerOf("stripping")))),
					);
				if (stolen) {
					const d = near[0]!;
					this.sink.emit({ kind: "turnover", side: c.side, player: c.id, cause: "strip", by: d.id });
					observePossessionEnd(this.tel, s, "turnover");
					this.takePossession(d, "strip");
					return;
				}
				this.sink.emit({ kind: "recover", side: c.side, player: c.id });
				b.heldSinceT = s.t;
				b.steps = 0;
				b.releaseUsed = true;
				b.action = null;
				b.actionEndT = null;
				c.reactUntilT = s.t + 0.2;
			}
			return;
		}
		if (b.action?.kind === "hold" && s.t >= b.action.untilT - 1e-9) {
			b.action = null;
			b.actionEndT = null;
		}
		if (b.action === null && s.t >= c.reactUntilT - 1e-9) {
			this.execute(c, decide(s, c, this.rng));
			return;
		}
		// Strip pressure over the tick.
		if (heldSec > 0.15) {
			const r = stripHazard(s, c, dt, this.rng, s.teams[otherSide(c.side)].defenceCall.foulDiscipline);
			if (r.kind === "strip") {
				this.sink.emit({ kind: "turnover", side: c.side, player: c.id, cause: "strip", by: r.defender.id });
				observePossessionEnd(this.tel, s, "turnover");
				this.takePossession(r.defender, "strip");
			} else if (r.kind === "foul") {
				this.contestFoul(r.defender, c, r.type);
			}
		}
	}

	private execute(c: PlayerLive, d: Decision): void {
		const s = this.state;
		if (s.ball.kind !== "held") return;
		const b = s.ball;
		switch (d.kind) {
			case "hold":
				b.action = { kind: "hold", untilT: d.untilT };
				b.actionEndT = d.untilT;
				return;
			case "carry":
				b.action = { kind: "carry", target: d.target, stepsBudget: s.rs.possessionSteps - b.steps, startPos: { ...c.pos } };
				b.actionEndT = null;
				c.mode = "carry";
				c.target = d.target;
				return;
			case "releaseRecover":
				this.sink.emit({ kind: "release", side: c.side, player: c.id });
				b.action = { kind: "releaseRecover", recoverT: s.t + 0.6 };
				b.actionEndT = s.t + 0.6;
				return;
			case "pass":
				this.releasePass(c, d.to, d.wall);
				return;
			case "shot":
				this.releaseShot(c);
				return;
		}
	}

	// --- passes ------------------------------------------------------------------

	private releasePass(c: PlayerLive, to: PlayerLive, wall: { point: Vec2; bearing: number; legs: [number, number] } | null): void {
		const s = this.state;
		const fx = fatigueEffects(c.fatigue);
		const opp = onPitchPlayers(s, otherSide(c.side));
		const legs = wall ? wall.legs : null;
		const flightGuess = legs ? legs[0] / PASS_SPEED + legs[1] / (PASS_SPEED * 0.58) : dist(c.pos, to.pos) / PASS_SPEED;
		const target = { x: to.pos.x + to.vel.x * flightGuess, y: to.pos.y + to.vel.y * flightGuess };
		const probs = passProbabilities(c, to, c.pos, target, opp, { wall: !!wall, ...(legs ? { legs } : {}), outputMult: fx.outputMult, mistakeGain: fx.mistakeGain });
		const sample = samplePass(this.rng, probs, legs ? legs[0] + legs[1] : dist(c.pos, target));
		const resolution =
			sample.kind === "catch"
				? ({ kind: "catch", receiver: to.id } as const)
				: sample.kind === "intercept"
					? ({ kind: "intercept", by: sample.by } as const)
					: sample.kind === "drop"
						? ({ kind: "drop" } as const)
						: ({ kind: "copingOut" } as const);
		s.teams[c.side].freePassPending = false;
		s.possession.passes += 1;
		s.ball = {
			kind: "flight",
			by: c.id,
			side: c.side,
			purpose: wall ? "wallPass" : "pass",
			from: { ...c.pos },
			to: target,
			releaseT: s.t,
			arriveT: s.t + Math.max(0.15, probs.flightSec),
			intended: to.id,
			copingBearing: wall ? wall.bearing : null,
			resolution,
		};
		c.mode = "formation";
		c.target = null;
		if (this.tel) this.tel.passDistancesM.push(legs ? legs[0] + legs[1] : dist(c.pos, target));
		if (this.tel && wall) this.tel.wallPassAttempts += 1;
	}

	// --- shots -------------------------------------------------------------------

	private releaseShot(c: PlayerLive): void {
		const s = this.state;
		const cp = polarOf(c.pos);
		const offset = offsetFromHeading(cp.bearing, s.heading, s.dir);
		const w = wardenOf(s, otherSide(c.side));
		// Nearest other defender to the shot line within range of the shooter.
		let other: { attrs: PlayerLive["attrs"]; perpM: number; id: string } | null = null;
		const ux = -c.pos.x / Math.max(1e-6, cp.r);
		const uy = -c.pos.y / Math.max(1e-6, cp.r);
		for (const d of onPitchPlayers(s, otherSide(c.side))) {
			if (d.isWarden) continue;
			const px = d.pos.x - c.pos.x;
			const py = d.pos.y - c.pos.y;
			const along = px * ux + py * uy;
			if (along < 0 || along > 2.5) continue;
			const perp = Math.abs(px * uy - py * ux);
			if (perp <= BLOCK_OTHER_RANGE && (!other || perp < other.perpM)) other = { attrs: d.attrs, perpM: perp, id: d.id };
		}
		const team = s.teams[c.side];
		const clutch = isClutch(s, CLUTCH_SECONDS, CLUTCH_MARGIN) ? CLUTCH_SWING * 0.2 * z50(c.attrs.composure, centerOf("composure")) : 0;
		const probs = shotProbabilities(
			c.attrs,
			c.fatigue,
			{
				distanceM: cp.r,
				offsetDeg: offset,
				warden: w ? { attrs: w.attrs, bearing: polarOf(w.pos).bearing, r: polarOf(w.pos).r, fatigue: w.fatigue, distM: dist(w.pos, c.pos) } : null,
				otherBlocker: other ? { attrs: other.attrs, perpM: other.perpM } : null,
				shooterBearing: cp.bearing,
				rotationDegPerSec: s.keepStopped ? 0 : s.rs.rotationDegPerSec,
			},
			s.rs,
			{ nightForm: nightFormOf(team.nightForm, c.id), clutchAdj: clutch },
		);
		const sample = sampleShot(this.rng, probs, cp.r);
		const wardenOnAxis = !!w && Math.abs(signedDelta(polarOf(w.pos).bearing, s.heading)) <= 15 && probs.wardenInReach;
		if (w && wardenOnAxis) w.line.wardenOnAxisShotsFaced += 1;
		// Plugging risk on a reach-block (5.4, B.7).
		let plugging = false;
		if (w && probs.wardenInReach && (sample.outcome === "blocked_warden" || sample.deflected)) {
			plugging = this.rng.chance(Math.max(0, PLUG_P * (1 - z50(w.attrs.discipline, centerOf("discipline")))));
		}
		const ruling = ruleShotValue(rulingContext(s), {
			releaseRadiusM: cp.r,
			kicked: false,
			defenderPropelled: sample.deflected,
			defenderTipped: sample.tipped,
			stillShot: false,
		});
		const flight = cp.r / ballSpeedForDistance(cp.r);
		const assist = s.lastPasser && s.lastPasser.id !== c.id && s.t - s.lastPasser.t <= 2.5 ? s.lastPasser.id : null;
		const wall = s.lastPasser !== null && s.lastPasser.wall;
		let landing: Vec2;
		if (sample.outcome === "blocked_warden" && w) landing = vecOf({ r: Math.max(s.rs.ringRadiusM + 0.3, polarOf(w.pos).r + 0.8), bearing: wrapDeg(polarOf(w.pos).bearing + this.rng.gauss(0, 12)) });
		else if (sample.outcome === "blocked_other" && other) {
			const o = player(s, other.id);
			landing = vecOf({ r: Math.max(s.rs.ringRadiusM + 0.3, radiusOf(o.pos) + 0.6), bearing: wrapDeg(polarOf(o.pos).bearing + this.rng.gauss(0, 15)) });
		} else landing = vecOf({ r: MISS_REBOUND_MIN + this.rng.next() * (MISS_REBOUND_MAX - MISS_REBOUND_MIN), bearing: wrapDeg(cp.bearing + this.rng.gauss(0, 25)) });
		s.possession.shots += 1;
		if (this.tel) this.tel.shotDistancesM.push(cp.r);
		s.ball = {
			kind: "flight",
			by: c.id,
			side: c.side,
			purpose: "shot",
			from: { ...c.pos },
			to: { x: 0, y: 0 },
			releaseT: s.t,
			arriveT: s.t + Math.max(0.15, flight),
			intended: null,
			copingBearing: null,
			resolution: {
				kind: "shot",
				outcome: sample.outcome,
				blocker: sample.outcome === "blocked_warden" ? (w?.id ?? null) : sample.outcome === "blocked_other" ? (other?.id ?? null) : null,
				deflected: ruling.deflected,
				tipped: ruling.tipped,
				releaseRadiusM: cp.r,
				offsetDeg: offset,
				value: cp.r > s.rs.cinderRadiusM ? s.rs.outsidePoints : s.rs.insidePoints,
				assist,
				wall,
				overCoping: sample.overCoping,
				landing,
			},
		};
		c.mode = "formation";
		c.target = null;
		if (plugging && w) {
			// The arm was inside the Throat: Plugging, major, always; the shot is dead.
			this.majorFoul(w, c, "plugging", false);
		}
	}

	private resolveArrival(): void {
		const s = this.state;
		if (s.ball.kind !== "flight") return;
		const f = s.ball;
		const shooter = player(s, f.by);
		const res = f.resolution;
		if (res.kind === "shot") {
			const inCone = Math.abs(res.offsetDeg) <= s.rs.practicalHalfAngleDeg;
			const attempt = {
				side: shooter.side,
				player: shooter.id,
				value: res.value,
				radiusM: res.releaseRadiusM,
				radiusBin: radiusBin(res.releaseRadiusM),
				offsetDeg: res.offsetDeg,
				offsetBin: offsetBin(res.offsetDeg),
				inCone,
				kicked: false,
				...(res.assist ? { assist: res.assist } : {}),
				...(res.wall ? { wall: true as const } : {}),
			};
			const oppTeam = s.teams[otherSide(shooter.side)];
			if (oppTeam.intel) recordOppShot(oppTeam.intel, res.offsetDeg, res.releaseRadiusM);
			if (res.outcome === "score") {
				const ruling = ruleShotValue(rulingContext(s), {
					releaseRadiusM: res.releaseRadiusM,
					kicked: false,
					defenderPropelled: res.deflected,
					defenderTipped: res.tipped,
					stillShot: false,
				});
				this.addScore(shooter.side, ruling.points);
				this.sink.emit({
					kind: "score",
					...attempt,
					points: ruling.points,
					headingAtEntry: s.heading,
					deflected: ruling.deflected,
					...(ruling.tipped ? { tipped: true as const } : {}),
				});
				s.teams[shooter.side].pointsThisPossession += ruling.points;
				const team = s.teams[shooter.side];
				if (team.intel) recordShotResult(team.intel, shooter.id, true);
				if (oppTeam.intel) recordShotResult(oppTeam.intel, shooter.id, true);
				observePossessionEnd(this.tel, s, "score");
				this.closePossession();
				const transit = Math.max(1.2, Math.min(1.8, this.rng.gauss(s.rs.transitSeconds, TRANSIT_SD)));
				s.ball = { kind: "transit", enteredT: s.t, exitT: s.t + transit, entryHeading: s.heading, scoredBy: shooter.side };
				if (s.sudden) this.suddenScored = true;
				return;
			}
			this.sink.emit({ kind: "shot", ...attempt, outcome: res.outcome, ...(res.blocker ? { blocker: res.blocker } : {}) });
			const team = s.teams[shooter.side];
			if (team.intel) recordShotResult(team.intel, shooter.id, false);
			if (oppTeam.intel) recordShotResult(oppTeam.intel, shooter.id, false);
			if (res.blocker && res.outcome === "blocked_warden") {
				const w = player(s, res.blocker);
				if (Math.abs(signedDelta(polarOf(w.pos).bearing, s.heading)) <= 15) w.line.wardenOnAxisBlocks += 1;
			}
			if (res.overCoping) {
				this.overCoping(shooter);
				return;
			}
			s.ball = { kind: "ground", pos: res.landing, vel: { x: 0, y: 0 }, lastTouch: shooter.id, lastTouchSide: shooter.side, sinceT: s.t, fromSpout: null, decel: GROUND_DECEL, origin: res.blocker ? "block" : "miss" };
			return;
		}
		// Passes.
		const passer = shooter;
		const distanceM = f.copingBearing !== null ? dist(f.from, vecOf({ r: s.rs.pitchRadiusM, bearing: f.copingBearing })) + dist(vecOf({ r: s.rs.pitchRadiusM, bearing: f.copingBearing }), f.to) : dist(f.from, f.to);
		const emitPass = (complete: boolean): void => {
			if (f.copingBearing !== null) {
				this.sink.emit({ kind: "wallPass", side: passer.side, from: passer.id, to: f.intended ?? passer.id, distanceM, complete, copingBearing: f.copingBearing });
				if (this.tel && complete) this.tel.wallPassComplete += 1;
			} else this.sink.emit({ kind: "pass", side: passer.side, from: passer.id, to: f.intended ?? passer.id, distanceM, complete });
		};
		if (res.kind === "catch") {
			const r = player(s, res.receiver);
			if (!r.onPitch) {
				emitPass(false);
				s.ball = { kind: "ground", pos: f.to, vel: { x: 0, y: 0 }, lastTouch: passer.id, lastTouchSide: passer.side, sinceT: s.t, fromSpout: null, decel: GROUND_DECEL, origin: "drop" };
				return;
			}
			emitPass(true);
			const rp = polarOf(r.pos);
			this.sink.emit({ kind: "catch", side: r.side, player: r.id, radiusM: rp.r, bearing: rp.bearing });
			s.lastPasser = { id: passer.id, t: s.t, wall: f.copingBearing !== null };
			this.hold(r);
			this.occupancyOnPlay(r, false);
			return;
		}
		if (res.kind === "intercept") {
			emitPass(false);
			const d = player(s, res.by);
			this.sink.emit({ kind: "turnover", side: passer.side, player: passer.id, cause: "intercept", by: d.id });
			observePossessionEnd(this.tel, s, "turnover");
			this.takePossession(d, "intercept");
			return;
		}
		if (res.kind === "copingOut") {
			emitPass(false);
			this.overCoping(passer);
			return;
		}
		emitPass(false);
		if (f.intended) this.sink.emit({ kind: "drop", side: passer.side, player: f.intended });
		const landing = vecOf({ r: Math.max(s.rs.ringRadiusM + 0.4, Math.min(s.rs.pitchRadiusM - 0.5, polarOf(f.to).r + this.rng.gauss(0, 1.0))), bearing: wrapDeg(polarOf(f.to).bearing + this.rng.gauss(0, 6)) });
		s.ball = { kind: "ground", pos: landing, vel: { x: 0, y: 0 }, lastTouch: passer.id, lastTouchSide: passer.side, sinceT: s.t, fromSpout: null, decel: GROUND_DECEL, origin: "drop" };
	}

	// --- ground balls and the Spout ----------------------------------------------

	private spoutExit(): void {
		const s = this.state;
		if (s.ball.kind !== "transit") return;
		const exitHeading = wrapDeg(s.ball.entryHeading + 180 + s.dir * 9);
		const dirv = vecOf({ r: 1, bearing: exitHeading });
		s.ball = {
			kind: "ground",
			pos: vecOf({ r: 0.85, bearing: exitHeading }),
			vel: { x: dirv.x * s.rs.spoutSpeedMps, y: dirv.y * s.rs.spoutSpeedMps },
			lastTouch: "",
			lastTouchSide: s.ball.scoredBy,
			sinceT: s.t,
			fromSpout: s.ball.scoredBy,
			decel: SPOUT_DECEL,
			origin: "spout",
		};
	}

	/** Nearest one (or two under a Spout press) per side chase a ground ball. */
	private assignChasers(): void {
		const s = this.state;
		if (s.ball.kind !== "ground") {
			for (const p of s.players.values()) if (p.mode === "ball") p.mode = "formation";
			return;
		}
		const pos = s.ball.pos;
		for (const side of ["home", "away"] as const) {
			const team = s.teams[side];
			const press = s.ball.fromSpout !== null && s.ball.fromSpout !== side && team.defenceCall.spoutPress;
			const n = press ? 2 : 1;
			const suspended = s.t < team.occupancySuspendedUntilT;
			const ballInside = radiusOf(pos) <= s.rs.cinderRadiusM;
			const insideNow = team.onPitch.filter((id) => radiusOf(player(s, id).pos) <= s.rs.cinderRadiusM).length;
			// A fourth player may not go in after a ball inside the Cinder (6.3); the chase falls to those already inside.
			const restrict = ballInside && !suspended && insideNow >= s.rs.cinderOccupancy;
			// The Warden leaves the Ring for a ball only when nobody else may reach it (5.1, 6.2).
			const ringBall = radiusOf(pos) <= s.rs.ringRadiusM + 0.5;
			const cands = team.onPitch
				.map((id) => player(s, id))
				.filter((p) => p.mode !== "gate" && p.mode !== "procedure" && p.mode !== "carry")
				.filter((p) => !restrict || radiusOf(p.pos) <= s.rs.cinderRadiusM)
				.filter((p) => !p.isWarden || ringBall)
				.sort((a, b) => dist(a.pos, pos) - dist(b.pos, pos) || (a.id < b.id ? -1 : 1));
			cands.forEach((p, i) => {
				p.mode = i < n ? "ball" : p.mode === "ball" ? "formation" : p.mode;
			});
		}
	}

	private resolveGround(): void {
		const s = this.state;
		if (s.ball.kind !== "ground") return;
		const b = s.ball;
		const res = groundContest(s, b.pos, this.rng, null);
		if (!res) return;
		const picker = res.picker;
		const collector = picker;
		if (b.fromSpout !== null) {
			const contested = res.contested || onPitchPlayers(s, otherSide(picker.side)).some((o) => dist(o.pos, b.pos) <= SPOUT_CONTEST_RANGE);
			this.sink.emit({ kind: "spout", side: picker.side, player: picker.id, contested, secondsLipToFirstTouch: s.t - b.sinceT, afterScoreBy: b.fromSpout });
			const scoringTeam = s.teams[b.fromSpout];
			const oppTeam = s.teams[otherSide(b.fromSpout)];
			if (oppTeam.intel) recordOppSpout(oppTeam.intel, contested);
			if (this.tel) this.tel[b.fromSpout].spoutArrivalGapSec.push(s.t - b.sinceT);
			if (picker.side !== b.fromSpout) {
				const loser = nearestOf(s, b.fromSpout, b.pos);
				if (loser) this.sink.emit({ kind: "turnover", side: b.fromSpout, player: loser.id, cause: "spout_lost", by: picker.id });
			}
			void scoringTeam;
		} else {
			const pp = polarOf(picker.pos);
			this.sink.emit({ kind: "catch", side: picker.side, player: picker.id, radiusM: pp.r, bearing: pp.bearing, loose: true });
			if (b.origin === "drop" && b.lastTouch !== "" && b.lastTouchSide !== picker.side) {
				const loser = player(s, b.lastTouch);
				this.sink.emit({ kind: "turnover", side: loser.side, player: loser.id, cause: "intercept", by: picker.id });
				observePossessionEnd(this.tel, s, "turnover");
			}
		}
		// Possible contest foul between opposing contestants (7.2 shoulder-to-shoulder).
		if (res.contested) {
			const opp = res.contestants.find((p) => p.side !== picker.side);
			if (opp && this.rng.chance(contestFoulP(GROUND_FOUL_P, opp))) {
				this.contestFoul(opp, picker, "pushing");
				if (s.ball.kind !== "ground") return;
			}
		}
		this.takePossession(collector, "ground");
	}

	// --- possession bookkeeping ---------------------------------------------------

	private hold(p: PlayerLive): void {
		const s = this.state;
		s.ball = { kind: "held", by: p.id, heldSinceT: s.t, steps: 0, releaseUsed: false, actionEndT: null, action: null };
		p.reactUntilT = s.t + reactionSec(p);
		p.mode = "formation";
		p.target = null;
		if (s.possession.side !== p.side) this.startPossession(p.side);
	}

	private takePossession(p: PlayerLive, how: "strip" | "intercept" | "ground"): void {
		const s = this.state;
		if (s.possession.side !== null && s.possession.side !== p.side && how !== "ground") observePossessionEnd(this.tel, s, "turnover");
		this.hold(p);
		if (how === "ground") this.occupancyOnPlay(p, true);
	}

	private startPossession(side: Side): void {
		const s = this.state;
		const prev = s.possession.side;
		if (prev !== null) {
			const prevTeam = s.teams[prev];
			if (prevTeam.intel) recordPossession(prevTeam.intel, prevTeam.currentPlay, prevTeam.pointsThisPossession);
			const oppTeam = s.teams[otherSide(prev)];
			if (oppTeam.intel) recordConceded(oppTeam.intel, oppTeam.currentPlay, prevTeam.pointsThisPossession);
			prevTeam.pointsThisPossession = 0;
		}
		s.possession = { side, startT: s.t, startHeading: s.heading, index: s.possession.index + 1, shots: 0, passes: 0, openSec: 0 };
		const team = s.teams[side];
		const opp = s.teams[otherSide(side)];
		team.possessionIndex += 1;
		team.rushing = false;
		team.holdHeading = s.heading;
		team.freePassPending = false;
		const atk = chooseAttackPlay(team.profile, situationFor(s, side), this.rng.fork(labels.play(team.teamId, team.possessionIndex)), team.intel);
		team.currentPlay = atk;
		team.attackCall = buildPlayCall(atk, team.profile, team.onPitch.length);
		const def = chooseDefencePlay(opp.profile, situationFor(s, otherSide(side)), this.rng.fork(labels.play(opp.teamId, team.possessionIndex)), opp.intel);
		opp.currentPlay = def;
		opp.defenceCall = buildPlayCall(def, opp.profile, opp.onPitch.length);
		s.lastPasser = null;
	}

	private closePossession(): void {
		const s = this.state;
		s.possession = { ...s.possession, side: null };
		s.lastPasser = null;
	}

	private addScore(side: Side, points: number): void {
		const s = this.state;
		if (side === "home") s.score = [s.score[0] + points, s.score[1]];
		else s.score = [s.score[0], s.score[1] + points];
		syncSink(s, this.sink);
	}

	// --- fouls and restarts -------------------------------------------------------

	private violation(c: PlayerLive, type: "steps" | "seconds"): void {
		const s = this.state;
		recordFoul(s, this.sink, c, { victim: null, type, victimShooting: false, preventedShot: false });
		this.sink.emit({ kind: "turnover", side: c.side, player: c.id, cause: type });
		observePossessionEnd(this.tel, s, "turnover");
		c.mode = "formation";
		c.target = null;
		this.giveFreePass(otherSide(c.side), c.pos, null);
	}

	private giveFreePass(side: Side, at: Vec2, preferred: PlayerLive | null): void {
		const s = this.state;
		this.closePossession();
		freePass(s, this.sink, side, at, preferred);
		if (s.ball.kind === "held") this.startPossession(side);
	}

	/** Occupancy ruling when a player plays the ball (6.3, 11.3 convention). */
	private occupancyOnPlay(p: PlayerLive, loose: boolean): void {
		const s = this.state;
		void loose;
		const team = s.teams[p.side];
		const radii = onPitchPlayers(s, p.side).map((x) => radiusOf(x.pos));
		const ruling = ruleOccupancy(rulingContext(s), {
			radii,
			playingBall: true,
			passingThrough: false,
			wearsBands: p.isWarden,
			radiusM: radiusOf(p.pos),
			suspended: s.t < team.occupancySuspendedUntilT,
			forcedIn: false,
		});
		if (!ruling) return;
		if (ruling.foulType === "plugging") {
			this.majorFoul(p, null, "plugging", false);
			return;
		}
		this.crowdingFoul(p, p.side);
	}

	private crowdingFoul(offender: PlayerLive, side: Side): void {
		const s = this.state;
		const preventedShot = false;
		const out = recordFoul(s, this.sink, offender, { victim: null, type: "crowding", victimShooting: false, preventedShot });
		if (out.class === "major") {
			this.applyMajor(offender, otherSide(side));
			return;
		}
		// With the ball inside the Keep, dead, or still rolling out of the Spout, there is nothing to restart:
		// the Spout hand-off is the sanction and whoever reaches the ball plays on.
		if (s.ball.kind === "transit" || s.ball.kind === "dead" || (s.ball.kind === "ground" && s.ball.fromSpout !== null)) return;
		if (s.ball.kind === "held" && player(s, s.ball.by).side === side) {
			observePossessionEnd(this.tel, s, "foul");
		}
		this.giveFreePass(otherSide(side), offender.pos, null);
	}

	private contestFoul(defender: PlayerLive, victim: PlayerLive, type: "holding" | "pushing" | "highContact"): void {
		const s = this.state;
		const shooting = s.ball.kind === "held" && s.ball.by === victim.id && s.ball.action === null;
		const out = recordFoul(s, this.sink, defender, { victim, type, victimShooting: false, preventedShot: false });
		void shooting;
		if (out.class === "major") {
			this.applyMajor(defender, victim.side, victim);
			return;
		}
		// Minor: the fouled team keeps the ball; hold for advantage (8.2).
		if (s.ball.kind === "held" && player(s, s.ball.by).side === victim.side) {
			if (!s.advantage) {
				s.advantage = { side: victim.side, sinceT: s.t, offender: defender.id, victim: victim.id, type: type === "highContact" ? "pushing" : type, inCone: out.inCone };
				this.sink.emit({ kind: "advantage", side: victim.side });
			}
			return;
		}
		this.giveFreePass(victim.side, victim.pos, victim);
	}

	private majorFoul(offender: PlayerLive, victim: PlayerLive | null, type: "plugging" | "wardenContact", preventedShot: boolean): void {
		const s = this.state;
		recordFoul(s, this.sink, offender, { victim, type, victimShooting: false, preventedShot });
		this.applyMajor(offender, otherSide(offender.side), victim);
	}

	/** Clock stops, Still Shot to the fouled team, exclusion or dismissal for the offender (7.8). */
	private applyMajor(offender: PlayerLive, fouledSide: Side, _victim: PlayerLive | null = null): void {
		const s = this.state;
		if (s.possession.side !== null) observePossessionEnd(this.tel, s, "foul");
		this.closePossession();
		s.advantage = null;
		const c = carrier(s);
		if (c) {
			c.mode = "formation";
			c.target = null;
		}
		this.sink.emit({ kind: "clockStop", reason: "majorFoul" });
		const dismissal = offender.foulsMajor >= 2;
		if (dismissal) {
			removeFromPitch(s, this.sink, offender, null);
			this.sink.emit({ kind: "dismissal", side: offender.side, player: offender.id });
		} else {
			const until = s.t + exclusionLength(s);
			removeFromPitch(s, this.sink, offender, until);
			this.sink.emit({ kind: "exclusionStart", side: offender.side, player: offender.id, untilT: until });
		}
		for (const side of ["home", "away"] as const) {
			const team = s.teams[side];
			team.attackCall = buildPlayCall(team.attackCall.playId, team.profile, team.onPitch.length);
			team.defenceCall = buildPlayCall(team.defenceCall.playId, team.profile, team.onPitch.length);
		}
		s.ball = { kind: "dead", reason: "majorFoul" };
		const made = stillShot(s, this.sink, this.rng, fouledSide, "major");
		if (this.tel) {
			this.tel.stillShots.attempts += 1;
			if (made) this.tel.stillShots.made += 1;
		}
		syncSink(s, this.sink);
		if (made && s.sudden) this.suddenScored = true;
		this.sink.emit({ kind: "clockStart" });
		this.assignChasers();
	}

	private overCoping(lastTouch: PlayerLive): void {
		const s = this.state;
		this.sink.emit({ kind: "turnover", side: lastTouch.side, player: lastTouch.id, cause: "coping_out" });
		observePossessionEnd(this.tel, s, "turnover");
		if (this.tel) this.tel.ballOverCoping += 1;
		this.sink.emit({ kind: "clockStop", reason: "copingOut" });
		s.stoppedSec += 8;
		this.sink.emit({ kind: "clockStart" });
		const bearing = polarOf(lastTouch.pos).bearing;
		this.giveFreePass(otherSide(lastTouch.side), vecOf({ r: s.rs.vergeRadiusM, bearing }), null);
	}

	// --- continuous hazards -------------------------------------------------------

	private hazards(dt: number): void {
		const s = this.state;
		// No play on a dead ball or one inside the Keep (4.5).
		if (s.ball.kind === "dead" || s.ball.kind === "transit") return;
		const possSide = s.possession.side;
		// Warden contact (5.5): an opponent pressing the Warden.
		for (const side of ["home", "away"] as const) {
			const w = wardenOf(s, side);
			if (!w) continue;
			for (const o of onPitchPlayers(s, otherSide(side))) {
				if (o.isWarden) continue;
				if (dist(o.pos, w.pos) <= WARDEN_CONTACT_RANGE) {
					const p = contestFoulP(WARDEN_CONTACT_RATE, o) * dt;
					if (this.rng.chance(Math.min(0.5, p))) {
						this.majorFoul(o, w, "wardenContact", false);
						return;
					}
				}
			}
		}
		// Marking inside the cone: a defender leaning on an attacker in the cone (7.2).
		if (possSide) {
			const defSide = otherSide(possSide);
			const disc = s.teams[defSide].defenceCall.foulDiscipline;
			for (const a of onPitchPlayers(s, possSide)) {
				if (s.ball.kind === "held" && s.ball.by === a.id) continue;
				const off = offsetFromHeading(polarOf(a.pos).bearing, s.heading, s.dir);
				if (Math.abs(off) > s.rs.practicalHalfAngleDeg) continue;
				for (const d of onPitchPlayers(s, defSide)) {
					if (dist(d.pos, a.pos) <= MARK_FOUL_RANGE) {
						const p = contestFoulP(MARK_FOUL_RATE, d) * (1 - 0.6 * disc) * dt;
						if (this.rng.chance(Math.min(0.5, p))) {
							this.contestFoul(d, a, "holding");
							return;
						}
					}
				}
			}
		}
	}
}

export const runLoop = (state: MatchState, deps: LoopDeps, matchId: string): LoopResult => new MatchLoop(state, deps, matchId).run();

export const wardenReachDeg = (w: PlayerLive): number => (Math.atan(reachM(w.attrs) / Math.max(1.6, radiusOf(w.pos))) * 180) / Math.PI;
export const placeForRestart = placeAt;
