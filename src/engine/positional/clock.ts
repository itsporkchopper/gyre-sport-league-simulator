/**
 * Clock management: the posture a side takes toward the Turn clock.
 *
 * Before this module nobody held the ball for the last Window of a Turn
 * when ahead, and nobody hurried when behind; the need curve only leaned
 * the play call. The posture here is a pure read in [-1, 1]: negative burns
 * clock (safe passes and holds gain value), positive hurries (early shots
 * and leading-edge passes gain value). Zero with a full clock, so nothing
 * changes until a Turn is closing.
 */

import { CLOCK_WINDOW_SEC, CLUTCH_MARGIN, OPP_ANSWER_SEC } from "./constants";

export interface ClockInput {
	secondsLeftTurn: number;
	secondsLeftMatch: number;
	/** Own points minus opponent points. */
	margin: number;
	/** No possession can follow this one before the match ends. */
	lastPossessionOfMatch: boolean;
	/** Seconds until the shelf target opens. */
	timeUntilShelfOpen: number;
	/** The coach's tempo, 0..1; a fast coach burns less. */
	tempo: number;
}

/** Margin, in points, at which a leading side burns at full strength. */
export const BURN_FULL_MARGIN = 3;

export const clockPosture = (i: ClockInput): number => {
	if (i.lastPossessionOfMatch && i.margin > 0 && i.margin <= CLUTCH_MARGIN) return -1;
	if (i.secondsLeftTurn > CLOCK_WINDOW_SEC) return 0;
	if (i.margin > 0) {
		const opponentCanAnswer = i.secondsLeftTurn - i.timeUntilShelfOpen > OPP_ANSWER_SEC;
		if (!opponentCanAnswer) return 0;
		const burn = Math.min(1, i.margin / BURN_FULL_MARGIN) * (1.3 - 0.6 * i.tempo);
		return -Math.min(1, burn);
	}
	if (i.margin < 0) return Math.min(1, -i.margin / BURN_FULL_MARGIN);
	return 0;
};
