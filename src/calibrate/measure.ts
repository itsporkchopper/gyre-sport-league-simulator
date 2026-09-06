/**
 * Fold match samples into a calibration report. Pure: the vitest gate and the
 * CLI call the same function on the same samples.
 *
 * Every aggregate here folds with `reduce`, never `Math.max(...array)`:
 * `calibrate:match` takes an arbitrary sample count on the command line and a
 * spread of a hundred thousand arguments overflows the call stack.
 */

import { GYRE_TARGETS, KNOWN_DEAD, LIVENESS, LIVENESS_KEYS, evaluateBand, type BandResult, type CalibrationReport, type LivenessKey, type MatchTargets } from "./targets";
import type { MatchSample } from "./sample";
import { mean, ratio, sd } from "./stats";

export interface Descriptives {
	shotsPerMatch: number;
	possessionsPerMatch: number;
	turnoversPerMatch: number;
	foulsPerMatch: number;
	subsPerMatch: number;
	bandsPerMatch: number;
	passCompletion: number | null;
	passesPerMatch: number;
	coneConversion: number | null;
	edgeRatio: number | null;
	interceptsPerMatch: number;
	stripsPerMatch: number;
	wardenBlocksPerMatch: number;
	stillShotConversion: number | null;
	/** One-point conversion with Still Shots taken out of both halves. */
	conversion1OpenPlay: number | null;
	dismissalsPerMatch: number;
	ticksPerMatch: number;
	methods: Record<string, number>;
}

export const describe = (samples: readonly MatchSample[]): Descriptives => {
	const m = samples.length || 1;
	const sum = (f: (s: MatchSample) => number): number => samples.reduce((acc, s) => acc + f(s), 0);
	const methods: Record<string, number> = {};
	for (const s of samples) methods[s.method] = (methods[s.method] ?? 0) + 1;
	return {
		shotsPerMatch: sum((s) => s.shots1 + s.shots2) / m,
		possessionsPerMatch: sum((s) => s.possessions) / m,
		turnoversPerMatch: sum((s) => s.turnovers) / m,
		foulsPerMatch: sum((s) => s.fouls) / m,
		subsPerMatch: sum((s) => s.subs) / m,
		bandsPerMatch: sum((s) => s.bands) / m,
		passCompletion: ratio(sum((s) => s.passesComplete), sum((s) => s.passes)),
		passesPerMatch: sum((s) => s.passes) / m,
		coneConversion: ratio(sum((s) => s.scoresInCone), sum((s) => s.shotsInCone)),
		edgeRatio: ratio(sum((s) => s.shotsLeading), sum((s) => s.shotsTrailing)),
		interceptsPerMatch: sum((s) => s.intercepts) / m,
		stripsPerMatch: sum((s) => s.strips) / m,
		wardenBlocksPerMatch: sum((s) => s.wardenBlocks) / m,
		stillShotConversion: ratio(sum((s) => s.stillShotMade), sum((s) => s.stillShotAttempts)),
		// A made Still Shot emits a full `score` event, so `creditAttempt` books it
		// as a one-point field-goal attempt AND a make; a missed one emits nothing
		// at all. The section 14 Cinder-occupancy trigger reads `conversion1`, and a
		// restart that converts near 85% is blended into a field-goal rate near 38%
		// -- in one direction only. This is what the trigger would read without it.
		conversion1OpenPlay: ratio(sum((s) => s.scores1 - s.stillShotMade), sum((s) => s.shots1 - s.stillShotMade)),
		dismissalsPerMatch: sum((s) => s.dismissals) / m,
		ticksPerMatch: sum((s) => s.ticks) / m,
		methods,
	};
};

/** Per-match count of each mechanic the liveness gate watches. */
const LIVENESS_OF: Readonly<Record<LivenessKey, (s: MatchSample) => number>> = {
	passes: (s) => s.passes,
	possessions: (s) => s.possessions,
	turnovers: (s) => s.turnovers,
	fouls: (s) => s.fouls,
	substitutions: (s) => s.subs,
	"band switches": (s) => s.bands,
	intercepts: (s) => s.intercepts,
	strips: (s) => s.strips,
	"Warden blocks": (s) => s.wardenBlocks,
	"one-point makes": (s) => s.scores1,
	"two-point makes": (s) => s.scores2,
	"Still Shot attempts": (s) => s.stillShotAttempts,
	"wall passes": (s) => s.wallPassAtt,
};

/** Per-match count of each mechanic the engine declares but has never produced. */
const DEAD_OF: Readonly<Record<string, (s: MatchSample) => number>> = {
	"Warden-contact majors": (s) => s.wardenContactMajors,
	"steps turnovers": (s) => s.turnoversSteps,
	"crowding majors": (s) => s.crowdingMajors,
};

