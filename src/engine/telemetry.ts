/**
 * Match telemetry: the calibration channel.
 *
 * Pure observation. The loop calls `observe` once per tick after every
 * random draw for that tick; nothing here draws, and a match run with
 * telemetry attached produces a bit-identical result to one without. The
 * harness reads these aggregates for the bands the event fold cannot supply
 * (cone-open seconds, possession shapes, tick statistics).
 */

import type { Side, TurnNumber } from "./events";
import { emptyZoneSeconds, type Zone } from "../geometry/zones";

export interface PossessionTrace {
	side: Side;
	startT: number;
	endT: number;
	turn: TurnNumber;
	startHeading: number;
	/** Degrees the Window swept during the possession / 360 (TDD 9.2, 12.2). */
	revolutions: number;
	endedBy: "score" | "turnover" | "foul" | "turnEnd";
	shots: number;
	passes: number;
	/** Seconds the ball carrier spent inside the practical cone. */
	carrierOpenSec: number;
}

export interface SideTelemetry {
	zoneSec: Record<Zone, number>;
	coneOpenSec: number;
	wardenOnAxisSec: number;
	wardenOrbitDegByTurn: number[];
	ringOccupancySec: number;
	cinderOverOccupancySec: number;
	possessionSec: number;
	spoutArrivalGapSec: number[];
}

export interface MatchTelemetry {
	ticks: number;
	dtSumSec: number;
	maxDtSec: number;
	runningSec: number;
	stoppedSec: number;
	home: SideTelemetry;
	away: SideTelemetry;
	possessions: PossessionTrace[];
	shotDistancesM: number[];
	passDistancesM: number[];
	ballOverCoping: number;
	/**
	 * Loose balls collected, and of those the ones the carrier put down himself
	 * (3.4 release and recover). The event fold cannot supply these: a loose
	 * `catch` opens a possession rather than counting as a turnover, so the
	 * largest single way the ball changes hands has never been measured. It is
	 * how a 36x rise in deliberate releases -- 1.4 a match before the marking
	 * layer, 50.7 after -- went unseen while every band passed.
	 */
	looseBalls: number;
	releases: number;
	wallPassAttempts: number;
	wallPassComplete: number;
	stillShots: { attempts: number; made: number };
	headingLog?: { t: number; heading: number }[];
}

const newSide = (): SideTelemetry => ({
	zoneSec: emptyZoneSeconds(),
	coneOpenSec: 0,
	wardenOnAxisSec: 0,
	wardenOrbitDegByTurn: [],
	ringOccupancySec: 0,
	cinderOverOccupancySec: 0,
	possessionSec: 0,
	spoutArrivalGapSec: [],
});

export const newTelemetry = (): MatchTelemetry => ({
	ticks: 0,
	dtSumSec: 0,
	maxDtSec: 0,
	runningSec: 0,
	stoppedSec: 0,
	home: newSide(),
	away: newSide(),
	possessions: [],
	shotDistancesM: [],
	passDistancesM: [],
	ballOverCoping: 0,
	looseBalls: 0,
	releases: 0,
	wallPassAttempts: 0,
	wallPassComplete: 0,
	stillShots: { attempts: 0, made: 0 },
});

export const meanDtSec = (t: MatchTelemetry): number => (t.ticks === 0 ? 0 : t.dtSumSec / t.ticks);
