/**
 * Role and zone language for the commentary, TDD sections 2, 3.1 and 10.1.
 * Roles come from the request lineups when supplied and are otherwise
 * inferred from where the player is standing.
 */

import { signedDelta } from "../geometry/angles";
import type { FoulType } from "../engine/events";
import type { Role } from "../engine/types";

export const ROLE_WORD: Record<Role, string> = { warden: "Warden", pivot: "pivot", shelf: "shelf shooter", anchor: "anchor", runner: "runner" };

export const inferRole = (radiusM: number, bearing: number, heading: number): Role => {
	if (radiusM <= 3) return "warden";
	if (radiusM <= 8) return "pivot";
	if (radiusM <= 11) return "shelf";
	if (Math.abs(signedDelta(bearing, heading + 180)) <= 45) return "anchor";
	return "runner";
};

export const zoneWord = (radiusM: number): string => {
	if (radiusM <= 1.5) return "in the Collar";
	if (radiusM <= 3) return "in the Ring";
	if (radiusM <= 8) return "inside the Cinder";
	if (radiusM <= 11) return "on the shelf";
	if (radiusM <= 15) return "in the Field";
	return "out on the Verge";
};

export const edgeWord = (offsetDeg: number, limitDeg = 36): string => {
	const a = Math.abs(offsetDeg);
	if (a > limitDeg) return "outside the cone";
	if (a <= 10) return "dead centre of the cone";
	return offsetDeg > 0 ? "on the leading edge" : "on the trailing edge";
};

export const metres = (r: number): string => `${r.toFixed(1)} m`;

/**
 * The section 7.8 table's own names for the fouls, so the call names the
 * offence rather than echoing the enum, and the verb form for the fouls that
 * are committed on a named victim. The non-contact entries never reach the
 * verb form (nobody is fouled by a fifth step) but the map is total.
 */
export const FOUL_WORD: Record<FoulType, string> = {
	steps: "Steps",
	seconds: "Seconds",
	doubleRelease: "Double release",
	footLift: "Foot lift",
	crowding: "Crowding",
	holding: "Holding",
	pushing: "Pushing",
	wardenContact: "Warden contact",
	plugging: "Plugging",
	deadBallInterference: "Dead-ball interference",
	highContact: "High contact",
	dissent: "Dissent",
	simulation: "Simulation",
};

export const FOUL_VERB: Record<FoulType, string> = {
	steps: "fouls",
	seconds: "fouls",
	doubleRelease: "fouls",
	footLift: "fouls",
	crowding: "fouls",
	holding: "holds",
	pushing: "pushes",
	wardenContact: "makes contact with",
	plugging: "plugs the Window on",
	deadBallInterference: "interferes with the dead ball against",
	highContact: "catches high on",
	dissent: "fouls",
	simulation: "fouls",
};

/** Lower-case form for mid-sentence use ("pulled up for warden contact"). */
export const foulPhrase = (type: FoulType): string => FOUL_WORD[type].toLowerCase();
