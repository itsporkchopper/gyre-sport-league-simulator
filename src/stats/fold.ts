/**
 * Fold the event stream into stat lines.
 *
 * This is the ONLY producer of `MatchStats`. The engine folds its own stream,
 * so a re-fold of `result.events` deep-equals `result.home/away/players` by
 * construction rather than by parallel bookkeeping. Possessions and Window
 * revolutions are derived here from the header fields: heading is linear in
 * running-clock time (TDD 4.1), so swept degrees follow from `t` and the
 * Turn's direction.
 */

import type { MatchEvent, Side, TurnLine } from "../engine/events";
import { FOUL_TYPES, SHOT_OUTCOMES, TURNOVER_CAUSES } from "../engine/events";
import type { ResolvedRuleset } from "../engine/ruleset";
import type { MatchRequest } from "../engine/types";
import { emptyZoneSeconds } from "../geometry/zones";
import { resolveRuleset } from "../engine/ruleset";
import { ATTACK_PLAYS, DEFENCE_PLAYS } from "../tactics/playbook";
import type { MatchStats, PlayerStatLine, TeamStatLine } from "./types";

export interface FoldSide {
	teamId: string;
	roster: string[];
	starters: string[];
}

export interface FoldContext {
	home: FoldSide;
	away: FoldSide;
	ruleset: ResolvedRuleset;
}

export const foldContextOf = (request: MatchRequest): FoldContext => ({
	home: {
		teamId: request.home.teamId,
		roster: request.home.roster.map((p) => p.playerId),
		starters: Object.values(request.home.lineup.slots),
	},
	away: {
		teamId: request.away.teamId,
		roster: request.away.roster.map((p) => p.playerId),
		starters: Object.values(request.away.lineup.slots),
	},
	ruleset: resolveRuleset(request.ruleset),
});

const zeroRecord = <K extends string>(keys: readonly K[]): Record<K, number> => {
	const out = {} as Record<K, number>;
	for (const k of keys) out[k] = 0;
	return out;
};

export const emptyPlayerLine = (playerId: string, side: Side, started: boolean): PlayerStatLine => ({
	playerId,
	side,
	started,
	secondsPlayed: 0,
	minutes: 0,
	secondsAsWarden: 0,
	distanceM: 0,
	points: 0,
	scores: 0,
	scores1: 0,
	scores2: 0,
	shots: 0,
	shots1: 0,
	shots2: 0,
	shotsInCone: 0,
	scoresInCone: 0,
	shotsLeading: 0,
	shotsTrailing: 0,
	missesBy: zeroRecord(SHOT_OUTCOMES),
	kickedScores: 0,
	deflectedScores: 0,
	stillShotAttempts: 0,
	stillShotMade: 0,
	assists: 0,
	passes: 0,
	passesComplete: 0,
	wallPasses: 0,
	wallPassesComplete: 0,
	drops: 0,
	bobbles: 0,
	breakups: 0,
	turnovers: 0,
	turnoversBy: zeroRecord(TURNOVER_CAUSES),
	fouls: 0,
	foulsMinor: 0,
	foulsMajor: 0,
	foulsInCone: 0,
	foulsBy: zeroRecord(FOUL_TYPES),
	blocks: 0,
	blocksAsWarden: 0,
	intercepts: 0,
	strips: 0,
	spoutsCollected: 0,
	spoutsCollectedOwn: 0,
	spoutsCollectedOpp: 0,
	bandsIn: 0,
	bandsOut: 0,
	wardenOrbitDeg: 0,
	wardenOnAxisShotsFaced: 0,
	wardenOnAxisBlocks: 0,
	exclusions: 0,
	dismissed: false,
	zoneSec: emptyZoneSeconds(),
	plusMinus: 0,
});

