/**
 * The match loop.
 *
 * A fixed-timestep loop at SIM_HZ (constants.ts): every tick integrates the
 * Keep, every player and the ball over DT, then resolves whatever instant of
 * interest that tick reached (a ball arrival, the Keep releasing a scored
 * ball, the carrier's action ending, the possession clock, an exclusion
 * ending). Instants resolve on the first tick at or past them, never by
 * shortening a tick to land on them; the earlier variable-dt loop did, which
 * tied the physics step to event density and gave a paced consumer no tick
 * it could map wall time onto. Time is a conserved quantity: the last tick
 * of a Turn is clamped so the Turn ends at exactly its length (law 1.1),
 * and stoppage procedures spend elapsed time, never match time, at the same
 * DT. The generator yields each tick's length; `run` drains it headless at
 * full speed and `advanceTo` consumes whole ticks up to a supplied time. The
 * loop draws from one stream in a fixed per-tick order; tactics and
 * procedures draw on their own forks; telemetry observes after the draws.
 */

import { centerOf } from "../../attributes/centers";
import { z50 } from "../../attributes/scale";
import { offsetFromHeading, signedDelta, wrapDeg, hypot } from "../../geometry/angles";
import { ballSpeedForDistance } from "../../geometry/lead";
import { reboundVelocity } from "../../geometry/coping";
import type { Rng } from "../../rng/Rng";
import { labels } from "../../rng/labels";
import { ruleOccupancy, ruleShotValue } from "../../rules/rulings";
import { adjustBetweenTurns, reactInTurn, type TurnEvidence } from "../../tactics/adjust";
import { recoverTurnBreak, fatigueEffects } from "../../tactics/fatigue";
import { hottest, recordBeaten, recordConceded, recordOppPlay, recordOppShot, recordOppSpout, recordPossession, recordShotResult } from "../../tactics/intel";
import { nightFormOf } from "../../tactics/nightForm";
import { buildPlayCall } from "../../tactics/playbook";
import { SETTLE_RUN, chooseAttackPlay, chooseDefencePlay, type Situation } from "../../tactics/playSelect";
import type { SlotId } from "../../team/types";
import type { EventSink, RotationDirection, Side, TurnLine, TurnNumber } from "../events";
import { offsetBin, radiusBin } from "../events";
import type { MatchTelemetry } from "../telemetry";
import type { TurnScore } from "../types";
import { BALL_COR, KEEP_RADIUS_M, WINDOW_HEIGHT_M, WINDOW_SILL_M } from "../../geometry/constants";
import { blockReactionSec, laneReactionSec, passError, shotError } from "../physics/execution";
import { flatThrow, perturbLaunch, segmentFromVelocity, solveLaunch, solveWallAim, timeToHeight, type Vec3 } from "../physics/launch";
import { firstSurfaceHit, reflect } from "../physics/surfaces";
import { BALL_RADIUS, HAND_HEIGHT, canContactBall, constrainFlight, launchRebound, looseHands, sampleBall, sampleTrajectory, trajectorySegment, windowPoint } from "./ballMotion";
import { shotProbabilities, reachM } from "./actions/shot";
import { commitLeaps, passHands, shotHands, stepFlight, type FlightOutcome } from "./flight";
import {
	ADVANTAGE_SEC,
	BALL_GROUND_HZ,
	BALL_GATHER_SECONDS,
	CATCH_BOBBLE_GATHER,
	CATCH_BOBBLE_STRIP,
	CATCH_STRETCH_GATHER,
	BLOCK_OTHER_RANGE,
	CLUTCH_MARGIN,
	CLUTCH_SECONDS,
	CLUTCH_SWING,
	DRUM_REBOUND,
	DT,
	ENGAGED_RANGE,
	ENGAGED_REACT,
	GROUND_DECEL,
	GROUND_FOUL_P,
	MARK_FOUL_RANGE,
	MARK_FOUL_RATE,
	MAX_TICKS_PER_TURN,
	PASS_SPEED,
	PASS_VERGE_AIM,
	PASS_VERGE_BAND,
	LEAD_COMP,
	LEAD_COMP_SWING,
	REACT_BASE,
	REACT_BLOCK_OTHER,
	REACT_GAIN,
	RELEASE_STEAL_P,
	REORGANISE_LEAD_SEC,
	REORGANISE_POSSESSIONS,
	SPOUT_CONTEST_RANGE,
	SPOUT_DECEL,
	STEP_LENGTH,
	TRANSIT_SD,
	WARDEN_CONTACT_RANGE,
	WARDEN_CONTACT_RATE,
	WALL_AIM_HEIGHT,
	WALL_TANGENT,
	WARDEN_SET_RANGE,
} from "./constants";
import { contestFoulP, groundContest, stripHazard } from "./contest";
import { exclusionLength, recordFoul, removeFromPitch, rulingContext } from "./fouls";
import { markerOf, refreshMarks } from "./marks";
import { assignTargets, integrateMovement, placeAt, startGateTransition } from "./movement";
import { observePossessionEnd, observeTick, observeTurnEnd } from "./observe";
import { carrierPlay, type CarrierPlay } from "./play";
import { advanceProcedure, finishStillShot, freePass, nearestOf, reenter, spin, startInterval, stillShot, stillShooter } from "./restarts";
import { TURN_INTERVAL_SEC } from "./procedureConstants";
import { rosterTick, shootoutNominees } from "./roster";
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
	type BallState,
	type BallTrajectorySegment,
	type CatchRecord,
	type FlightResolution,
	type MatchState,
	type PlayerLive,
	type ShotAttempt,
	type SpoutBall,
	type TeamLive,
	type Vec2,
} from "./state";

export interface LoopDeps {
	onFrame?: (state: MatchState) => void;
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
	sink.elapsedSec = state.elapsedSec;
	sink.t = state.t;
	sink.turn = state.turn;
	sink.clock = state.clock;
	sink.heading = state.heading;
	sink.score = [state.score[0], state.score[1]];
};

const reactionSec = (p: PlayerLive): number => Math.max(0.15, REACT_BASE - REACT_GAIN * (p.attrs.decision / 100));

/** Mean possession length used to turn clock into possessions, s (a first-turn prior; the fold measures the truth). */
export const POSSESSION_SEC_PRIOR = 24;
/** A re-call sets the next accordion spot this far downstream, deg: the cone reaches the shelf about fifteen seconds later (9.2). */
export const RECALL_LEAD_DEG = 90;
/** A possession younger than this is never re-called: the first window is still the plan. */
export const RECALL_MIN_SEC = 3;

const situationFor = (state: MatchState, side: Side): Situation => {
	const w = wardenOf(state, side);
	const me = side === "home" ? state.score[0] : state.score[1];
	const them = side === "home" ? state.score[1] : state.score[0];
	const team = state.teams[side];
	const opp = state.teams[otherSide(side)];
	const left = secondsLeftMatch(state);
	// Each side gets about half the possessions left.
	const possessionsLeft = Math.max(1, Math.round(left / POSSESSION_SEC_PRIOR / 2));
	return {
		turn: state.turn,
		secondsLeftTurn: state.clock,
		secondsLeftMatch: left,
		margin: me - them,
		possessionsLeft,
		ownPlayers: team.onPitch.length,
		oppPlayers: opp.onPitch.length,
		ownInFoulTrouble: team.onPitch.filter((id) => player(state, id).foulsMajor >= 1).length,
		oppInFoulTrouble: opp.onPitch.filter((id) => player(state, id).foulsMajor >= 1).length,
		wardenOrbitLoadRevs: w?.orbitLoadRevs ?? 0,
		wardenFatigue: w?.fatigue ?? 0,
		sudden: state.sudden,
		windowsSeen: state.possession.windowsSeen,
		unansweredAgainst: team.unansweredAgainst,
		oppHot: hottest(team.intel, opp.onPitch).heat,
	};
};

