/**
 * The single source of truth for every calibration band.
 *
 * Every number here is a TDD design target (section 9.1 expected scoring
 * rate, section 12.2 derived statistics, section 14 open questions with their
 * adjustment triggers) or a structural sanity band. The harness, the vitest
 * gate and the README table all read from this file; nothing else in the
 * repo states a target. Band primitives are copied from mma-sim's harness.
 */

export type Band = readonly [lo: number, hi: number];

export const band = (center: number, tolerance: number): Band => [center - tolerance, center + tolerance];

export const inBand = (x: number, [lo, hi]: Band): boolean => x >= lo && x <= hi;

export type BandStatus = "PASS" | "FAIL" | "PENDING";

export interface BandResult {
	label: string;
	value: number | null;
	band: Band;
	status: BandStatus;
	unit: string;
	/** TDD section or rationale. */
	source: string;
}

export const evaluateBand = (label: string, value: number | null, target: Band, unit = "", source = ""): BandResult => ({
	label,
	value,
	band: target,
	unit,
	source,
	status: value === null ? "PENDING" : inBand(value, target) ? "PASS" : "FAIL",
});

export interface CalibrationReport {
	name: string;
	seed: string;
	sampleSize: number;
	results: BandResult[];
	/**
	 * Laws the engine declares and does not enforce (`KNOWN_DEAD`), kept OUT of
	 * `results` so they cannot change the run's status. PENDING means "no data";
	 * a registered dead law is a different statement and gets its own section,
	 * or the headline of every clean run reads PENDING for a reason that has
	 * nothing to do with the sample.
	 */
	dead?: BandResult[];
	notes: string[];
}

export const overallStatus = (report: CalibrationReport): BandStatus => {
	let pending = false;
	for (const r of report.results) {
		if (r.status === "FAIL") return "FAIL";
		if (r.status === "PENDING") pending = true;
	}
	return pending ? "PENDING" : "PASS";
};

const fmt = (v: number | null, unit: string): string => {
	if (v === null) return "n/a";
	if (unit === "%") return `${(v * 100).toFixed(1)}%`;
	return Number.isInteger(v) ? String(v) : v.toFixed(2);
};

/**
 * How close a value sits to the nearer edge of its band, as a share of the
 * band's width. 0 is on the edge, 0.5 is dead centre.
 */
export const edgeMargin = (r: BandResult): number | null => {
	if (r.value === null) return null;
	const [lo, hi] = r.band;
	const width = hi - lo;
	if (!(width > 0) || !Number.isFinite(width)) return null;
	return Math.min(r.value - lo, hi - r.value) / width;
};

/**
 * A value this close to a bound is reported as near the edge.
 *
 * A gate whose band edge sits on the measured value is a coin flip: it passes
 * or fails on sample noise and says nothing either way. Spout retention has
 * been living on its upper bound -- 64.7% recorded in the README, 65.2% at 160
 * matches against a bound of exactly 65% -- and flipped from PASS to FAIL
 * without the engine changing. Naming that in the report is the difference
 * between a gate that warns and one that startles.
 *
 * At a twentieth of the band's width this currently names two: the
 * Warden-contact major, which sits on its lower bound because it never happens
 * at all, and the Warden's orbit load at 14.38 against section 14's trigger of
 * 15 revolutions a Turn. Both are things worth knowing before they break.
 */
export const EDGE_WARN_SHARE = 0.05;

export const nearEdge = (report: CalibrationReport): BandResult[] =>
	report.results.filter((r) => {
		if (r.status !== "PASS") return false;
		const m = edgeMargin(r);
		return m !== null && m < EDGE_WARN_SHARE;
	});

export const summarizeReport = (report: CalibrationReport): string => {
	const lines: string[] = [];
	lines.push(`${report.name}  seed=${report.seed}  n=${report.sampleSize}  => ${overallStatus(report)}`);
	const w = Math.max(...report.results.map((r) => r.label.length));
	for (const r of report.results) {
		const lo = fmt(r.band[0], r.unit);
		const hi = fmt(r.band[1], r.unit);
		lines.push(`  ${r.status.padEnd(7)} ${r.label.padEnd(w)}  ${fmt(r.value, r.unit).padStart(8)}   [${lo}, ${hi}]  ${r.source}`);
	}
	for (const r of nearEdge(report)) {
		const [lo, hi] = r.band;
		const near = r.value !== null && r.value - lo < hi - r.value ? "lower" : "upper";
		lines.push(`  note: ${r.label} passes but sits on its ${near} bound (${fmt(r.value, r.unit)} in [${fmt(lo, r.unit)}, ${fmt(hi, r.unit)}]); this gate is a coin flip at this sample size.`);
	}
	for (const d of report.dead ?? []) {
		lines.push(`  NOT ENFORCED ${d.label.padEnd(w)}  ${fmt(d.value, d.unit)} measured; the band it would be held to is [${fmt(d.band[0], d.unit)}, ${fmt(d.band[1], d.unit)}]`);
	}
	for (const n of report.notes) lines.push(`  note: ${n}`);
	return lines.join("\n");
};

