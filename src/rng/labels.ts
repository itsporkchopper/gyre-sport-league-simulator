/**
 * Fork-label catalogue.
 *
 * Every `Rng.fork(label)` in the codebase goes through one of these builders
 * so the label grammar lives in one place. Labels key on IDS, never on
 * positional indices: adding a match to a night or a draw to a subsystem must
 * never shift a sibling's stream. The match loop itself draws sequentially
 * from the `match:` stream; everything that can be switched on or off draws
 * from its own fork so enabling it cannot reshuffle the physics.
 */

export const labels = {
	/** The single stream handed to `MatchEngine.simulate`. */
	match: (matchId: string): string => `match:${matchId}`,
	/** In-match injury placeholder layer (presence-gated). */
	injury: (matchId: string): string => `injury:${matchId}`,
	/** Shootout Still Shots after a level Sudden Turn (TDD 7.1 law 1.4). */
	shootout: (matchId: string): string => `shootout:${matchId}`,
	/** Tactics: play selection at a possession start. */
	play: (teamId: string, possessionIndex: number): string => `play:${teamId}:${possessionIndex}`,
	/** Tactics: defence set at a possession start, keyed on the defending side's own counter. */
	defence: (teamId: string, callIndex: number): string => `defence:${teamId}:${callIndex}`,
	/** Tactics: pre-match plan (noisy scouting). */
	plan: (teamId: string): string => `plan:${teamId}`,
	/** Tactics: between-Turn adjustment. */
	adjust: (teamId: string, turn: number): string => `adjust:${teamId}:${turn}`,
	/** Substitution botch roll. */
	sub: (teamId: string, n: number): string => `sub:${teamId}:${n}`,
	/** Band-switch botch roll. */
	band: (teamId: string, n: number): string => `band:${teamId}:${n}`,
	/** Night form (presence-gated). */
	form: (matchId: string, teamId: string): string => `form:${matchId}:${teamId}`,
	/** Generator. */
	genTeam: (teamId: string): string => `gen:team:${teamId}`,
	genPlayer: (playerId: string): string => `gen:player:${playerId}`,
	genCoach: (coachId: string): string => `gen:coach:${coachId}`,
	genFrontOffice: (teamId: string): string => `gen:front:${teamId}`,
	/** Calibration / demo loops. */
	night: (seed: string, i: number): string => `night:${seed}:${i}`,
	pair: (seed: string, i: number): string => `pair:${seed}:${i}`,
	probe: (attr: string, g: number): string => `probe:${attr}:${g}`,
	/** League layer. The master league state never advances; every effect forks from `season`. */
	leagueGen: (seed: string): string => `league:gen:${seed}`,
	season: (season: number): string => `y${season}`,
	schedule: (season: number): string => `schedule:${season}`,
	leagueInjury: (fixtureId: string): string => `league:injury:${fixtureId}`,
	trades: (season: number, matchday: number): string => `trades:${season}:m${matchday}`,
	retire: (season: number, playerId: string): string => `retire:${season}:${playerId}`,
	growth: (playerId: string): string => `growth:${playerId}`,
	draftQuality: (playerId: string): string => `draft:quality:${playerId}`,
	lottery: (season: number): string => `lottery:${season}`,
	draftPick: (season: number, teamId: string, round: number): string => `draft:${season}:${teamId}:r${round}`,
	resign: (season: number, playerId: string): string => `resign:${season}:${playerId}`,
	fa: (season: number, round: number, playerId: string): string => `fa:${season}:r${round}:${playerId}`,
	develop: (season: number, playerId: string): string => `dev:${season}:${playerId}`,
	initialContract: (playerId: string): string => `contract:init:${playerId}`,
} as const;
