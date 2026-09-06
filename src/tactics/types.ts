/**
 * Human-facing tactics controls that travel through the frozen seam.
 *
 * `TacticsOverride` is what a coach (or a league layer) can set; every field
 * maps onto fields the sim actually reads (see coachProfile.ts). `TacticsConfig`
 * switches the presence-gated intelligence layers on; absent means the
 * baseline AI runs and every fork those layers would draw from is untouched.
 */

import type { GamePlanOverride } from "./gamePlan";

export type FormationId = "sweep" | "doubleShelf" | "highPivot" | "wideSweep";

export interface TacticsOverride {
	tempo?: "slow" | "balanced" | "fast";
	shots?: "ones" | "balanced" | "twos";
	formation?: FormationId;
	defence?: "axis" | "shadeLead" | "press";
	spoutPress?: "never" | "situational" | "always";
	bandSwitch?: "never" | "loadOnly" | "eager";
	subs?: "tight" | "balanced" | "deep";
	sixDrop?: "S2" | "R";
	closingSeven?: string[];
	/** Clutch lineups by game state; `closingSeven` wins when set. */
	closingLeading?: string[];
	closingTrailing?: string[];
	stillShotOrder?: string[];
	/** Pinned parts of the game plan (gamePlan.ts); an empty object is inert. */
	plan?: GamePlanOverride;
}

export interface TacticsConfig {
	/** Rolling in-match memory of tendencies; bandits over own plays. */
	intel?: true;
	/** Per-match form draw, re-centred to the team mean. */
	nightForm?: true;
	/** Pre-match scouting plan and between-Turn adjustments. */
	adaptive?: true;
}