/**
 * Liveness: mechanics that must actually happen.
 *
 * The section 14 bands above are ADJUSTMENT TRIGGERS, transcribed the way the
 * TDD writes them ("adjust if two-point conversion > 40%"), so most of them are
 * one-sided with a lower bound of zero. That is the right shape for a trigger
 * and the wrong shape for a regression gate: a statistic that falls to zero
 * passes forever, so a law can stop being enforced and nothing in the harness
 * says a word. (Measured: the Warden-contact major has never once been called,
 * and `wardenContactMajorsPerMatch: [0, 1]` has passed every run.)
 *
 * These are two-sided bands on the same samples. They are deliberately wide --
 * their job is to say "this mechanic is alive and has not run away", not to pin
 * a rate -- so a band failing here means a mechanic has died or exploded, never
 * that a knob drifted. The normative numbers stay in `MatchTargets`.
 *
 * The band each entry carries is the band it is held to. `KNOWN_DEAD` below
 * carries the same shape, so promoting a law that has come back to life is a
 * move between two objects and nothing else.
 */
export const LIVENESS_KEYS = [
	"passes",
	"possessions",
	"turnovers",
	"fouls",
	"substitutions",
	"band switches",
	"intercepts",
	"strips",
	"Warden blocks",
	"one-point makes",
	"two-point makes",
	"Still Shot attempts",
	"wall passes",
] as const;
export type LivenessKey = (typeof LIVENESS_KEYS)[number];

/**
 * Per-match counts, both sides. Centres measured over 160 matches, seed "gyre",
 * 2026-09-06, on a CLEAN checkout -- the first set was taken in a working tree
 * that carried another branch's engine changes and had wall passes at twice
 * their real rate.
 */
export const LIVENESS: Readonly<Record<LivenessKey, { band: Band; source: string }>> = {
	passes: { band: [400, 2200], source: "liveness: measured 1086" },
	possessions: { band: [60, 300], source: "liveness: measured 135.0" },
	turnovers: { band: [20, 130], source: "liveness: measured 59.7" },
	fouls: { band: [5, 45], source: "liveness: measured 19.6" },
	substitutions: { band: [8, 60], source: "liveness: measured 28.9" },
	"band switches": { band: [2, 25], source: "liveness: measured 8.5; TDD 5.2 the Warden band" },
	intercepts: { band: [12, 90], source: "liveness: measured 37.9; TDD 12.2" },
	strips: { band: [0.6, 9], source: "liveness: measured 2.7; TDD 7.1 ball-only" },
	"Warden blocks": { band: [4, 35], source: "liveness: measured 14.5; TDD 5.4" },
	"one-point makes": { band: [4, 26], source: "liveness: measured 12.5; TDD 4.2 the Cinder shot" },
	"two-point makes": { band: [2, 20], source: "liveness: measured 7.2; TDD 4.2 the Shelf shot" },
	"Still Shot attempts": { band: [0.2, 6], source: "liveness: measured 1.3; TDD 9.4" },
	"wall passes": { band: [8, 80], source: "liveness: measured 25.7; TDD 3.3 the coping rebound" },
};

/**
 * Mechanics the engine declares and has never once produced, with the reason.
 *
 * A dead law is reported as PENDING, never silently passed: `calibrate:match`
 * exits non-zero only on FAIL, so this does not break a build, but the run says
 * out loud that the law is not being enforced. Move an entry into `LIVENESS`
 * the day it comes alive; the test in `targets.test.ts` pins the list so it can
 * only be changed deliberately.
 */
export const KNOWN_DEAD: Readonly<Record<string, { band: Band; why: string }>> = {
	"Warden-contact majors": {
		band: [0.02, 1],
		why: "WARDEN_CONTACT_RANGE (0.6 m) is smaller than BODY_DIAMETER_M (0.68 m) and separateBodies runs before hazards, so the trigger radius is never reached. TDD 5.5.",
	},
	"crowding majors": {
		band: [0.05, 3],
		why: "TDD 7.8 escalates Crowding to a major when it directly prevents a shot, and B.6 when it directly produces one (the step-in). `crowdingFoul` hardcodes `preventedShot = false` and every other call site passes false too, so the escalation is unreachable and Crowding is always minor. Unlike the other entries here this one IS implementable: B.6 wants an occupancy check at shot release, so that a shot taken while your side is over the Cinder limit is a major and does not count. Not attempted -- it is a new model, not a wiring fix.",
	},
	"steps turnovers": {
		band: [0.5, 20],
		why: "The step half of the four-and-four (TDD 3.3) is enforced by prohibition, not sanction: a carry is planned against a stepsBudget and ends the moment it is spent, so 44% of carries stop exactly at the limit and none oversteps. Deliberate -- letting them overstep would cost about 243 turnovers a match -- but it means section 14's four-and-four trigger measures the seconds half alone.",
	},
};