export const emptyTeamLine = (side: Side, teamId: string): TeamStatLine => ({
	side,
	teamId,
	points: 0,
	pointsByTurn: [],
	scores: 0,
	scores1: 0,
	scores2: 0,
	shots: 0,
	shots1: 0,
	shots2: 0,
	shotsInCone: 0,
	scoresInCone: 0,
	shotsLeading: 0,
	shotsTrailing: 0,
	missesBy: zeroRecord(SHOT_OUTCOMES),
	kickedScores: 0,
	deflectedScores: 0,
	stillShotAttempts: 0,
	stillShotMade: 0,
	assists: 0,
	passes: 0,
	passesComplete: 0,
	wallPasses: 0,
	wallPassesComplete: 0,
	drops: 0,
	bobbles: 0,
	breakups: 0,
	turnovers: 0,
	turnoversBy: zeroRecord(TURNOVER_CAUSES),
	fouls: 0,
	foulsMinor: 0,
	foulsMajor: 0,
	foulsInCone: 0,
	foulsBy: zeroRecord(FOUL_TYPES),
	blocks: 0,
	blocksAsWarden: 0,
	intercepts: 0,
	strips: 0,
	ownScores: 0,
	ownSpoutsCollected: 0,
	oppScores: 0,
	oppSpoutsCollected: 0,
	spoutsCollected: 0,
	spoutsContested: 0,
	spoutLipToTouchSec: 0,
	possessions: 0,
	possessionSec: 0,
	possessionRevolutions: 0,
	wardenOrbitDegByTurn: [],
	wardenOnAxisShotsFaced: 0,
	wardenOnAxisBlocks: 0,
	bandSwitches: 0,
	subs: 0,
	playsCalled: zeroRecord(ATTACK_PLAYS),
	recalls: 0,
	pointsByPlay: zeroRecord(ATTACK_PLAYS),
	setsCalled: zeroRecord(DEFENCE_PLAYS),
	pointsConcededBySet: zeroRecord(DEFENCE_PLAYS),
	exclusions: 0,
	dismissals: 0,
	ballsOverCoping: 0,
	biggestLead: 0,
	leadChanges: 0,
});

const other = (s: Side): Side => (s === "home" ? "away" : "home");

interface OpenPossession {
	side: Side;
	startT: number;
	turn: number;
}