/**
 * What the chase is for, and whose Spout it is.
 *
 * A ball on the floor is chased where it lies. An ejection still in the air is
 * chased where it will land, which is what `ballPos` already gives a flight, so
 * the two cases agree about where everyone is running. Anything else -- a pass, a
 * shot, a ball in the hands -- is nobody's chase.
 */
const chaseTarget = (s: MatchState): { pos: Vec2; fromSpout: Side | null } | null => {
	const b = s.ball;
	if (b.kind === "ground") return { pos: b.pos, fromSpout: b.fromSpout };
	if (b.kind === "flight" && b.resolution.kind === "loose" && b.resolution.spout) return { pos: b.to, fromSpout: b.resolution.spout.afterScoreBy };
	return null;
};

export class MatchLoop {
	private readonly state: MatchState;
	private readonly sink: EventSink;
	private readonly rng: Rng;
	private readonly tel: MatchTelemetry | undefined;
	private readonly matchId: string;
	private suddenScored = false;
	private readonly onFrame: ((state: MatchState) => void) | undefined;
	private readonly steps: Generator<number, LoopResult, void>;
	private pending: IteratorResult<number, LoopResult> | undefined;

	constructor(state: MatchState, deps: LoopDeps, matchId: string) {
		this.state = state;
		this.sink = deps.sink;
		this.rng = deps.rng;
		this.tel = deps.telemetry;
		this.matchId = matchId;
		this.onFrame = deps.onFrame;
		this.steps = this.runSteps();
	}

	run(): LoopResult {
		this.pending ??= this.steps.next();
		while (!this.pending.done) this.pending = this.steps.next();
		return this.pending.value;
	}

	/** Consume whole engine ticks only; caller pacing must never change physics dt. */
	advanceTo(timeSec: number): LoopResult | null {
		this.pending ??= this.steps.next();
		while (!this.pending.done && this.state.elapsedSec + this.pending.value <= timeSec + 1e-9) {
			this.pending = this.steps.next();
		}
		return this.pending.done ? this.pending.value : null;
	}

	private *runSteps(): Generator<number, LoopResult, void> {
		const s = this.state;
		const byTurn: TurnScore[] = [];
		for (let turn = 1; turn <= s.rs.turns; turn++) {
			if (turn > 1) yield* this.interval(turn);
			byTurn.push(yield* this.runTurn(turn as TurnNumber, s.rs.turnSeconds, turn === 2 ? -1 : 1, false));
		}
		let method: LoopResult["method"] = "regulation";
		if (s.score[0] === s.score[1]) {
			method = "suddenTurn";
			yield* this.interval(4);
			byTurn.push(yield* this.runTurn(4, s.rs.suddenTurnMaxSeconds, 1, true));
			if (s.score[0] === s.score[1]) {
				method = "shootout";
				byTurn.push(yield* this.shootout());
			}
		}
		const winner: Side = s.score[0] > s.score[1] ? "home" : "away";
		syncSink(s, this.sink);
		this.sink.emit({ kind: "matchEnd", winner, method });
		s.phase = "finished";
		if (this.tel) this.tel.stoppedSec = s.stoppedSec;
		this.onFrame?.(s);
		return { byTurn, winner, method, durationSec: s.t };
	}

	private *interval(nextTurn: number): Generator<number, void, void> {
		const s = this.state;
		const startedSec = s.elapsedSec;
		const checkProgress = (): void => {
			if (s.elapsedSec - startedSec <= 2 * TURN_INTERVAL_SEC) return;
			const actors = [...s.players.values()].filter(p => p.transition || p.target).map(p => ({ id: p.id, pos: p.pos, target: p.target, transition: p.transition }));
			throw new Error(`interval stalled in ${this.matchId} after Turn ${s.turn}: ${JSON.stringify({ actors, homeSub: s.teams.home.sub, awaySub: s.teams.away.sub, homeBand: s.teams.home.band, awayBand: s.teams.away.band })}`);
		};
		s.phase = "interval";
		s.keepStopped = true;
		for (const p of s.players.values()) if (p.onPitch) { p.target = null; p.mode = p.transition ? "gate" : "procedure"; }
		// A substitution is complete only after its replacement has actually entered.
		while (s.teams.home.sub || s.teams.away.sub || s.teams.home.band || s.teams.away.band || [...s.players.values()].some(p => p.transition)) {
			rosterTick(s, this.sink, this.rng, { onCrowding() {} }, false);
			yield DT;
			integrateMovement(s, DT, { runningClock: false });
			s.elapsedSec += DT;
			s.stoppedSec += DT;
			syncSink(s, this.sink);
			checkProgress();
			this.onFrame?.(s);
		}
		startInterval(s, nextTurn);
		s.stoppage!.startedSec = startedSec;
		this.onFrame?.(this.state);
		while (this.state.stoppage) {
			yield DT;
			advanceProcedure(this.state, this.sink, this.rng, DT);
			checkProgress();
			this.onFrame?.(this.state);
		}
	}

