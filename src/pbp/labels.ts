/**
 * Role and zone language for the commentary, TDD sections 2, 3.1 and 10.1.
 * Roles come from the request lineups when supplied and are otherwise
 * inferred from where the player is standing.
 */

import { signedDelta } from "../geometry/angles";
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
