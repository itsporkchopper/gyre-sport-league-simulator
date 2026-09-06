/**
 * The season's phase pipeline.
 *
 * A season is a fixed sequence of phases and the conductor only ever moves
 * forward through it, wrapping to the next preseason with the season number
 * incremented. Nothing before this module named that order, so the driver
 * and the effects would each have had their own copy.
 */

export const LEAGUE_PHASE_ORDER = [
	"preseason",
	"regularSeason",
	"playoffs",
	"awards",
	"draftLottery",
	"draft",
	"resign",
	"freeAgency",
	"development",
	"offseason",
] as const;

export type LeaguePhase = (typeof LEAGUE_PHASE_ORDER)[number];

export const PHASE_LABEL: Record<LeaguePhase, string> = {
	preseason: "Preseason",
	regularSeason: "Regular season",
	playoffs: "Playoffs",
	awards: "Awards",
	draftLottery: "Draft lottery",
	draft: "Draft",
	resign: "Re-signing",
	freeAgency: "Free agency",
	development: "Development",
	offseason: "Off-season",
};

/** Phases in which matches are played and `advanceMatchday` is legal. */
export const MATCH_PHASES: readonly LeaguePhase[] = ["regularSeason", "playoffs"];

export const phaseIndex = (p: LeaguePhase): number => LEAGUE_PHASE_ORDER.indexOf(p);

/** The phase after `p`; `offseason` wraps to `preseason`. */
export const nextPhase = (p: LeaguePhase): LeaguePhase => LEAGUE_PHASE_ORDER[(phaseIndex(p) + 1) % LEAGUE_PHASE_ORDER.length]!;

export const isMatchPhase = (p: LeaguePhase): boolean => MATCH_PHASES.includes(p);