export const foldEvents = (events: readonly MatchEvent[], ctx: FoldContext): MatchStats => {
	const team: Record<Side, TeamStatLine> = {
		home: emptyTeamLine("home", ctx.home.teamId),
		away: emptyTeamLine("away", ctx.away.teamId),
	};
	const players = new Map<string, PlayerStatLine>();
	const sideOf = new Map<string, Side>();
	for (const side of ["home", "away"] as const) {
		const s = ctx[side];
		const starters = new Set(s.starters);
		for (const pid of s.roster) {
			players.set(pid, emptyPlayerLine(pid, side, starters.has(pid)));
			sideOf.set(pid, side);
		}
	}
	const P = (pid: string): PlayerStatLine => {
		const line = players.get(pid);
		if (!line) throw new Error(`foldEvents: unknown player ${pid}`);
		return line;
	};
	const T = (side: Side): TeamStatLine => team[side];

	// On-pitch tracking for plus/minus.
	const onPitch: Record<Side, Set<string>> = { home: new Set(ctx.home.starters), away: new Set(ctx.away.starters) };
	const rateDegPerSec = ctx.ruleset.rotationDegPerSec;
	const poss: { open: OpenPossession | null } = { open: null };
	let lastScore: [number, number] = [0, 0];
	let leader: Side | null = null;
	let turnStartScore: [number, number] = [0, 0];
	const currentPlay: Record<Side, { attack: MatchEvent & { kind: "play" } } | null> = { home: null, away: null };

	const closePossession = (t: number): void => {
		if (!poss.open) return;
		const tl = T(poss.open.side);
		tl.possessions += 1;
		const dt = Math.max(0, t - poss.open.startT);
		tl.possessionSec += dt;
		tl.possessionRevolutions += (dt * rateDegPerSec) / 360;
		poss.open = null;
	};
	const openPossession = (side: Side, t: number, turn: number): void => {
		if (poss.open && poss.open.side === side) return;
		closePossession(t);
		poss.open = { side, startT: t, turn };
	};

	const creditAttempt = (line: PlayerStatLine, tl: TeamStatLine, e: MatchEvent & { kind: "shot" | "score" }): void => {
		const nominal2 = e.value === ctx.ruleset.outsidePoints && ctx.ruleset.outsidePoints !== ctx.ruleset.insidePoints;
		for (const x of [line, tl]) {
			x.shots += 1;
			if (nominal2) x.shots2 += 1;
			else x.shots1 += 1;
			if (e.inCone) x.shotsInCone += 1;
			if (e.offsetDeg >= 0) x.shotsLeading += 1;
			else x.shotsTrailing += 1;
		}
	};

	for (const e of events) {
		switch (e.kind) {
			case "turnStart": {
				turnStartScore = [e.score[0], e.score[1]];
				break;
			}
			case "spin":
			case "spoutRestart":
				closePossession(e.t);
				break;
			case "spout": {
				const line = P(e.player);
				const tl = T(e.side);
				line.spoutsCollected += 1;
				tl.spoutsCollected += 1;
				if (e.afterScoreBy === e.side) {
					line.spoutsCollectedOwn += 1;
					tl.ownSpoutsCollected += 1;
				} else {
					line.spoutsCollectedOpp += 1;
					tl.oppSpoutsCollected += 1;
				}
				if (e.contested) tl.spoutsContested += 1;
				tl.spoutLipToTouchSec += e.secondsLipToFirstTouch;
				openPossession(e.side, e.t, e.turn);
				break;
			}
			case "pass": {
				const line = P(e.from);
				const tl = T(e.side);
				line.passes += 1;
				tl.passes += 1;
				if (e.complete) {
					line.passesComplete += 1;
					tl.passesComplete += 1;
				}
				if (e.brokenBy) {
					P(e.brokenBy).breakups += 1;
					T(e.side === "home" ? "away" : "home").breakups += 1;
				}
				break;
			}
			case "wallPass": {
				const line = P(e.from);
				const tl = T(e.side);
				line.passes += 1;
				tl.passes += 1;
				line.wallPasses += 1;
				tl.wallPasses += 1;
				if (e.complete) {
					line.passesComplete += 1;
					tl.passesComplete += 1;
					line.wallPassesComplete += 1;
					tl.wallPassesComplete += 1;
				}
				if (e.brokenBy) {
					P(e.brokenBy).breakups += 1;
					T(e.side === "home" ? "away" : "home").breakups += 1;
				}
				break;
			}
			case "catch":
				if (e.loose) openPossession(e.side, e.t, e.turn);
				if (e.grade === "bobble") {
					P(e.player).bobbles += 1;
					T(e.side).bobbles += 1;
				}
				break;
			case "drop":
				P(e.player).drops += 1;
				T(e.side).drops += 1;
				break;
			case "freePass":
				openPossession(e.side, e.t, e.turn);
				break;
			case "shot": {
				const line = P(e.player);
				const tl = T(e.side);
				creditAttempt(line, tl, e);
				line.missesBy[e.outcome] += 1;
				tl.missesBy[e.outcome] += 1;
				if (e.blocker) {
					const b = P(e.blocker);
					b.blocks += 1;
					T(other(e.side)).blocks += 1;
					if (e.outcome === "blocked_warden") {
						b.blocksAsWarden += 1;
						T(other(e.side)).blocksAsWarden += 1;
					}
				}
				break;
			}
			case "score": {
				const call = currentPlay[e.side];
				if (call) {
					T(e.side).pointsByPlay[call.attack.attack] += e.points;
					T(other(e.side)).pointsConcededBySet[call.attack.defence] += e.points;
				}
				const line = P(e.player);
				const tl = T(e.side);
				creditAttempt(line, tl, e);
				// Makes are counted by the NOMINAL value of the attempt (4.2), so conversion rates pair with attempts;
				// a two-point throw a defender palms in (4.4) is a made two-point attempt worth one point.
				const nominal2 = e.value === ctx.ruleset.outsidePoints && ctx.ruleset.outsidePoints !== ctx.ruleset.insidePoints;
				for (const x of [line, tl]) {
					x.points += e.points;
					x.scores += 1;
					if (nominal2) x.scores2 += 1;
					else x.scores1 += 1;
					if (e.inCone) x.scoresInCone += 1;
					if (e.kicked) x.kickedScores += 1;
					if (e.deflected) x.deflectedScores += 1;
				}
				if (e.assist) {
					P(e.assist).assists += 1;
					tl.assists += 1;
				}
				tl.ownScores += 1;
				T(other(e.side)).oppScores += 1;
				for (const pid of onPitch[e.side]) P(pid).plusMinus += e.points;
				for (const pid of onPitch[other(e.side)]) P(pid).plusMinus -= e.points;
				closePossession(e.t);
				break;
			}
			case "stillShot": {
				P(e.shooter).stillShotAttempts += 1;
				T(e.side).stillShotAttempts += 1;
				if (e.made) {
					P(e.shooter).stillShotMade += 1;
					T(e.side).stillShotMade += 1;
				}
				break;
			}
			case "turnover": {
				const line = P(e.player);
				const tl = T(e.side);
				line.turnovers += 1;
				tl.turnovers += 1;
				line.turnoversBy[e.cause] += 1;
				tl.turnoversBy[e.cause] += 1;
				if (e.by) {
					const b = P(e.by);
					if (e.cause === "intercept") {
						b.intercepts += 1;
						T(other(e.side)).intercepts += 1;
					} else if (e.cause === "strip") {
						b.strips += 1;
						T(other(e.side)).strips += 1;
					}
				}
				if (e.cause === "coping_out") tl.ballsOverCoping += 1;
				closePossession(e.t);
				if (e.by && (e.cause === "intercept" || e.cause === "strip")) openPossession(other(e.side), e.t, e.turn);
				break;
			}
			case "foul": {
				const line = P(e.offender);
				const tl = T(e.side);
				for (const x of [line, tl]) {
					x.fouls += 1;
					if (e.class === "minor") x.foulsMinor += 1;
					else x.foulsMajor += 1;
					if (e.inCone) x.foulsInCone += 1;
					x.foulsBy[e.type] += 1;
				}
				if (e.sanction === "stillShotExclusion" || e.sanction === "dismissal") {
					line.exclusions += 1;
					tl.exclusions += 1;
				}
				if (e.sanction === "dismissal") {
					line.dismissed = true;
					tl.dismissals += 1;
				}
				if (poss.open && poss.open.side === e.side) closePossession(e.t);
				break;
			}
			case "band": {
				P(e.outgoing).bandsOut += 1;
				P(e.incoming).bandsIn += 1;
				T(e.side).bandSwitches += 1;
				break;
			}
			case "play": {
				currentPlay[e.side] = { attack: e };
				if (e.phase) T(e.side).recalls += 1;
				else {
					T(e.side).playsCalled[e.attack] += 1;
					T(other(e.side)).setsCalled[e.defence] += 1;
				}
				break;
			}
			case "sub": {
				T(e.side).subs += 1;
				onPitch[e.side].delete(e.out);
				onPitch[e.side].add(e.in);
				break;
			}
			case "exclusionStart":
				onPitch[e.side].delete(e.player);
				break;
			case "exclusionEnd":
				onPitch[e.side].add(e.player);
				break;
			case "dismissal":
				onPitch[e.side].delete(e.player);
				P(e.player).dismissed = true;
				break;
			case "turnEnd": {
				closePossession(e.t);
				const idx = e.turn - 1;
				for (const side of ["home", "away"] as const) {
					const tl = T(side);
					tl.pointsByTurn[idx] = e.score[side === "home" ? 0 : 1] - turnStartScore[side === "home" ? 0 : 1];
					tl.wardenOrbitDegByTurn[idx] = 0;
				}
				for (const [pid, l] of Object.entries(e.lines as Record<string, TurnLine>)) {
					const line = players.get(pid);
					if (!line) continue;
					line.secondsPlayed += l.secondsPlayed;
					line.secondsAsWarden += l.secondsAsWarden;
					line.distanceM += l.distanceM;
					line.wardenOrbitDeg += l.wardenOrbitDeg;
					line.wardenOnAxisShotsFaced += l.wardenOnAxisShotsFaced;
					line.wardenOnAxisBlocks += l.wardenOnAxisBlocks;
					for (const z of Object.keys(l.zoneSec) as (keyof typeof l.zoneSec)[]) line.zoneSec[z] += l.zoneSec[z];
					const tl = T(line.side);
					tl.wardenOrbitDegByTurn[idx] = (tl.wardenOrbitDegByTurn[idx] ?? 0) + l.wardenOrbitDeg;
					tl.wardenOnAxisShotsFaced += l.wardenOnAxisShotsFaced;
					tl.wardenOnAxisBlocks += l.wardenOnAxisBlocks;
				}
				break;
			}
			case "matchEnd":
				closePossession(e.t);
				break;
			default:
				break;
		}
		// Lead tracking from the score header.
		if (e.score[0] !== lastScore[0] || e.score[1] !== lastScore[1]) {
			const margin = e.score[0] - e.score[1];
			const nowLeader: Side | null = margin > 0 ? "home" : margin < 0 ? "away" : null;
			if (nowLeader && leader && nowLeader !== leader) {
				team.home.leadChanges += 1;
				team.away.leadChanges += 1;
			}
			if (nowLeader) leader = nowLeader;
			team.home.biggestLead = Math.max(team.home.biggestLead, margin);
			team.away.biggestLead = Math.max(team.away.biggestLead, -margin);
			lastScore = [e.score[0], e.score[1]];
		}
	}

	for (const line of players.values()) line.minutes = Math.round(line.secondsPlayed / 60);
	const ordered: PlayerStatLine[] = [];
	for (const pid of ctx.home.roster) ordered.push(P(pid));
	for (const pid of ctx.away.roster) ordered.push(P(pid));
	return { home: team.home, away: team.away, players: ordered };
};
