/**
 * Concentric zones, TDD section 3.1.
 *
 * Line widths are measured inward: a player with a foot ON the 8.00 m line is
 * inside the Cinder, so each zone is a half-open interval closed at its outer
 * radius. A ruleset may move the Cinder line (section 14), so the radii are
 * parameters with the Rev 1.0 values as defaults.
 */

import { CINDER_RADIUS_M, COLLAR_RADIUS_M, RING_RADIUS_M, VERGE_RADIUS_M } from "./constants";

export type Zone = "collar" | "ring" | "cinder" | "field" | "verge";

export const ZONES: readonly Zone[] = ["collar", "ring", "cinder", "field", "verge"];

export interface ZoneRadii {
	collarM: number;
	ringM: number;
	cinderM: number;
	vergeM: number;
}

export const DEFAULT_ZONES: ZoneRadii = {
	collarM: COLLAR_RADIUS_M,
	ringM: RING_RADIUS_M,
	cinderM: CINDER_RADIUS_M,
	vergeM: VERGE_RADIUS_M,
};

export const zoneOf = (r: number, radii: ZoneRadii = DEFAULT_ZONES): Zone => {
	if (r <= radii.collarM) return "collar";
	if (r <= radii.ringM) return "ring";
	if (r <= radii.cinderM) return "cinder";
	if (r <= radii.vergeM) return "field";
	return "verge";
};

/** Inside the Cinder for occupancy and one-point scoring (laws 4.2, 6.3). */
export const isInsideCinder = (r: number, radii: ZoneRadii = DEFAULT_ZONES): boolean => r <= radii.cinderM;

export const isInRing = (r: number, radii: ZoneRadii = DEFAULT_ZONES): boolean => r > radii.collarM && r <= radii.ringM;

export const emptyZoneSeconds = (): Record<Zone, number> => ({ collar: 0, ring: 0, cinder: 0, field: 0, verge: 0 });
