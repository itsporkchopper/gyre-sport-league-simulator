/**
 * Role and zone language for the commentary, TDD sections 2, 3.1 and 10.1.
 * Roles come from the request lineups when supplied and are otherwise
 * inferred from where the player is standing.
 *
 * The radii were written out here as bare numbers -- 1.5, 3, 8, 11, 15 -- a
 * second copy of the zone table that could drift from `geometry/zones.ts`
 * without either copy noticing. They come from `zoneOf` now, with the shelf
 * band (section 10.2, 8-11 m) as the one line the zone table does not draw
 * because section 3.1 does not draw it either. The cone's half-angle comes
 * from the resolved ruleset for the same reason.
 */

import { signedDelta } from "../geometry/angles";
import { SHELF_RADIUS_M } from "../geometry/constants";
import { DEFAULT_ZONES, zoneOf, type ZoneRadii } from "../geometry/zones";
import { resolveRuleset } from "../engine/ruleset";
import type { FoulType } from "../engine/events";
import type { Role } from "../engine/types";

export const ROLE_WORD: Record<Role, string> = { warden: "Warden", pivot: "pivot", shelf: "shelf shooter", anchor: "anchor", runner: "runner" };

/** Half-width of the arc a commentator calls "the Spout side". */
export const ANCHOR_HALF_ARC_DEG = 45;

export const inferRole = (radiusM: number, bearing: number, heading: number, radii: ZoneRadii = DEFAULT_ZONES, shelfM = SHELF_RADIUS_M): Role => {
	const zone = zoneOf(radiusM, radii);
	if (zone === "collar" || zone === "ring") return "warden";
	if (zone === "cinder") return "pivot";
	if (radiusM <= shelfM) return "shelf";
	if (Math.abs(signedDelta(bearing, heading + 180)) <= ANCHOR_HALF_ARC_DEG) return "anchor";
	return "runner";
};

const ZONE_WORD = { collar: "in the Collar", ring: "in the Ring", cinder: "inside the Cinder", field: "in the Field", verge: "out on the Verge" } as const;

export const zoneWord = (radiusM: number, radii: ZoneRadii = DEFAULT_ZONES, shelfM = SHELF_RADIUS_M): string => {
	const zone = zoneOf(radiusM, radii);
	// The shelf is a band inside the Field, not a zone of its own (10.2).
	if (zone === "field" && radiusM <= shelfM) return "on the shelf";
	return ZONE_WORD[zone];
};

/**
 * The cone's acceptance half-angle, from the resolved ruleset (section 8).
 *
 * This was a bare 36 in the signature. The ruleset derives 36.87 from the
 * Window and Throat geometry, and the difference is not cosmetic: rounding it
 * DOWN, or writing 36 out by hand, calls a shot at 36.5 degrees "outside the
 * cone" when the cone would in fact have accepted it. Taken exactly, the
 * commentary and the aperture agree about where the cone ends.
 */
export const CONE_HALF_ANGLE_DEG = resolveRuleset().limitHalfAngleDeg;
/** Inside this much of the heading the shot is straight down the middle. */
export const DEAD_CENTRE_DEG = 10;

export const edgeWord = (offsetDeg: number, limitDeg = CONE_HALF_ANGLE_DEG): string => {
	const a = Math.abs(offsetDeg);
	if (a > limitDeg) return "outside the cone";
	if (a <= DEAD_CENTRE_DEG) return "dead centre of the cone";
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
