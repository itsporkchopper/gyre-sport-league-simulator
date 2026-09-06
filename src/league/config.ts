/**
 * League configuration.
 *
 * Before this module the competition shape was implicit in whichever demo
 * built the fixtures. `LeagueConfig` names every choice a league makes and
 * `resolveLeagueConfig` fills the defaults so that an absent config and an
 * empty one produce byte-identical leagues (the presence-gate discipline the
 * engine seam already follows).
 */

import {
	BOX_SCORE_SEASONS_KEPT,
	CAP_FLOOR,
	CONTRACT_MAX,
	CONTRACT_MIN,
	DEFAULT_BEST_OF,
	DEFAULT_PLAYOFF_TEAMS,
	DEFAULT_ROUNDS_PER_OPPONENT,
	DEFAULT_TEAMS,
	DRAFT_CLASS_PER_TEAM,
	DRAFT_ROUNDS,
	EVENT_WINDOW_DEFAULT,
	INITIAL_ROSTER,
	ROSTER_MAX,
	ROSTER_MIN,
	SALARY_CAP,
	TRADE_CADENCE_MATCHDAYS,
	TRADE_DEADLINE_SHARE,
} from "./constants";

export interface LeagueConfig {
	teams: number;
	roundsPerOpponent: number;
	/** Power of two, at most `teams`. */
	playoffTeams: number;
	/** One odd entry per playoff round, first round first. */
	bestOf: number[];
	rosterMin: number;
	rosterMax: number;
	initialRoster: number;
	salaryCap: number;
	capFloor: number;
	contractMin: number;
	contractMax: number;
	draftRounds: number;
	draftClassSize: number;
	/** Last matchday on which trades may be made. */
	tradeDeadlineMatchday: number;
	tradeCadence: number;
	cpuTrades: boolean;
	/** Human fixtures whose events are retained. */
	eventWindow: number;
	boxScoreSeasonsKept: number;
	validateInvariants: boolean;
	/** Switch on the engine's intel, adaptive and night-form layers for every league fixture. */
	matchIntelligence: boolean;
	/** Absent means every club is CPU-run and nothing ever pends. */
	humanTeamId?: string;
}

export type LeagueConfigInput = Partial<LeagueConfig>;

export const regularMatchdaysOf = (teams: number, roundsPerOpponent: number): number =>
	(teams % 2 === 0 ? teams - 1 : teams) * roundsPerOpponent;

export const resolveLeagueConfig = (input?: LeagueConfigInput): LeagueConfig => {
	const teams = input?.teams ?? DEFAULT_TEAMS;
	const roundsPerOpponent = input?.roundsPerOpponent ?? DEFAULT_ROUNDS_PER_OPPONENT;
	const playoffTeams = input?.playoffTeams ?? Math.min(DEFAULT_PLAYOFF_TEAMS, largestPowerOfTwoAtMost(teams));
	const rounds = Math.log2(playoffTeams);
	if (teams < 2) throw new Error(`LeagueConfig: teams must be at least 2, got ${teams}`);
	if (!Number.isInteger(rounds) || playoffTeams < 2) throw new Error(`LeagueConfig: playoffTeams must be a power of two >= 2, got ${playoffTeams}`);
	if (playoffTeams > teams) throw new Error(`LeagueConfig: playoffTeams ${playoffTeams} exceeds teams ${teams}`);
	const bestOf = input?.bestOf ?? defaultBestOf(rounds);
	if (bestOf.length !== rounds) throw new Error(`LeagueConfig: ${rounds} playoff rounds need ${rounds} bestOf entries, got ${bestOf.length}`);
	const matchdays = regularMatchdaysOf(teams, roundsPerOpponent);
	const config: LeagueConfig = {
		teams,
		roundsPerOpponent,
		playoffTeams,
		bestOf: [...bestOf],
		rosterMin: input?.rosterMin ?? ROSTER_MIN,
		rosterMax: input?.rosterMax ?? ROSTER_MAX,
		initialRoster: input?.initialRoster ?? INITIAL_ROSTER,
		salaryCap: input?.salaryCap ?? SALARY_CAP,
		capFloor: input?.capFloor ?? CAP_FLOOR,
		contractMin: input?.contractMin ?? CONTRACT_MIN,
		contractMax: input?.contractMax ?? CONTRACT_MAX,
		draftRounds: input?.draftRounds ?? DRAFT_ROUNDS,
		draftClassSize: input?.draftClassSize ?? teams * DRAFT_CLASS_PER_TEAM,
		tradeDeadlineMatchday: input?.tradeDeadlineMatchday ?? Math.round(TRADE_DEADLINE_SHARE * matchdays),
		tradeCadence: input?.tradeCadence ?? TRADE_CADENCE_MATCHDAYS,
		cpuTrades: input?.cpuTrades ?? true,
		eventWindow: input?.eventWindow ?? EVENT_WINDOW_DEFAULT,
		boxScoreSeasonsKept: input?.boxScoreSeasonsKept ?? BOX_SCORE_SEASONS_KEPT,
		validateInvariants: input?.validateInvariants ?? true,
		matchIntelligence: input?.matchIntelligence ?? true,
	};
	if (config.rosterMin < 7) throw new Error(`LeagueConfig: rosterMin must be at least 7, got ${config.rosterMin}`);
	if (config.rosterMax < config.rosterMin) throw new Error("LeagueConfig: rosterMax below rosterMin");
	if (config.initialRoster < config.rosterMin || config.initialRoster > config.rosterMax) throw new Error("LeagueConfig: initialRoster outside the roster band");
	if (config.draftClassSize < config.draftRounds * teams) throw new Error("LeagueConfig: draftClassSize smaller than the number of picks");
	// The economy was the one shape nothing checked, though every other one is
	// checked here. A floor above the cap asks clubs to spend past a limit they
	// may not pass, and free agency's backfill loop only stops because of its own
	// guard counter; a minimum above the maximum inverts the whole ask curve.
	if (config.capFloor > config.salaryCap) throw new Error(`LeagueConfig: capFloor ${config.capFloor} is above salaryCap ${config.salaryCap}`);
	if (config.contractMin > config.contractMax) throw new Error(`LeagueConfig: contractMin ${config.contractMin} is above contractMax ${config.contractMax}`);
	// A salaryCap above HARD_PAYROLL_MAX is NOT an error: it is how you switch the
	// soft cap off and leave only the hard ceiling binding, which is what the
	// trade tests want.
	// "One ODD entry per playoff round": an even series has no last game.
	const even = config.bestOf.filter((b) => b % 2 === 0 || b < 1);
	if (even.length > 0) throw new Error(`LeagueConfig: every bestOf entry must be an odd number of games, got ${config.bestOf.join(", ")}`);
	if (input?.humanTeamId !== undefined) config.humanTeamId = input.humanTeamId;
	return config;
};

const largestPowerOfTwoAtMost = (n: number): number => {
	let p = 1;
	while (p * 2 <= n) p *= 2;
	return Math.max(2, p);
};

/** The default ladder ends in a seven and shortens by two each earlier round, never below three. */
const defaultBestOf = (rounds: number): number[] => {
	if (rounds <= DEFAULT_BEST_OF.length) return DEFAULT_BEST_OF.slice(DEFAULT_BEST_OF.length - rounds);
	return [...Array.from({ length: rounds - DEFAULT_BEST_OF.length }, () => DEFAULT_BEST_OF[0]!), ...DEFAULT_BEST_OF];
};