export const measure = (samples: readonly MatchSample[], targets: MatchTargets = GYRE_TARGETS.match, seed = "", name = "match"): CalibrationReport => {
	const n = samples.length;
	const m = n || 1;
	const sum = (f: (s: MatchSample) => number): number => samples.reduce((acc, s) => acc + f(s), 0);
	const points = sum((s) => s.homePts + s.awayPts);
	const scores = sum((s) => s.scores);
	const margins = samples.map((s) => s.homePts - s.awayPts);
	const gapped = samples.filter((s) => Math.abs(s.homeStrength - s.awayStrength) >= 5);
	const strongerWins = gapped.filter((s) => (s.homeStrength > s.awayStrength ? s.homePts > s.awayPts : s.awayPts > s.homePts)).length;
	const results = [
		evaluateBand("scores per match", n ? scores / m : null, targets.scoresPerMatch, "", "9.1"),
		evaluateBand("total points per match", n ? points / m : null, targets.totalPoints, "", "9.1"),
		evaluateBand("points per score", ratio(points, scores), targets.pointsPerScore, "", "9.1"),
		evaluateBand("two-point conversion", ratio(sum((s) => s.scores2), sum((s) => s.shots2)), targets.conversion2, "%", "14 throat depth"),
		evaluateBand("one-point conversion", ratio(sum((s) => s.scores1), sum((s) => s.shots1)), targets.conversion1, "%", "14 cinder occupancy"),
		evaluateBand("spout retention", ratio(sum((s) => s.ownSpoutsCollected), sum((s) => s.ownScores)), targets.spoutRetention, "%", "12.2, 14 spout speed"),
		evaluateBand("steps/seconds turnover share", ratio(sum((s) => s.turnoversStepsSeconds), sum((s) => s.turnovers)), targets.stepsSecondsTurnoverShare, "%", "14 four-and-four"),
		evaluateBand("balls over the coping per match", n ? sum((s) => s.overTheTop) / m : null, targets.overTheTopPerMatch, "", "14 coping height"),
		evaluateBand("wall-pass completion", ratio(sum((s) => s.wallPassComp), sum((s) => s.wallPassAtt)), targets.wallPassCompletion, "%", "14 coping height"),
		evaluateBand("mean possession revolutions", ratio(sum((s) => s.possessionRevs), sum((s) => s.possessions)), targets.meanPossessionRevs, "", "14 rotation speed"),
		evaluateBand("warden orbit revs per Turn (max)", n ? sum((s) => s.wardenOrbitRevsPerTurnMax) / m : null, targets.wardenOrbitRevsPerTurn, "", "14 match length"),
		evaluateBand("two-point share of points", ratio(points - sum((s) => s.scores1), points), targets.twoPointShareOfPoints, "%", "14 score value ratio"),
		evaluateBand("warden-contact majors per match", n ? sum((s) => s.wardenContactMajors) / m : null, targets.wardenContactMajorsPerMatch, "", "14 warden protection"),
		evaluateBand("majors per match", n ? sum((s) => s.majors) / m : null, targets.majorsPerMatch, "", "sanity"),
		evaluateBand("cone-open share", ratio(sum((s) => s.coneOpenSec), sum((s) => s.runningSec)), targets.coneOpenShare, "%", "8.5"),
		evaluateBand("home win share", n ? samples.filter((s) => s.homePts > s.awayPts).length / m : null, targets.homeWinShare, "%", "1 no home end"),
		evaluateBand("margin sd", n > 1 ? sd(margins) : null, targets.marginSd, "", "measured"),
		evaluateBand("stronger roster win share", ratio(strongerWins, gapped.length), targets.strongerRosterWinShare, "%", "talent respect"),
		evaluateBand("sudden turn rate", n ? samples.filter((s) => s.method !== "regulation").length / m : null, targets.suddenTurnRate, "%", "sanity"),
		evaluateBand("turns per match (max)", n ? samples.reduce((acc, s) => (s.turns > acc ? s.turns : acc), 0) : null, targets.terminationTurns, "", "termination"),
	];
	// Liveness, then the register of laws the engine has never enforced.
	for (const key of LIVENESS_KEYS) {
		const spec = LIVENESS[key];
		results.push(evaluateBand(key, n ? sum(LIVENESS_OF[key]) / m : null, spec.band, "", spec.source));
	}
	const notes: string[] = [];
	// The one-point conversion the section 14 Cinder-occupancy trigger reads is
	// polluted by Still Shots, in one direction: a made one emits a full `score`
	// event and is booked as a field-goal attempt AND a make, a missed one emits
	// nothing. Say by how much rather than leave the trigger quietly overstated.
	const c1 = ratio(sum((s) => s.scores1), sum((s) => s.shots1));
	const c1Open = ratio(sum((s) => s.scores1 - s.stillShotMade), sum((s) => s.shots1 - s.stillShotMade));
	if (c1 !== null && c1Open !== null && c1 - c1Open >= 0.01) {
		notes.push(
			`one-point conversion reads ${(100 * c1).toFixed(1)}% but is ${(100 * c1Open).toFixed(1)}% in open play: Still Shots convert near ${(100 * (ratio(sum((s) => s.stillShotMade), sum((s) => s.stillShotAttempts)) ?? 0)).toFixed(0)}% and only their MAKES reach the field-goal counters.`,
		);
	}
	// Registered dead laws live outside `results` so they cannot set the run's
	// status: a law coming back to life is good news and must not fail a build,
	// and a law still dead is not the same thing as a band with no data.
	const deadRows: BandResult[] = [];
	for (const [label, dead] of Object.entries(KNOWN_DEAD)) {
		const of = DEAD_OF[label];
		const per = of && n ? sum(of) / m : null;
		deadRows.push({ label, value: per, band: dead.band, unit: "", source: "known dead, not enforced", status: "PENDING" });
		notes.push(
			per !== null && per > 0
				? `${label} is no longer dead (${per.toFixed(3)} per match): move it from KNOWN_DEAD into LIVENESS.`
				: `${label} is never produced, so nothing measures it: ${dead.why}`,
		);
	}
	if (n) notes.push(`mean margin ${mean(margins).toFixed(2)}; strength-gapped pairs ${gapped.length}`);
	return { name, seed, sampleSize: n, results, ...(deadRows.length > 0 ? { dead: deadRows } : {}), notes };
};
