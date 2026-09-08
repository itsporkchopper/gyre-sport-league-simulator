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
	/** Tactics: the play re-called after the Window passed the formation without a shot (the n-th window). */
	playRecall: (teamId: string, possessionIndex: number, window: number): string => `play:${teamId}:${possessionIndex}:w${window}`,
	/** Tactics: defence set at a possession start, keyed on the defending side's own counter. */
	defence: (teamId: string, callIndex: number): string => `defence:${teamId}:${callIndex}`,
	/** Tactics: pre-match plan (noisy scouting). */
	plan: (teamId: string): string => `plan:${teamId}`,
	/** Tactics: between-Turn adjustment. */
	adjust: (teamId: string, turn: number): string => `adjust:${teamId}:${turn}`,
	/** Tactics: the n-th in-Turn reaction at a dead ball or after a run. */
	react: (teamId: string, turn: number, n: number): string => `adjust:${teamId}:${turn}:r${n}`,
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
	/** The shape of a whole class: how strong it is and which role it is short of. */
	draftClass: (season: number): string => `draft:class:${season}`,
	/** Which mold a prospect is cut from, drawn against the class's role mix. */
	draftMold: (playerId: string): string => `draft:mold:${playerId}`,
	/**
	 * A club's private board for a draft. Keyed on the club and the draft, NOT
	 * on the slot, so a club's read of a prospect is the same at pick 1 and pick
	 * 40 and does not change as the board empties around it.
	 *
	 * This replaced a per-slot label keyed on the club whose pick it ORIGINALLY
	 * was. That key existed because keying on the HOLDER collided the moment
	 * picks became tradable -- a club holding two picks in one round forked the
	 * same stream twice and made both selections with identical scouting noise.
	 * A board keyed on the holder alone has no such collision: two picks in one
	 * round read the same board, which is the point of a board.
	 */
	draftBoard: (season: number, teamId: string): string => `draft:board:${season}:${teamId}`,
	/** One prospect's entry on a club's board; forked from `draftBoard`. */
	prospect: (playerId: string): string => `prospect:${playerId}`,
	lottery: (season: number): string => `lottery:${season}`,
	resign: (season: number, playerId: string): string => `resign:${season}:${playerId}`,
	fa: (season: number, round: number, playerId: string): string => `fa:${season}:r${round}:${playerId}`,
	develop: (season: number, playerId: string): string => `dev:${season}:${playerId}`,
	coachAge: (coachId: string): string => `coach:age:${coachId}`,
	coachRetire: (season: number, coachId: string): string => `coach:retire:${season}:${coachId}`,
	/** A coach's offseason lesson from the season's plays. */
	learn: (season: number, coachId: string): string => `learn:${season}:${coachId}`,
	initialContract: (playerId: string): string => `contract:init:${playerId}`,
} as const;
