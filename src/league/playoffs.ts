/**
 * Playoff bracket and series.
 *
 * The regular season produces a ranking; this module turns it into a
 * single-elimination bracket of best-of-N series and advances it one match
 * at a time, so the season engine can play one round's matchday, ingest the
 * results like any other, and ask what is next. The bracket is plain data:
 * re-deriving "who plays whom tomorrow" from it is a pure function, and the
 * higher seed hosts the odd-numbered games of every series.
 */

export interface SeriesState {
	id: string;
	round: number;
	/** Bracket slot within the round, top to bottom. */
	slot: number;
	high: string;
	low: string;
	bestOf: number;
	highWins: number;
	lowWins: number;
	/** Completed result ids, in order. */
	games: string[];
	winner?: string;
}

export interface Bracket {
	season: number;
	/** Seeds in bracket order: seed[0] is the 1 seed. */
	seeds: string[];
	/** Best-of length per round, first round first. */
	bestOf: number[];
	rounds: SeriesState[][];
	champion?: string;
	runnerUp?: string;
}

export interface BracketOptions {
	season: number;
	seeds: readonly string[];
	/** One entry per round; `seeds.length` must be a power of two equal to 2^rounds. */
	bestOf: readonly number[];
}

const seriesId = (season: number, round: number, slot: number): string => `s${season}:po:r${round}:${slot}`;

/** Standard 1v8, 4v5, 2v7, 3v6 ordering for any power of two. */
export const bracketOrder = (n: number): number[] => {
	let order = [0];
	while (order.length < n) {
		const size = order.length * 2;
		const next: number[] = [];
		for (const s of order) next.push(s, size - 1 - s);
		order = next;
	}
	return order;
};

export const createBracket = (opts: BracketOptions): Bracket => {
	const n = opts.seeds.length;
	const rounds = Math.log2(n);
	if (n < 2 || !Number.isInteger(rounds)) throw new Error(`createBracket: ${n} seeds is not a power of two`);
	if (opts.bestOf.length !== rounds) throw new Error(`createBracket: ${rounds} rounds need ${rounds} bestOf entries, got ${opts.bestOf.length}`);
	for (const b of opts.bestOf) if (b % 2 === 0 || b < 1) throw new Error(`createBracket: bestOf must be odd, got ${b}`);
	const order = bracketOrder(n);
	const first: SeriesState[] = [];
	for (let i = 0; i < n; i += 2) {
		const a = order[i]!;
		const b = order[i + 1]!;
		const [hi, lo] = a < b ? [a, b] : [b, a];
		first.push({ id: seriesId(opts.season, 1, i / 2), round: 1, slot: i / 2, high: opts.seeds[hi]!, low: opts.seeds[lo]!, bestOf: opts.bestOf[0]!, highWins: 0, lowWins: 0, games: [] });
	}
	return { season: opts.season, seeds: [...opts.seeds], bestOf: [...opts.bestOf], rounds: [first] };
};

export const seedOf = (b: Bracket, teamId: string): number => b.seeds.indexOf(teamId) + 1;

export interface SeriesGame {
	seriesId: string;
	round: number;
	gameNumber: number;
	home: string;
	away: string;
}

const winsNeeded = (s: SeriesState): number => Math.ceil(s.bestOf / 2);

/** The next game of every unfinished series in the current round. */
export const nextGames = (b: Bracket): SeriesGame[] => {
	if (b.champion) return [];
	const round = b.rounds[b.rounds.length - 1]!;
	const out: SeriesGame[] = [];
	for (const s of round) {
		if (s.winner) continue;
		const gameNumber = s.games.length + 1;
		// Strict alternation: the higher seed hosts games 1, 3, 5, 7 and the lower
		// seed 2, 4, 6. Not the 2-2-1-1-1 of leagues with a travel cost -- Gyre has
		// no home end (TDD 1), so the advantage is the extra hosting, not a block of
		// them, and the alternation gives the higher seed four of seven either way.
		const highHome = gameNumber % 2 === 1;
		out.push({ seriesId: s.id, round: s.round, gameNumber, home: highHome ? s.high : s.low, away: highHome ? s.low : s.high });
	}
	return out;
};

export const currentRound = (b: Bracket): number => b.rounds.length;

export const findSeries = (b: Bracket, seriesId: string): SeriesState | undefined => {
	for (const round of b.rounds) for (const s of round) if (s.id === seriesId) return s;
	return undefined;
};

/** Record one completed game; opens the next round when the current one is done. Mutates and returns `b`. */
export const recordSeriesResult = (b: Bracket, seriesId: string, resultId: string, winnerTeamId: string): Bracket => {
	const s = findSeries(b, seriesId);
	if (!s) throw new Error(`recordSeriesResult: unknown series ${seriesId}`);
	if (s.winner) throw new Error(`recordSeriesResult: series ${seriesId} already decided`);
	if (winnerTeamId !== s.high && winnerTeamId !== s.low) throw new Error(`recordSeriesResult: ${winnerTeamId} is not in ${seriesId}`);
	s.games.push(resultId);
	if (winnerTeamId === s.high) s.highWins += 1;
	else s.lowWins += 1;
	const need = winsNeeded(s);
	if (s.highWins >= need) s.winner = s.high;
	else if (s.lowWins >= need) s.winner = s.low;
	const round = b.rounds[b.rounds.length - 1]!;
	if (round.every((x) => x.winner)) {
		if (round.length === 1) {
			const final = round[0]!;
			b.champion = final.winner!;
			b.runnerUp = final.winner === final.high ? final.low : final.high;
		} else {
			const next: SeriesState[] = [];
			const r = b.rounds.length + 1;
			for (let i = 0; i < round.length; i += 2) {
				const a = round[i]!.winner!;
				const c = round[i + 1]!.winner!;
				const [high, low] = seedOf(b, a) < seedOf(b, c) ? [a, c] : [c, a];
				next.push({ id: seriesId2(b.season, r, i / 2), round: r, slot: i / 2, high, low, bestOf: b.bestOf[r - 1]!, highWins: 0, lowWins: 0, games: [] });
			}
			b.rounds.push(next);
		}
	}
	return b;
};

const seriesId2 = seriesId;

export const isBracketComplete = (b: Bracket): boolean => b.champion !== undefined;

export const roundName = (b: Bracket, round: number): string => {
	const total = Math.log2(b.seeds.length);
	const fromEnd = total - round;
	if (fromEnd === 0) return "Final";
	if (fromEnd === 1) return "Semi-finals";
	if (fromEnd === 2) return "Quarter-finals";
	return `Round ${round}`;
};