	private *runTurn(turn: TurnNumber, length: number, dir: 1 | -1, sudden: boolean): Generator<number, TurnScore, void> {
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
		for (const side of ["home", "away"] as const) {
			s.teams[side].turnPossessions = 0;
			s.teams[side].turnPossessionSec = 0;
		}
		// Benches change between Turns 1 and 2 only (1.3).
		s.teams.home.gateBearing = turn === 1 ? 0 : 180;
		s.teams.away.gateBearing = turn === 1 ? 180 : 0;
		for (const side of ["home", "away"] as const) {
			const team = s.teams[side];
			team.nextSubCheckT = s.t + 30;
			team.defenceCallIndex += 1;
			team.defenceCall = buildPlayCall(chooseDefencePlay(team.profile, situationFor(s, side), this.rng.fork(labels.defence(team.teamId, team.defenceCallIndex)), team.intel), team.profile, team.onPitch.length);
		}
		syncSink(s, this.sink);
		this.sink.emit({ kind: "turnStart", direction: dirName(dir), durationSec: length });
		spin(s, this.sink);
		this.assignChasers();
		this.onFrame?.(s);
		while (s.clock > 1e-9 && !(sudden && this.suddenScored)) {
			yield this.nextDt();
			this.tick();
			if (++s.ticksThisTurn > MAX_TICKS_PER_TURN) throw new Error(`livelock: Turn ${turn} exceeded ${MAX_TICKS_PER_TURN} ticks at t=${s.t.toFixed(2)} ball=${s.ball.kind}`);
		}
		s.clock = Math.max(0, s.clock);
		if (s.clock <= 1e-9) {
			const endT = s.turnStartT + length;
			s.elapsedSec += endT - s.t;
			s.t = endT;
			s.clock = 0;
		}
		this.endTurn(sudden);
		this.onFrame?.(s);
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
			// The five-minute interval (1.3): adaptive coaches fold the Turn's evidence into their plan and leave their notes.
			for (const side of ["home", "away"] as const) {
				const team = s.teams[side];
				if (!team.plan) continue;
				const opp = s.teams[otherSide(side)];
				const margin = side === "home" ? s.score[0] - s.score[1] : s.score[1] - s.score[0];
				const w = wardenOf(s, side);
				const markers = (t: typeof team): { id: string; slot: SlotId }[] =>
					(["S1", "S2", "P2"] as const).flatMap((slot) => {
						const id = t.slots[slot];
						return id && player(s, id).onPitch ? [{ id, slot }] : [];
					});
				const evidence: TurnEvidence = {
					wardenOrbitRevs: w?.orbitLoadRevs ?? 0,
					ownPossessionSec: team.turnPossessions > 0 ? team.turnPossessionSec / team.turnPossessions : 0,
					oppPossessionSec: opp.turnPossessions > 0 ? opp.turnPossessionSec / opp.turnPossessions : 0,
					ownDefenders: markers(team),
					oppDefenders: markers(opp),
				};
				const adj = adjustBetweenTurns(team.profile, team.plan, margin, team.intel, this.rng.fork(labels.adjust(team.teamId, s.turn)), s.rs.turns - s.turn, evidence);
				team.profile = adj.profile;
				team.plan = adj.plan;
				team.exploitSlot = adj.plan.game?.exploit?.slot ?? team.exploitSlot;
				if (adj.plan.game) team.planMarks = { ...adj.plan.game.marks };
				syncSink(s, this.sink);
				this.sink.emit({ kind: "plan", side, turn: s.turn, notes: [...adj.plan.notes] });
				team.plan.notes = [];
			}
		}
		// Excluded players do not serve through the interval; the clock is stopped (law 1.1 implies running time only).
		s.ball = { kind: "dead", reason: "apparatus" };
		s.stoppage = null;
		s.advantage = null;
	}

	private *shootout(): Generator<number, TurnScore, void> {
		const s = this.state;
		s.turn = 5;
		s.clock = 0;
		s.sudden = false;
		s.phase = "shootout";
		const rng = this.rng.fork(labels.shootout(this.matchId));
		const start: [number, number] = [s.score[0], s.score[1]];
		syncSink(s, this.sink);
		this.sink.emit({ kind: "turnStart", direction: "cw", durationSec: 0 });
		const order: Side[] = ["home", "away"];
		const shooters: Record<Side, PlayerLive[]> = { home: shootoutNominees(s, "home"), away: shootoutNominees(s, "away") };
		for (const side of order) {
			if (shooters[side].length === 0) throw new Error(`shootout has no eligible nominees for ${side}`);
			for (const nominee of shooters[side]) if (!nominee.onPitch) yield* this.enterShootoutNominee(nominee, shooters[side]);
		}
		let round = 0;
		for (;;) {
			for (const side of order) {
				const list = shooters[side];
				const shooter = list[round % list.length];
				if (!shooter) continue;
				stillShot(s, this.sink, rng, side, "shootout", shooter);
				this.onFrame?.(s);
				while (s.stoppage) {
					yield DT;
					advanceProcedure(s, this.sink, rng, DT);
					this.onFrame?.(s);
				}
				while (s.ball.kind === "flight") {
					yield DT;
					s.elapsedSec += DT;
					s.stoppedSec += DT;
					syncSink(s, this.sink);
					this.stepFlightAndRecord(s.elapsedSec - DT, s.elapsedSec, rng);
					this.onFrame?.(s);
				}
				syncSink(s, this.sink);
			}
			round += 1;
			const diff = s.score[0] - s.score[1];
			if (round >= 3 && diff !== 0) break;
			if (round > 10_000) throw new Error("shootout did not resolve after 10,000 sudden-death rounds");
		}
		s.ball = { kind: "dead", reason: "apparatus" };
		syncSink(s, this.sink);
		this.sink.emit({ kind: "turnEnd", lines: {} });
		return { turn: 5, direction: "cw", home: s.score[0] - start[0], away: s.score[1] - start[1], seconds: 0 };
	}

	private *enterShootoutNominee(nominee: PlayerLive, nominees: PlayerLive[]): Generator<number, void, void> {
		const s = this.state;
		const team = s.teams[nominee.side];
		const outgoing = onPitchPlayers(s, nominee.side).find(p => !p.isWarden && !nominees.includes(p));
		if (!outgoing || !outgoing.slot) throw new Error(`no substitution slot for shootout nominee ${nominee.id}`);
		const slot = outgoing.slot;
		for (const p of s.players.values()) if (p.onPitch) { p.mode = "procedure"; p.target = null; }
		team.sub = null;
		team.band = null;
		startGateTransition(s, outgoing, "leaving");
		const move = (): void => {
			integrateMovement(s, DT, { runningClock: false });
			s.elapsedSec += DT;
			s.stoppedSec += DT;
			syncSink(s, this.sink);
			this.onFrame?.(s);
		};
		while (outgoing.transition) { yield DT; move(); }
		outgoing.slot = null;
		if (!team.bench.includes(outgoing.id)) team.bench.push(outgoing.id);
		nominee.slot = slot;
		team.slots[slot] = nominee.id;
		startGateTransition(s, nominee, "entering");
		this.onFrame?.(s);
		while (nominee.transition) { yield DT; move(); }
		this.sink.emit({ kind: "sub", side: nominee.side, out: outgoing.id, in: nominee.id });
		team.subsMade += 1;
		team.lastEntryT[nominee.id] = s.t;
	}

	// --- the tick -------------------------------------------------------------

	/** The fixed step, shortened only by the running clock so a Turn ends on its length exactly. */
	private nextDt(): number {
		const s = this.state;
		if (s.stoppage?.stoppedClock) return DT;
		return Math.min(DT, s.clock);
	}

	private tick(): void {
		const s = this.state;
		const dt = this.nextDt();
		if (s.stoppage) {
			const stopped = s.stoppage.stoppedClock;
			advanceProcedure(s, this.sink, this.rng, dt);
			if (!stopped) observeTick(this.tel, s, dt);
			s.ticks += 1;
			this.onFrame?.(s);
			return;
		}
		// 1. Integrate.
		if (!s.keepStopped) s.heading = wrapDeg(s.heading + s.omega * dt);
		assignTargets(s);
		integrateMovement(s, dt);
		this.integrateCarrier(dt);
		this.integrateBall(dt);
		s.t += dt;
		s.elapsedSec += dt;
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
		if (s.stoppage) { observeTick(this.tel, s, dt); this.onFrame?.(s); return; }
		this.trackPhase();
		this.assignChasers();
		this.hazards(dt);
		rosterTick(s, this.sink, this.rng, { onCrowding: (side, offender) => this.crowdingFoul(offender, side) });
		// 3. Observe.
		observeTick(this.tel, s, dt);
		this.onFrame?.(s);
	}

	private resolveStillShotArrival(made: boolean, entryHeading: number, rng: Rng): void {
		finishStillShot(this.state, this.sink, rng, made, entryHeading);
		if (this.tel) { this.tel.stillShots.attempts += 1; if (made) this.tel.stillShots.made += 1; }
		if (made && this.state.sudden) this.suddenScored = true;
	}

	private integrateCarrier(dt: number): void {
		const s = this.state;
		if (s.ball.kind !== "held") return;
		const b = s.ball;
		const c = player(s, b.by);
		if (b.action?.kind === "carry") {
			const moved = hypot(c.vel.x * dt, c.vel.y * dt);
			b.steps = Math.min(s.rs.possessionSteps, b.steps + moved / STEP_LENGTH);
			const arrived = dist(c.pos, b.action.target) <= 0.35;
			if (arrived || b.steps >= s.rs.possessionSteps - 1e-6 || hypot(c.vel.x, c.vel.y) < 0.05) {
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
		const steps = Math.max(1, Math.ceil(dt * BALL_GROUND_HZ));
		for (let step = 0; step < steps; step++) {
			const speed = hypot(b.vel.x, b.vel.y);
			if (speed <= 1e-6) break;
			const h = Math.min(dt / steps, speed / Math.max(1e-9, b.decel));
			const ns = Math.max(0, speed - b.decel * h);
			const travel = (speed + ns) * h / 2;
			b.pos = { x: b.pos.x + b.vel.x / speed * travel, y: b.pos.y + b.vel.y / speed * travel };
			b.vel = { x: (b.vel.x / speed) * ns, y: (b.vel.y / speed) * ns };
			const r = radiusOf(b.pos);
			const radialVelocity = b.pos.x * b.vel.x + b.pos.y * b.vel.y;
			if (r >= s.rs.pitchRadiusM - BALL_RADIUS && radialVelocity > 0) {
				// Live rebound off the coping (3.7).
				const bearing = polarOf(b.pos).bearing;
				b.vel = reboundVelocity(b.vel, bearing);
				b.pos = vecOf({ r: s.rs.pitchRadiusM - BALL_RADIUS, bearing });
			} else if (r <= 0.8 + BALL_RADIUS && radialVelocity < 0) {
				// Dead rebound off the drum exterior (4.1).
				const bearing = polarOf(b.pos).bearing;
				const v = reboundVelocity(b.vel, wrapDeg(bearing + 180));
				b.vel = { x: v.x * DRUM_REBOUND, y: v.y * DRUM_REBOUND };
				b.pos = vecOf({ r: 0.8 + BALL_RADIUS, bearing });
			}
		}
		// A ball at rest inside the Collar is unreachable (6.1): the Keepwright rolls it clear after a beat.
		if (radiusOf(b.pos) < s.rs.collarRadiusM + 0.15 && hypot(b.vel.x, b.vel.y) < 0.3 && s.t - b.sinceT > 2) {
			const bearing = polarOf(b.pos).bearing;
			b.vel = vecOf({ r: 1.5, bearing });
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
			case "flight": {
				const base = b.timeBase === "elapsed" ? s.elapsedSec : s.t;
				this.stepFlightAndRecord(base - dt, base);
				return;
			}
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
		// The play the carrier is leaving, read before the hold is cleared: what the
		// presentation draws the next action starting from. Nothing here decides.
		let leaving: CarrierPlay | null = null;
		if (b.action?.kind === "hold" && s.t >= b.action.untilT - 1e-9) {
			leaving = carrierPlay(s, c);
			b.action = null;
			b.actionEndT = null;
		}
		if (b.action === null && s.t >= c.reactUntilT - 1e-9) {
			this.execute(c, decide(s, c, this.rng), leaving ?? carrierPlay(s, c));
			return;
		}
		// Strip pressure over the tick.
		if (heldSec > 0.15) {
			// A carrier still bobbling the ball is a presser's chance: the hazard is multiplied until the gather is done.
			const bobbling = b.gather?.catch?.grade === "bobble" && s.t < b.gather.startedT + b.gather.durationSec;
			const r = stripHazard(s, c, dt, this.rng, s.teams[otherSide(c.side)].defenceCall.foulDiscipline, bobbling ? CATCH_BOBBLE_STRIP : 1);
			if (r.kind === "strip") {
				this.sink.emit({ kind: "turnover", side: c.side, player: c.id, cause: "strip", by: r.defender.id });
				observePossessionEnd(this.tel, s, "turnover");
				this.takePossession(r.defender, "strip");
			} else if (r.kind === "foul") {
				this.contestFoul(r.defender, c, r.type);
			}
		}
	}

	private execute(c: PlayerLive, d: Decision, play: CarrierPlay): void {
		const s = this.state;
		if (s.ball.kind !== "held") return;
		const b = s.ball;
		const releasePlay = { set: play.set, shield: play.shield };
		switch (d.kind) {
			case "hold":
				b.action = { kind: "hold", untilT: d.untilT, sinceT: s.t };
				b.actionEndT = d.untilT;
				return;
			case "carry":
				b.action = { kind: "carry", target: d.target, stepsBudget: s.rs.possessionSteps - b.steps, startPos: { ...c.pos }, sinceT: s.t, fromSet: play.set };
				b.actionEndT = null;
				c.mode = "carry";
				c.target = d.target;
				return;
			case "releaseRecover":
				this.sink.emit({ kind: "release", side: c.side, player: c.id });
				if (this.tel) this.tel.releases += 1;
				s.ball = {
					kind: "flight", purpose: "recover", by: c.id, side: c.side,
					from: { ...c.pos }, to: { ...c.pos }, releaseT: s.t, arriveT: s.t + 0.85,
					intended: c.id, copingBearing: null, resolution: { kind: "recover", player: c.id }, releasePlay,
					trajectory: [trajectorySegment(c.pos, c.pos, s.t, s.t + 0.43, HAND_HEIGHT, BALL_RADIUS, s.rs.gravityMps2), trajectorySegment(c.pos, c.pos, s.t + 0.43, s.t + 0.85, BALL_RADIUS, 0.75, s.rs.gravityMps2)],
				};
				return;
			case "pass":
				this.releasePass(c, d.to, d.wall, releasePlay);
				return;
			case "shot":
				this.releaseShot(c, releasePlay);
				return;
		}
	}

	// --- passes ------------------------------------------------------------------

	/** Segments of a throw from `from` with velocity `v`: to the floor, or off the coping once and on. */
	private throwLegs(from: Vec2, height: number, v: Vec3, startT: number): { legs: BallTrajectorySegment[]; copingBearing: number | null } {
		const s = this.state;
		const legs: BallTrajectorySegment[] = [];
		let copingBearing: number | null = null;
		let at = from;
		let z = height;
		let vel = v;
		let t = startT;
		for (let leg = 0; leg < 2; leg++) {
			const toFloor = timeToHeight(z, vel.z, BALL_RADIUS, s.rs.gravityMps2) ?? 0.05;
			const seg = segmentFromVelocity(at, z, vel, t, t + Math.max(0.05, toFloor), s.rs.gravityMps2);
			const hit = firstSurfaceHit(seg, s.rs);
			if (!hit || hit.kind !== "coping" || hit.overCoping) {
				legs.push(seg);
				break;
			}
			legs.push(trajectorySegment(seg.from, hit.pos, seg.startT, hit.t, seg.startHeight, hit.height, seg.gravity));
			copingBearing = polarOf(hit.pos).bearing;
			const sample = sampleTrajectory([legs[legs.length - 1]!], hit.t);
			vel = reflect(sample.velocity, hit.normal, BALL_COR, WALL_TANGENT);
			at = hit.pos;
			z = hit.height;
			t = hit.t;
		}
		return { legs, copingBearing };
	}

	private releasePass(c: PlayerLive, to: PlayerLive, wall: { point: Vec2; bearing: number; legs: [number, number] } | null, releasePlay: { set: number; shield: number }): void {
		const s = this.state;
		if (wall) wall = { ...wall, point: vecOf({ r: s.rs.pitchRadiusM - BALL_RADIUS, bearing: wall.bearing }) };
		const legs = wall ? wall.legs : null;
		const flightGuess = legs ? legs[0] / PASS_SPEED + legs[1] / (PASS_SPEED * BALL_COR) : dist(c.pos, to.pos) / PASS_SPEED;
		let target = { x: to.pos.x + to.vel.x * flightGuess, y: to.pos.y + to.vel.y * flightGuess };
		const targetRadius = radiusOf(target);
		if (targetRadius > s.rs.pitchRadiusM - 0.6) target = vecOf({ r: s.rs.pitchRadiusM - 0.6, bearing: polarOf(target).bearing });
		const distanceM = legs ? legs[0] + legs[1] : dist(c.pos, target);
		s.teams[c.side].freePassPending = false;
		s.possession.passes += 1;
		// The release: aim at the receiver's hands (or at the coping for a wall pass), then execute with error.
		const err = passError(c.attrs, c.fatigue, distanceM, hypot(to.vel.x, to.vel.y), !!wall);
		const draw = { yaw: this.rng.gauss(0, err.yawSd), pitch: this.rng.gauss(0, err.pitchSd), speedFrac: this.rng.gauss(0, err.speedSdFrac) };
		const aim = wall ? wall.point : target;
		const wallAim = wall ? solveWallAim(c.pos, HAND_HEIGHT, wall.point, target, HAND_HEIGHT, PASS_SPEED, BALL_COR, WALL_TANGENT, s.rs.gravityMps2) : null;
		// A receiver against the Verge is passed to low: at hand height the yaw and pitch spread puts too many misses over the 0.9 m coping.
		const flatAim = !wall && radiusOf(target) > s.rs.pitchRadiusM - PASS_VERGE_BAND ? PASS_VERGE_AIM : HAND_HEIGHT;
		const aimHeight = wall ? (wallAim?.aimZ ?? WALL_AIM_HEIGHT) : flatAim;
		const ideal = solveLaunch(c.pos, HAND_HEIGHT, aim, aimHeight, PASS_SPEED, s.rs.gravityMps2) ?? flatThrow(c.pos, aim, PASS_SPEED);
		const v = perturbLaunch(ideal, draw);
		const thrown = this.throwLegs(c.pos, HAND_HEIGHT, v, s.t);
		const last = thrown.legs[thrown.legs.length - 1]!;
		s.ball = {
			kind: "flight",
			by: c.id,
			side: c.side,
			purpose: wall ? "wallPass" : "pass",
			from: { ...c.pos },
			to: { ...last.to },
			releaseT: s.t,
			arriveT: last.endT,
			trajectory: thrown.legs,
			intended: to.id,
			copingBearing: wall ? (thrown.copingBearing ?? wall.bearing) : null,
			hands: passHands(s, c, to, s.t, (d) => laneReactionSec(d.attrs)),
			resolution: { kind: "pass", receiver: to.id, distanceM },
			releasePlay,
		};
		constrainFlight(s);
		c.mode = "formation";
		c.target = null;
		if (this.tel) this.tel.passDistancesM.push(distanceM);
		if (this.tel && wall) this.tel.wallPassAttempts += 1;
	}

	// --- shots -------------------------------------------------------------------

	private releaseShot(c: PlayerLive, releasePlay: { set: number; shield: number }): void {
		const s = this.state;
		const cp = polarOf(c.pos);
		const offset = offsetFromHeading(cp.bearing, s.heading, s.dir);
		const w = wardenOf(s, otherSide(c.side));
		// Nearest other defender to the shot line within range of the shooter (for the price the telemetry records).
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
		const nightForm = nightFormOf(team.nightForm, c.id);
		const probs = shotProbabilities(
			c.attrs,
			c.fatigue,
			{
				distanceM: cp.r,
				offsetDeg: offset,
				warden: w ? { attrs: w.attrs, bearing: polarOf(w.pos).bearing, r: polarOf(w.pos).r, fatigue: w.fatigue, distM: dist(w.pos, c.pos), reacquiring: s.t < w.reacquireUntilT } : null,
				otherBlocker: other ? { attrs: other.attrs, perpM: other.perpM } : null,
				shooterBearing: cp.bearing,
				rotationDegPerSec: s.keepStopped ? 0 : s.rs.rotationDegPerSec,
			},
			s.rs,
			{ nightForm, clutchAdj: clutch },
		);
		const wardenOnAxis = !!w && Math.abs(signedDelta(polarOf(w.pos).bearing, s.heading)) <= 15 && probs.wardenInReach;
		if (w && wardenOnAxis) w.line.wardenOnAxisShotsFaced += 1;
		const assist = s.lastPasser && s.lastPasser.id !== c.id && s.t - s.lastPasser.t <= 2.5 ? s.lastPasser.id : null;
		const wall = s.lastPasser !== null && s.lastPasser.wall;
		// The release: aim through the Throat where the Window will be when the ball arrives (8.3), then execute with error.
		const speed = ballSpeedForDistance(cp.r);
		const flightSec = Math.max(0.15, (cp.r - KEEP_RADIUS_M) / speed);
		const compensation = LEAD_COMP + LEAD_COMP_SWING * z50(c.attrs.windowTiming, centerOf("windowTiming"));
		const aimHeading = s.keepStopped ? s.heading : s.heading + s.omega * flightSec * compensation;
		const aim = windowPoint(aimHeading, s.rs.throatDepthM / 2);
		const err = shotError(c.attrs, c.fatigue, cp.r, { nightForm, clutchAdj: clutch });
		const ideal = solveLaunch(c.pos, HAND_HEIGHT, aim, WINDOW_SILL_M + WINDOW_HEIGHT_M / 2, speed, s.rs.gravityMps2) ?? flatThrow(c.pos, aim, speed);
		const v = perturbLaunch(ideal, { yaw: this.rng.gauss(0, err.yawSd), pitch: this.rng.gauss(0, err.pitchSd), speedFrac: this.rng.gauss(0, err.speedSdFrac) });
		const toFloor = timeToHeight(HAND_HEIGHT, v.z, BALL_RADIUS, s.rs.gravityMps2) ?? 0.5;
		const seg = segmentFromVelocity(c.pos, HAND_HEIGHT, v, s.t, s.t + Math.max(0.05, toFloor), s.rs.gravityMps2);
		s.possession.shots += 1;
		if (this.tel) this.tel.shotDistancesM.push(cp.r);
		s.ball = {
			kind: "flight",
			by: c.id,
			side: c.side,
			purpose: "shot",
			from: { ...c.pos },
			to: { ...seg.to },
			releaseT: s.t,
			arriveT: seg.endT,
			trajectory: [seg],
			intended: null,
			releasePlay,
			copingBearing: null,
			hands: shotHands(
				s,
				c,
				s.t,
				(warden) => (dist(warden.pos, c.pos) <= WARDEN_SET_RANGE ? 0 : blockReactionSec(warden.attrs, c.attrs, s.t < warden.reacquireUntilT)),
				(d) => (dist(d.pos, c.pos) <= ENGAGED_RANGE ? ENGAGED_REACT : REACT_BLOCK_OTHER),
			),
			resolution: {
				kind: "shot",
				attempt: {
					shooter: c.id,
					side: c.side,
					releaseRadiusM: cp.r,
					offsetDeg: offset,
					value: cp.r > s.rs.cinderRadiusM ? s.rs.outsidePoints : s.rs.insidePoints,
					assist,
					wall,
				},
				blocker: null,
				deflected: false,
				tipped: false,
			},
		};
		constrainFlight(s);
		c.mode = "formation";
		c.target = null;
	}

	// --- the flight, tick by tick --------------------------------------------------

	/** Resolve the slice (t0, t1] of the flight in the air and record what it produced. */
	private stepFlightAndRecord(t0: number, t1: number, rng: Rng = this.rng): void {
		const s = this.state;
		if (s.ball.kind !== "flight") return;
		const f = s.ball;
		const ctx = { by: f.by, side: f.side, intended: f.intended, copingBearing: f.copingBearing, resolution: f.resolution };
		// Who leaves the floor for this ball, before anyone's hands are asked about it.
		// The decision is a half airtime early by construction, so it cannot be taken
		// on the frame the ball arrives, and it draws nothing.
		commitLeaps(s, t0);
		const step = stepFlight(s, rng, t0, t1);
		if (step.plugging) {
			// The arm was inside the Throat: Plugging, major, always; the shot is dead (5.4, B.7).
			this.majorFoul(player(s, step.plugging), player(s, ctx.by), "plugging", false);
			return;
		}
		if (step.outcome) this.onFlightOutcome(step.outcome, ctx, rng);
	}

	private emitPass(ctx: { by: string; side: Side; intended: string | null; copingBearing: number | null; resolution: FlightResolution }, complete: boolean, brokenBy?: string): void {
		const distanceM = ctx.resolution.kind === "pass" ? ctx.resolution.distanceM : 0;
		const broken = brokenBy ? { brokenBy } : {};
		if (ctx.copingBearing !== null) {
			this.sink.emit({ kind: "wallPass", side: ctx.side, from: ctx.by, to: ctx.intended ?? ctx.by, distanceM, complete, copingBearing: ctx.copingBearing, ...broken });
			if (this.tel && complete) this.tel.wallPassComplete += 1;
		} else this.sink.emit({ kind: "pass", side: ctx.side, from: ctx.by, to: ctx.intended ?? ctx.by, distanceM, complete, ...broken });
	}

	private attemptFields(attempt: ShotAttempt) {
		const s = this.state;
		return {
			side: attempt.side,
			player: attempt.shooter,
			value: attempt.value,
			radiusM: attempt.releaseRadiusM,
			radiusBin: radiusBin(attempt.releaseRadiusM),
			offsetDeg: attempt.offsetDeg,
			offsetBin: offsetBin(attempt.offsetDeg),
			inCone: Math.abs(attempt.offsetDeg) <= s.rs.practicalHalfAngleDeg,
			kicked: false,
			...(attempt.assist ? { assist: attempt.assist } : {}),
			...(attempt.wall ? { wall: true as const } : {}),
		};
	}

	private onFlightOutcome(o: NonNullable<FlightOutcome>, ctx: { by: string; side: Side; intended: string | null; copingBearing: number | null; resolution: FlightResolution }, rng: Rng): void {
		const s = this.state;
		switch (o.kind) {
			case "stillShot":
				this.resolveStillShotArrival(o.made, o.entryHeading, rng);
				return;
			case "score": {
				const res = s.ball.kind === "flight" ? s.ball.resolution : ctx.resolution;
				const attempt = res.kind === "shot" ? res.attempt : res.kind === "loose" && res.shot ? res.shot.attempt : null;
				if (!attempt) return;
				const shooter = player(s, attempt.shooter);
				const oppTeam = s.teams[otherSide(shooter.side)];
				if (oppTeam.intel) recordOppShot(oppTeam.intel, attempt.offsetDeg, attempt.releaseRadiusM, shooter.id);
				const ruling = ruleShotValue(rulingContext(s), {
					releaseRadiusM: attempt.releaseRadiusM,
					kicked: false,
					defenderPropelled: o.deflected,
					defenderTipped: o.tipped,
					stillShot: false,
				});
				this.addScore(shooter.side, ruling.points);
				this.sink.emit({
					kind: "score",
					...this.attemptFields(attempt),
					points: ruling.points,
					headingAtEntry: o.entryHeading,
					deflected: ruling.deflected,
					...(ruling.tipped ? { tipped: true as const } : {}),
				});
				s.teams[shooter.side].pointsThisPossession += ruling.points;
				const team = s.teams[shooter.side];
				if (team.intel) recordShotResult(team.intel, shooter.id, true);
				if (oppTeam.intel) recordShotResult(oppTeam.intel, shooter.id, true);
				this.noteBeaten(shooter);
				observePossessionEnd(this.tel, s, "score");
				s.advantage = null;
				this.closePossession();
				const transit = Math.max(1.2, Math.min(1.8, rng.gauss(s.rs.transitSeconds, TRANSIT_SD)));
				s.ball = { kind: "transit", enteredT: s.t, exitT: s.t + transit, entryHeading: o.entryHeading, scoredBy: shooter.side };
				if (s.sudden) this.suddenScored = true;
				return;
			}
			case "shot": {
				const res = ctx.resolution;
				const attempt = res.kind === "shot" ? res.attempt : res.kind === "loose" && res.shot ? res.shot.attempt : null;
				if (!attempt) return;
				const shooter = player(s, attempt.shooter);
				const oppTeam = s.teams[otherSide(shooter.side)];
				if (oppTeam.intel) recordOppShot(oppTeam.intel, attempt.offsetDeg, attempt.releaseRadiusM, shooter.id);
				this.sink.emit({ kind: "shot", ...this.attemptFields(attempt), outcome: o.outcome, ...(o.blocker ? { blocker: o.blocker } : {}) });
				const team = s.teams[shooter.side];
				if (team.intel) recordShotResult(team.intel, shooter.id, false);
				if (oppTeam.intel) recordShotResult(oppTeam.intel, shooter.id, false);
				if (o.blocker && o.outcome === "blocked_warden") {
					const w = player(s, o.blocker);
					if (Math.abs(signedDelta(polarOf(w.pos).bearing, s.heading)) <= 15) w.line.wardenOnAxisBlocks += 1;
				}
				if (o.overCoping) this.overCoping(o.blocker ? player(s, o.blocker) : shooter);
				return;
			}
			case "caught": {
				const r = player(s, o.by);
				const rp = polarOf(r.pos);
				const graded = { ...(o.catch.grade === "bobble" ? { grade: "bobble" as const } : {}), ...(o.catch.hands === 1 ? { hands: 1 as const } : {}) };
				if (o.loose) {
					// A ball nobody threw to him, taken out of the air: the ground pickup's
					// bookkeeping, a beat sooner. A blocked or missed shot that was waiting on
					// the rebound's fate has it now.
					if (o.loose.shot) {
						const attempt = o.loose.shot.attempt;
						const shooter = player(s, attempt.shooter);
						const oppTeam = s.teams[otherSide(shooter.side)];
						if (oppTeam.intel) recordOppShot(oppTeam.intel, attempt.offsetDeg, attempt.releaseRadiusM, shooter.id);
						this.sink.emit({ kind: "shot", ...this.attemptFields(attempt), outcome: o.loose.shot.outcome, ...(o.loose.shot.blocker ? { blocker: o.loose.shot.blocker } : {}) });
						const team = s.teams[shooter.side];
						if (team.intel) recordShotResult(team.intel, shooter.id, false);
						if (oppTeam.intel) recordShotResult(oppTeam.intel, shooter.id, false);
					}
					// A ball still owed to the Spout, taken out of the air: it is a collection,
					// not a loose ball, and it is settled exactly as one off the floor would be.
					if (o.loose.spout) {
						const contested = onPitchPlayers(s, otherSide(r.side)).some((op) => dist(op.pos, r.pos) <= SPOUT_CONTEST_RANGE);
						this.collectSpout(r, o.loose.spout, r.pos, contested);
						this.takePossession(r, "ground", o.catch);
						return;
					}
					this.sink.emit({ kind: "catch", side: r.side, player: r.id, radiusM: rp.r, bearing: rp.bearing, loose: true, air: true, ...graded });
					if (this.tel) this.tel.looseBalls += 1;
					if (o.loose.origin === "drop" && ctx.by !== "" && ctx.side !== r.side) {
						const loser = player(s, ctx.by);
						this.sink.emit({ kind: "turnover", side: loser.side, player: loser.id, cause: "intercept", by: r.id });
						observePossessionEnd(this.tel, s, "turnover");
					}
					this.takePossession(r, "ground", o.catch);
					return;
				}
				this.emitPass(ctx, true);
				this.sink.emit({ kind: "catch", side: r.side, player: r.id, radiusM: rp.r, bearing: rp.bearing, ...graded });
				if (Math.abs(offsetFromHeading(rp.bearing, s.heading, s.dir)) <= s.rs.practicalHalfAngleDeg) this.noteBeaten(r);
				s.lastPasser = { id: ctx.by, t: s.t, wall: ctx.copingBearing !== null };
				this.hold(r, o.catch);
				this.occupancyOnPlay(r, false);
				return;
			}
			case "intercepted": {
				const d = player(s, o.by);
				this.emitPass(ctx, false);
				this.sink.emit({ kind: "turnover", side: ctx.side, player: ctx.by, cause: "intercept", by: d.id });
				observePossessionEnd(this.tel, s, "turnover");
				this.takePossession(d, "intercept");
				return;
			}
			case "fumbled":
				this.emitPass(ctx, false);
				this.sink.emit({ kind: "drop", side: ctx.side, player: o.by });
				return;
			case "knocked":
				this.emitPass(ctx, false, o.by);
				return;
			case "passEnded":
				this.emitPass(ctx, false);
				if (o.overCoping) this.overCoping(player(s, ctx.by));
				return;
			case "looseEnded":
				if (o.overCoping) this.overCoping(player(s, ctx.by));
				return;
			case "recoverEnded": {
				if (s.ball.kind !== "flight" || ctx.resolution.kind !== "recover") return;
				const contact = sampleBall(s);
				const owner = player(s, ctx.resolution.player);
				const contestants = onPitchPlayers(s, otherSide(owner.side)).filter((p) => canContactBall(p, contact.pos!, contact.height));
				const thief = contestants[0];
				if (thief && rng.chance(RELEASE_STEAL_P)) {
					this.sink.emit({ kind: "turnover", side: owner.side, player: owner.id, cause: "strip", by: thief.id });
					this.takePossession(thief, "strip");
				} else if (canContactBall(owner, contact.pos!, contact.height)) {
					this.sink.emit({ kind: "recover", side: owner.side, player: owner.id });
					this.hold(owner);
					const held = s.ball as BallState;
					if (held.kind === "held") held.releaseUsed = true;
				} else launchRebound(s, contact.pos!, contact.height, contact.velocity, "loose", owner.id, owner.side);
				return;
			}
		}
	}

	// --- ground balls and the Spout ----------------------------------------------

	/**
	 * The ball leaving the Spout.
	 *
	 * TDD 4.1 ejects it "along the Spout axis at ~1.5 m/s as a roll" -- ground level,
	 * a readable exit line, and a ground ball from the instant it clears the lip.
	 * That is what a zero elevation does here, unchanged and byte for byte. A league
	 * that angles the lip instead gets a real launch: the same exit speed split into
	 * a horizontal and a vertical component, arced under the league's own gravity,
	 * and live in the air the whole way -- gettable off a leap, off the bounce, or on
	 * the roll it settles into. The Spout travels with it either way (`SpoutBall`),
	 * so the collection is the same sporting event whichever state the ball is in.
	 */
	private spoutExit(): void {
		const s = this.state;
		if (s.ball.kind !== "transit") return;
		const scoredBy = s.ball.scoredBy;
		const exitHeading = wrapDeg(s.heading + 180);
		const dirv = vecOf({ r: 1, bearing: exitHeading });
		const lip = vecOf({ r: 0.85, bearing: exitHeading });
		const elevation = s.rs.spoutElevationDeg;
		if (elevation <= 0) {
			s.ball = {
				kind: "ground",
				pos: lip,
				vel: { x: dirv.x * s.rs.spoutSpeedMps, y: dirv.y * s.rs.spoutSpeedMps },
				lastTouch: "",
				lastTouchSide: scoredBy,
				sinceT: s.t,
				fromSpout: scoredBy,
				decel: SPOUT_DECEL,
				origin: "spout",
			};
			return;
		}
		const rad = elevation * Math.PI / 180;
		const flat = s.rs.spoutSpeedMps * Math.cos(rad);
		const v = { x: dirv.x * flat, y: dirv.y * flat, z: s.rs.spoutSpeedMps * Math.sin(rad) };
		const fromZ = BALL_RADIUS;
		const toFloor = timeToHeight(fromZ, v.z, BALL_RADIUS, s.rs.gravityMps2) ?? 0.05;
		const seg = segmentFromVelocity(lip, fromZ, v, s.t, s.t + Math.max(0.05, toFloor), s.rs.gravityMps2);
		s.ball = {
			kind: "flight",
			purpose: "rebound",
			by: "",
			side: scoredBy,
			from: { ...lip },
			to: { ...seg.to },
			releaseT: s.t,
			arriveT: seg.endT,
			intended: null,
			copingBearing: null,
			trajectory: [seg],
			hands: looseHands(s, s.t, null),
			resolution: { kind: "loose", origin: "spout", spout: { afterScoreBy: scoredBy, lipT: s.t } },
		};
		constrainFlight(s);
	}

	/** Nearest one (or two under a Spout press) per side chase a ground ball -- and,
	 * once the Spout may be angled, an ejection still in the air, chased to where it
	 * will land. Without this an angled ejection would fly out with nobody moving to
	 * it: `assignChasers` only ever knew about balls on the floor, and the Spout press
	 * would have gone quiet for exactly the seconds it is supposed to be loudest. */
	private assignChasers(): void {
		const s = this.state;
		const chase = chaseTarget(s);
		if (!chase) {
			for (const p of s.players.values()) if (p.mode === "ball") p.mode = "formation";
			return;
		}
		const pos = chase.pos;
		for (const side of ["home", "away"] as const) {
			const team = s.teams[side];
			const press = chase.fromSpout !== null && chase.fromSpout !== side && team.defenceCall.spoutPress;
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

	/**
	 * Settling an ejection: the Spout's own bookkeeping, wherever the ball was taken.
	 *
	 * This used to live inside `resolveGround`, because a ground-level ejection could
	 * only ever be collected off the floor. An angled Spout can be claimed out of the
	 * air instead, and that is the same sporting event -- the same `spout` event, the
	 * same arrival gap, the same `spout_lost` turnover when the scoring side loses its
	 * own ball, the same intel the opponent's press reads next time. One place, so the
	 * two routes to it cannot drift apart.
	 */
	private collectSpout(picker: PlayerLive, spout: SpoutBall, at: Vec2, contested: boolean): void {
		const s = this.state;
		const gap = s.t - spout.lipT;
		this.sink.emit({ kind: "spout", side: picker.side, player: picker.id, contested, secondsLipToFirstTouch: gap, afterScoreBy: spout.afterScoreBy });
		const oppTeam = s.teams[otherSide(spout.afterScoreBy)];
		if (oppTeam.intel) recordOppSpout(oppTeam.intel, contested);
		if (this.tel) this.tel[spout.afterScoreBy].spoutArrivalGapSec.push(gap);
		if (picker.side !== spout.afterScoreBy) {
			const loser = nearestOf(s, spout.afterScoreBy, at);
			if (loser) this.sink.emit({ kind: "turnover", side: spout.afterScoreBy, player: loser.id, cause: "spout_lost", by: picker.id });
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
			this.collectSpout(picker, { afterScoreBy: b.fromSpout, lipT: b.lipT ?? b.sinceT }, b.pos, contested);
		} else {
			const pp = polarOf(picker.pos);
			this.sink.emit({ kind: "catch", side: picker.side, player: picker.id, radiusM: pp.r, bearing: pp.bearing, loose: true });
			if (this.tel) this.tel.looseBalls += 1;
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

	/** Take the ball into the hands. `caught` is the catch that brought it there, when there was one:
	 * a bobble gathers longer, a one-handed ball has further to come in, and the beat before the next
	 * decision is the gather's. */
	private hold(p: PlayerLive, caught?: CatchRecord): void {
		const s = this.state;
		const contact = sampleBall(s);
		const durationSec = (caught?.grade === "bobble" ? CATCH_BOBBLE_GATHER : BALL_GATHER_SECONDS) + (caught ? CATCH_STRETCH_GATHER * caught.extension : 0);
		s.ball = { kind: "held", by: p.id, heldSinceT: s.t, steps: 0, releaseUsed: false, actionEndT: null, action: null,
			...(contact.pos ? { gather: { from: contact.pos, height: contact.height, startedT: s.t, durationSec, ...(caught ? { catch: caught } : {}) } } : {}) };
		p.reactUntilT = s.t + Math.max(durationSec, reactionSec(p));
		p.mode = "formation";
		p.target = null;
		if (s.possession.side !== p.side) this.startPossession(p.side);
	}

	private takePossession(p: PlayerLive, how: "strip" | "intercept" | "ground", caught?: CatchRecord): void {
		const s = this.state;
		if (s.possession.side !== null && s.possession.side !== p.side && how !== "ground") observePossessionEnd(this.tel, s, "turnover");
		this.hold(p, caught);
		if (how === "strip") p.stripT = s.t;
		if (how === "ground") this.occupancyOnPlay(p, true);
	}

	private startPossession(side: Side): void {
		const s = this.state;
		const prev = s.possession.side;
		if (prev !== null) {
			const prevTeam = s.teams[prev];
			prevTeam.turnPossessions += 1;
			prevTeam.turnPossessionSec += Math.max(0, s.t - s.possession.startT);
			if (prevTeam.intel) recordPossession(prevTeam.intel, prevTeam.currentPlay, prevTeam.pointsThisPossession);
			const oppTeam = s.teams[otherSide(prev)];
			if (oppTeam.intel) recordConceded(oppTeam.intel, oppTeam.currentPlay, prevTeam.pointsThisPossession);
			prevTeam.pointsThisPossession = 0;
		}
		s.possession = { side, startT: s.t, startHeading: s.heading, index: s.possession.index + 1, shots: 0, passes: 0, openSec: 0, windowsSeen: 0 };
		const team = s.teams[side];
		const opp = s.teams[otherSide(side)];
		team.possessionIndex += 1;
		team.rushing = false;
		team.phase = "setup";
		team.holdHeading = s.heading;
		team.freePassPending = false;
		const atk = chooseAttackPlay(team.profile, situationFor(s, side), this.rng.fork(labels.play(team.teamId, team.possessionIndex)), team.intel);
		team.currentPlay = atk;
		team.attackCall = buildPlayCall(atk, team.profile, team.onPitch.length);
		this.imposeCost(team);
		opp.defenceCallIndex += 1;
		const def = chooseDefencePlay(opp.profile, situationFor(s, otherSide(side)), this.rng.fork(labels.defence(opp.teamId, opp.defenceCallIndex)), opp.intel);
		opp.currentPlay = def;
		opp.defenceCall = buildPlayCall(def, opp.profile, opp.onPitch.length);
		// The defence reads the attack's opening shape once the formation moves: a read of resolved state.
		if (opp.intel) recordOppPlay(opp.intel, atk);
		this.sink.emit({ kind: "play", side, attack: atk, defence: def });
		s.lastPasser = null;
		// Marks follow the possession: the hot hand and the lineups may have changed since the last one.
		refreshMarks(s, side);
		refreshMarks(s, otherSide(side));
		team.helpSinceT = -1;
		opp.helpSinceT = -1;
	}

	/**
	 * The possession against the accordion spot (10.2): the shelf the formation
	 * set up on opens, then closes. A possession still alive when its window has
	 * passed re-calls its play for the next one, and the defence re-reads.
	 */
	private trackPhase(): void {
		const s = this.state;
		const side = s.possession.side;
		if (side === null || s.stoppage || s.phase !== "play") return;
		if (s.ball.kind !== "held" && !(s.ball.kind === "flight" && (s.ball.purpose === "pass" || s.ball.purpose === "wallPass"))) return;
		const team = s.teams[side];
		const shelf = team.attackCall.targets.S1;
		const bearing = wrapDeg(team.holdHeading + s.dir * shelf.offsetDeg);
		const offset = offsetFromHeading(bearing, s.heading, s.dir);
		if (team.phase === "setup") {
			if (Math.abs(offset) <= s.rs.practicalHalfAngleDeg) team.phase = "window";
			return;
		}
		if (offset < -s.rs.practicalHalfAngleDeg && s.t - s.possession.startT > RECALL_MIN_SEC) this.recallPlay(side);
	}

	private recallPlay(side: Side): void {
		const s = this.state;
		const team = s.teams[side];
		const opp = s.teams[otherSide(side)];
		s.possession.windowsSeen += 1;
		team.phase = "setup";
		team.rushing = false;
		// Move against the rotation to meet the cone at the shelf about fifteen seconds later (9.2).
		team.holdHeading = wrapDeg(s.heading + s.dir * RECALL_LEAD_DEG);
		const atk = chooseAttackPlay(team.profile, situationFor(s, side), this.rng.fork(labels.playRecall(team.teamId, team.possessionIndex, s.possession.windowsSeen)), team.intel);
		team.currentPlay = atk;
		team.attackCall = buildPlayCall(atk, team.profile, team.onPitch.length);
		this.imposeCost(team);
		opp.defenceCallIndex += 1;
		const def = chooseDefencePlay(opp.profile, situationFor(s, otherSide(side)), this.rng.fork(labels.defence(opp.teamId, opp.defenceCallIndex)), opp.intel);
		opp.currentPlay = def;
		opp.defenceCall = buildPlayCall(def, opp.profile, opp.onPitch.length);
		if (opp.intel) recordOppPlay(opp.intel, atk);
		this.sink.emit({ kind: "play", side, attack: atk, defence: def, phase: "reset" });
		refreshMarks(s, side);
		refreshMarks(s, otherSide(side));
	}

	/** A side that changed shape mid-Turn needs longer to set: the rush starts earlier for a couple of possessions. */
	private imposeCost(team: TeamLive): void {
		if (team.possessionIndex < team.reorganisingUntilPossession) {
			team.attackCall = { ...team.attackCall, rushLeadSec: team.attackCall.rushLeadSec + REORGANISE_LEAD_SEC };
		}
	}

	/** The bench reacts at a dead ball or after a run: no timeouts, but a shout carries (adaptive layer only). */
	private react(side: Side): void {
		const s = this.state;
		const team = s.teams[side];
		if (!team.plan || s.phase !== "play") return;
		const opp = s.teams[otherSide(side)];
		const oppSlotOf = (id: string): SlotId | null => {
			const p = s.players.get(id);
			return p && p.side === opp.side ? p.slot : null;
		};
		const r = reactInTurn(team.profile, team.plan, team.intel, situationFor(s, side), this.rng.fork(labels.react(team.teamId, s.turn, team.plan.reactions + 1)), oppSlotOf);
		team.profile = r.profile;
		team.plan = r.plan;
		team.exploitSlot = r.plan.game?.exploit?.slot ?? team.exploitSlot;
		if (r.reorganise) team.reorganisingUntilPossession = team.possessionIndex + 1 + REORGANISE_POSSESSIONS;
	}

	/** A defender whose man just received in the cone, or just scored, has been beaten: both coaches note it. */
	private noteBeaten(attacker: PlayerLive): void {
		const s = this.state;
		const marker = markerOf(s, otherSide(attacker.side), attacker.id);
		if (!marker) return;
		const own = s.teams[attacker.side];
		const theirs = s.teams[otherSide(attacker.side)];
		if (own.intel) recordBeaten(own.intel, marker.id);
		if (theirs.intel) recordBeaten(theirs.intel, marker.id);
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
		s.teams[side].unansweredAgainst = 0;
		const conceding = s.teams[otherSide(side)];
		const before = conceding.unansweredAgainst;
		conceding.unansweredAgainst += points;
		syncSink(s, this.sink);
		// A run against is the moment the bench shouts (once per run).
		if (before < SETTLE_RUN && conceding.unansweredAgainst >= SETTLE_RUN) this.react(otherSide(side));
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
		if (s.ball.kind === "transit" || s.ball.kind === "dead" || chaseTarget(s)?.fromSpout != null) return;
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
		this.react("home");
		this.react("away");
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
		stillShot(s, this.sink, this.rng, fouledSide, "major");
		syncSink(s, this.sink);
		this.assignChasers();
	}

	private overCoping(lastTouch: PlayerLive): void {
		const s = this.state;
		this.sink.emit({ kind: "turnover", side: lastTouch.side, player: lastTouch.id, cause: "coping_out" });
		observePossessionEnd(this.tel, s, "turnover");
		if (this.tel) this.tel.ballOverCoping += 1;
		this.sink.emit({ kind: "clockStop", reason: "copingOut" });
		this.react("home");
		this.react("away");
		const bearing = polarOf(sampleBall(s).pos ?? lastTouch.pos).bearing;
		this.giveFreePass(otherSide(lastTouch.side), vecOf({ r: s.rs.vergeRadiusM, bearing }), null);
		if (s.stoppage) {
			s.stoppage.stoppedClock = true;
			s.stoppage.minSeconds = Math.max(8, s.stoppage.minSeconds);
			s.keepStopped = true;
			s.omega = 0;
		}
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
