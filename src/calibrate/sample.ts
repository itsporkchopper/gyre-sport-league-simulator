/**
 * One record per simulated match: pure data, sharding-safe. The harness folds
 * these in canonical order so a sharded run is bit-identical to a sequential
 * one.
 */

import type { MatchTelemetry } from "../engine/telemetry";
import type { MatchResult } from "../engine/types";

export interface MatchSample {
	i: number;
	homeStrength: number;
	awayStrength: number;
	homePts: number;
	awayPts: number;
	method: MatchResult["method"];
	turns: number;
	scores: number;
	scores1: number;
	scores2: number;
	shots1: number;
	shots2: number;
	shotsInCone: number;
	scoresInCone: number;
	ownSpoutsCollected: number;
	ownScores: number;
	turnovers: number;
	turnoversStepsSeconds: number;
	/** The steps half alone: registered dead, see KNOWN_DEAD. */
	turnoversSteps: number;
	/** Crowding fouls that reached major: registered dead, see KNOWN_DEAD. */
	crowdingMajors: number;
	overTheTop: number;
	wallPassAtt: number;
	wallPassComp: number;
	passes: number;
	passesComplete: number;
	possessions: number;
	possessionRevs: number;
	wardenOrbitRevsPerTurnMax: number;
	wardenContactMajors: number;
	majors: number;
	dismissals: number;
	fouls: number;
	subs: number;
	bands: number;
	coneOpenSec: number;
	runningSec: number;
	ticks: number;
	shotsLeading: number;
	shotsTrailing: number;
	intercepts: number;
	strips: number;
	wardenBlocks: number;
	stillShotAttempts: number;
	stillShotMade: number;
	fingerprint?: string;
}

/**
 * Crowding fouls that reached major. The fold keeps fouls by type and by class
 * but not the cross, so this reads the stream where it is kept.
 */
const crowdingMajors = (r: MatchResult): number =>
	(r.events ?? []).filter((e) => e.kind === "foul" && e.type === "crowding" && e.class === "major").length;

export const sampleOf = (r: MatchResult, tel: MatchTelemetry, strengths: [number, number], i: number): MatchSample => {
	const h = r.home;
	const a = r.away;
	const wardenContactMajors = (h.foulsBy.wardenContact ?? 0) + (a.foulsBy.wardenContact ?? 0);
	return {
		i,
		homeStrength: strengths[0],
		awayStrength: strengths[1],
		homePts: r.score.home,
		awayPts: r.score.away,
		method: r.method,
		turns: r.byTurn.length,
		scores: h.scores + a.scores,
		scores1: h.scores1 + a.scores1,
		scores2: h.scores2 + a.scores2,
		shots1: h.shots1 + a.shots1,
		shots2: h.shots2 + a.shots2,
		shotsInCone: h.shotsInCone + a.shotsInCone,
		scoresInCone: h.scoresInCone + a.scoresInCone,
		ownSpoutsCollected: h.ownSpoutsCollected + a.ownSpoutsCollected,
		ownScores: h.ownScores + a.ownScores,
		turnovers: h.turnovers + a.turnovers,
		turnoversStepsSeconds: h.turnoversBy.steps + h.turnoversBy.seconds + a.turnoversBy.steps + a.turnoversBy.seconds,
		turnoversSteps: h.turnoversBy.steps + a.turnoversBy.steps,
		crowdingMajors: crowdingMajors(r),
		overTheTop: h.ballsOverCoping + a.ballsOverCoping,
		wallPassAtt: h.wallPasses + a.wallPasses,
		wallPassComp: h.wallPassesComplete + a.wallPassesComplete,
		passes: h.passes + a.passes,
		passesComplete: h.passesComplete + a.passesComplete,
		possessions: h.possessions + a.possessions,
		possessionRevs: h.possessionRevolutions + a.possessionRevolutions,
		wardenOrbitRevsPerTurnMax: Math.max(0, ...h.wardenOrbitDegByTurn, ...a.wardenOrbitDegByTurn) / 360,
		wardenContactMajors,
		majors: h.foulsMajor + a.foulsMajor,
		dismissals: h.dismissals + a.dismissals,
		fouls: h.fouls + a.fouls,
		subs: h.subs + a.subs,
		bands: h.bandSwitches + a.bandSwitches,
		coneOpenSec: tel.home.coneOpenSec + tel.away.coneOpenSec,
		runningSec: tel.runningSec,
		ticks: tel.ticks,
		shotsLeading: h.shotsLeading + a.shotsLeading,
		shotsTrailing: h.shotsTrailing + a.shotsTrailing,
		intercepts: h.intercepts + a.intercepts,
		strips: h.strips + a.strips,
		wardenBlocks: h.blocksAsWarden + a.blocksAsWarden,
		stillShotAttempts: h.stillShotAttempts + a.stillShotAttempts,
		stillShotMade: h.stillShotMade + a.stillShotMade,
	};
};