export interface MatchTargets {
	scoresPerMatch: Band;
	totalPoints: Band;
	pointsPerScore: Band;
	conversion2: Band;
	conversion1: Band;
	spoutRetention: Band;
	stepsSecondsTurnoverShare: Band;
	overTheTopPerMatch: Band;
	wallPassCompletion: Band;
	meanPossessionRevs: Band;
	wardenOrbitRevsPerTurn: Band;
	twoPointShareOfPoints: Band;
	wardenContactMajorsPerMatch: Band;
	majorsPerMatch: Band;
	coneOpenShare: Band;
	homeWinShare: Band;
	marginSd: Band;
	strongerRosterWinShare: Band;
	suddenTurnRate: Band;
	terminationTurns: Band;
}

export const GYRE_TARGETS: { match: MatchTargets; loose: MatchTargets } = {
	match: {
		scoresPerMatch: [15, 25], // 9.1 targets for Rev 1.0
		totalPoints: [24, 36], // 9.1
		pointsPerScore: band(1.4, 0.2), // 9.1 "about 1.4"
		conversion2: [0.15, 0.4], // 14 Throat depth triggers
		conversion1: [0.25, 1.0], // 14 Cinder occupancy trigger
		// 12.2 (>50% anchoring well) and 14 Spout speed (>65% raise it).
		//
		// This band CANNOT BE RESOLVED at any sample size anyone runs, and the
		// number it reports should be read with that in mind. Measured 2026-09-06
		// as a running ratio over 320 matches: per-match retention has a standard
		// deviation of 13.9 POINTS, so the standard error of the ratio is about 2.2
		// points at n=40, 1.1 at n=160 and 0.78 at n=320. The value converges to
		// roughly 64.5%, half a point under the bound -- so the gate fails perhaps a
		// quarter of the time with nothing whatever changing, and separating 64.5%
		// from 65% at two standard errors would take about 3100 matches.
		//
		// Do not widen it: the bound IS section 14's trigger. Do not act on a single
		// run either. `summarizeReport` names any band passing within a twentieth of
		// a bound, and this is the band that taught it to.
		spoutRetention: [0.4, 0.65],
		stepsSecondsTurnoverShare: [0.05, 1.0], // 14 Four-and-four trigger
		overTheTopPerMatch: [0, 3], // 14 Coping height
		wallPassCompletion: [0, 0.9], // 14 Coping height
		meanPossessionRevs: [0, 1.5], // 14 Rotation speed
		wardenOrbitRevsPerTurn: [0, 15], // 14 Match length
		twoPointShareOfPoints: [0, 0.8], // 14 Score value ratio
		wardenContactMajorsPerMatch: [0, 1], // 14 Warden protection
		majorsPerMatch: [0, 4], // sanity: exclusions are the sport's heaviest sanction
		coneOpenShare: band(0.3, 0.15), // 8.5 gives 0.18 for a FIXED point; the carrier moves to meet the cone, so higher
		homeWinShare: band(0.5, 0.08), // 1 "no home end"; mirrored pairings
		marginSd: [4, 12], // measured 9.3 at spreadSd 0.08 over 400 matches (was a placeholder)
		strongerRosterWinShare: [0.6, 0.95], // talent respect at a one-band strength gap
		suddenTurnRate: [0.0, 0.2], // ties happen but rarely
		terminationTurns: [3, 5], // every match ends
	},
	loose: {
		scoresPerMatch: [12, 30],
		totalPoints: [18, 44],
		pointsPerScore: band(1.4, 0.3),
		conversion2: [0.1, 0.5],
		conversion1: [0.2, 1.0],
		spoutRetention: [0.3, 0.75],
		stepsSecondsTurnoverShare: [0.03, 1.0],
		overTheTopPerMatch: [0, 4],
		wallPassCompletion: [0, 0.95],
		meanPossessionRevs: [0, 2],
		wardenOrbitRevsPerTurn: [0, 17],
		twoPointShareOfPoints: [0, 0.85],
		wardenContactMajorsPerMatch: [0, 1.5],
		majorsPerMatch: [0, 6],
		coneOpenShare: band(0.3, 0.25),
		homeWinShare: band(0.5, 0.15),
		marginSd: [2, 15], // the loose gate uses spreadSd 0.12, which widens margins
		strongerRosterWinShare: [0.55, 1.0],
		suddenTurnRate: [0, 0.3],
		terminationTurns: [3, 5],
	},
};
