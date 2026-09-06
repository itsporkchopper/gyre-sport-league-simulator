/**
 * Suspensions from a stat line.
 *
 * TDD 7.8 defines the dismissal (a second major foul) but no ban, and the
 * engine forgets a dismissal the moment the match ends. The league adds the
 * ban: a dismissal costs the next match, and every fifth major of the season
 * costs one more. Pure: takes the line and the running majors count, returns
 * what to record.
 */

import type { PlayerStatLine } from "../stats/types";
import { ACCUMULATION_BAN_MATCHES, DISMISSAL_BAN_MATCHES, MAJORS_ACCUMULATION_THRESHOLD } from "./constants";
import type { Suspension } from "./types";

export interface DisciplineOutcome {
	majorsAfter: number;
	suspension?: Suspension;
}

export const disciplineFor = (line: PlayerStatLine, majorsBefore: number): DisciplineOutcome => {
	const majorsAfter = majorsBefore + line.foulsMajor;
	let matches = 0;
	let reason: Suspension["reason"] | undefined;
	if (line.dismissed) {
		matches += DISMISSAL_BAN_MATCHES;
		reason = "dismissal";
	}
	const before = Math.floor(majorsBefore / MAJORS_ACCUMULATION_THRESHOLD);
	const after = Math.floor(majorsAfter / MAJORS_ACCUMULATION_THRESHOLD);
	if (after > before) {
		matches += ACCUMULATION_BAN_MATCHES * (after - before);
		reason = reason ?? "accumulation";
	}
	return matches > 0 && reason ? { majorsAfter, suspension: { matchesOut: matches, reason } } : { majorsAfter };
};
