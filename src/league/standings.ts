/**
 * The league table.
 *
 * Standings are a pure fold over completed results so they can never drift
 * from the results that produced them; nothing stores a win count. Gyre has
 * no draws (law 1.4 plays a Sudden Turn and a shootout), so the table is
 * wins and losses. Tiebreakers, in order: wins, head-to-head wins between the
 * tied clubs, points margin, points scored, then club id so the order is total.
 *
 * The row also carries the context a reader needs to judge a record rather
 * than just read it: scoring rates, how far off the pace a club is, what its
 * points say it deserved, and how hard a schedule it has played. The last
 * three are table-relative -- they cannot be known from one club's results
 * alone -- so they are filled in `standingsTable` after the order is settled,
 * and a row built by `emptyRow` carries zeros for them.
 */

export interface CompletedResult {
	fixtureId: string;
	season: number;
	matchday: number;
	home: string;
	away: string;
	homePts: number;
	awayPts: number;
	method: "regulation" | "suddenTurn" | "shootout";
}

export interface StandingRow {
	teamId: string;
	played: number;
	wins: number;
	losses: number;
	/** Wins decided after regulation (Sudden Turn or shootout). */
	extraTimeWins: number;
	pointsFor: number;
	pointsAgainst: number;
	margin: number;
	homeWins: number;
	homeLosses: number;
	awayWins: number;
	awayLosses: number;
	/** Positive = current winning streak length, negative = losing. */
	streak: number;
	last5: ("W" | "L")[];
	winPct: number;
	/** Scoring rates, so clubs with unequal games played are comparable. */
	pointsForPerGame: number;
	pointsAgainstPerGame: number;
	/**
	 * The win percentage the club's points say it deserved (`PYTHAGOREAN_EXPONENT`).
	 * A club far above it has been winning the close ones.
	 */
	pythagoreanWinPct: number;
	/** Games behind the club at the top of the table; 0 for the leader. Table-relative. */
	gamesBehind: number;
	/**
	 * Mean win percentage of the opponents faced, each opponent counted once
	 * per meeting. Table-relative, and it excludes the club's own results from
	 * its opponents' records so a strong club does not read as having played an
	 * easy schedule purely because it beat everyone.
	 */
	strengthOfSchedule: number;
}

export const emptyRow = (teamId: string): StandingRow => ({
	teamId,
	played: 0,
	wins: 0,
	losses: 0,
	extraTimeWins: 0,
	pointsFor: 0,
	pointsAgainst: 0,
	margin: 0,
	homeWins: 0,
	homeLosses: 0,
	awayWins: 0,
	awayLosses: 0,
	streak: 0,
	last5: [],
	winPct: 0,
	pointsForPerGame: 0,
	pointsAgainstPerGame: 0,
	pythagoreanWinPct: 0,
	gamesBehind: 0,
	strengthOfSchedule: 0,
});

/**
 * The Pythagorean exponent for Gyre: 3.00.
 *
 * `pf^k / (pf^k + pa^k)` is not a universal formula -- baseball fits near
 * 1.83, basketball near 14 -- because the right exponent depends on what a
 * point is worth against the spread of scores, and a sport that finishes 15-25
 * has its own. Fitted by `node --run probe:standings` over 240 club-seasons
 * (20 seasons of 12 clubs, quick engine): rmse 0.066 against the win
 * percentages the clubs actually posted, where predicting everyone at .500
 * scores 0.204 and the nearest whole alternatives score 0.084 (k=2) and 0.079
 * (k=4). Regenerate with the probe rather than adjusting it by feel.
 */
export const PYTHAGOREAN_EXPONENT = 3;

export const pythagoreanWinPct = (pointsFor: number, pointsAgainst: number): number => {
	if (pointsFor <= 0 && pointsAgainst <= 0) return 0;
	const f = pointsFor ** PYTHAGOREAN_EXPONENT;
	const a = pointsAgainst ** PYTHAGOREAN_EXPONENT;
	return f / (f + a);
};

const record = (row: StandingRow, won: boolean): void => {
	row.played += 1;
	if (won) {
		row.wins += 1;
		row.streak = row.streak > 0 ? row.streak + 1 : 1;
	} else {
		row.losses += 1;
		row.streak = row.streak < 0 ? row.streak - 1 : -1;
	}
	row.last5.push(won ? "W" : "L");
	if (row.last5.length > 5) row.last5.shift();
	row.winPct = row.wins / row.played;
};

export const foldStandings = (teamIds: readonly string[], results: readonly CompletedResult[]): Map<string, StandingRow> => {
	const rows = new Map<string, StandingRow>();
	for (const id of teamIds) rows.set(id, emptyRow(id));
	const sorted = [...results].sort((a, b) => a.matchday - b.matchday || (a.fixtureId < b.fixtureId ? -1 : 1));
	for (const r of sorted) {
		const h = rows.get(r.home);
		const a = rows.get(r.away);
		if (!h || !a) continue;
		const homeWon = r.homePts > r.awayPts;
		record(h, homeWon);
		record(a, !homeWon);
		if (homeWon) {
			h.homeWins += 1;
			a.awayLosses += 1;
		} else {
			h.homeLosses += 1;
			a.awayWins += 1;
		}
		if (r.method !== "regulation") (homeWon ? h : a).extraTimeWins += 1;
		h.pointsFor += r.homePts;
		h.pointsAgainst += r.awayPts;
		a.pointsFor += r.awayPts;
		a.pointsAgainst += r.homePts;
		h.margin = h.pointsFor - h.pointsAgainst;
		a.margin = a.pointsFor - a.pointsAgainst;
	}
	for (const row of rows.values()) {
		if (row.played === 0) continue;
		row.pointsForPerGame = round2(row.pointsFor / row.played);
		row.pointsAgainstPerGame = round2(row.pointsAgainst / row.played);
		row.pythagoreanWinPct = round3(pythagoreanWinPct(row.pointsFor, row.pointsAgainst));
	}
	return rows;
};

const round2 = (x: number): number => Math.round(x * 100) / 100;
const round3 = (x: number): number => Math.round(x * 1000) / 1000;

/**
 * Games behind the leader: half the sum of the win deficit and the loss
 * surplus, the usual reading, which lets a club with a game in hand sit on a
 * half-game.
 */
export const gamesBehind = (leader: StandingRow, row: StandingRow): number =>
	Math.max(0, Math.round(((leader.wins - row.wins + (row.losses - leader.losses)) / 2) * 10) / 10);

/**
 * Mean win percentage of the opponents a club met, one entry per meeting.
 *
 * Each opponent's record is taken WITHOUT the matches against this club. A
 * club that beat everybody would otherwise depress the records of exactly the
 * teams it played and read as having had an easy season, which inverts what
 * the number is for.
 *
 * With no comparable opponent left -- every opponent has played this club and
 * nobody else -- the answer is .500, the neutral reading, not 0: zero would
 * say the club played a schedule of no-hopers, which is a claim the evidence
 * does not support.
 */
export const strengthOfSchedule = (teamId: string, rows: ReadonlyMap<string, StandingRow>, results: readonly CompletedResult[]): number => {
	const opponents: number[] = [];
	for (const r of results) {
		const isHome = r.home === teamId;
		if (!isHome && r.away !== teamId) continue;
		const oppId = isHome ? r.away : r.home;
		const opp = rows.get(oppId);
		if (!opp) continue;
		let wins = opp.wins;
		let played = opp.played;
		for (const x of results) {
			const meeting = (x.home === teamId && x.away === oppId) || (x.away === teamId && x.home === oppId);
			if (!meeting) continue;
			played -= 1;
			const oppWon = x.home === oppId ? x.homePts > x.awayPts : x.awayPts > x.homePts;
			if (oppWon) wins -= 1;
		}
		if (played > 0) opponents.push(wins / played);
	}
	if (opponents.length === 0) return 0.5;
	return round3(opponents.reduce((a, b) => a + b, 0) / opponents.length);
};

const headToHeadWins = (results: readonly CompletedResult[], teamId: string, among: ReadonlySet<string>): number => {
	let w = 0;
	for (const r of results) {
		if (!among.has(r.home) || !among.has(r.away)) continue;
		const winner = r.homePts > r.awayPts ? r.home : r.away;
		if (winner === teamId) w += 1;
	}
	return w;
};

/**
 * Total order over rows; `results` feeds the head-to-head step.
 *
 * The table is ordered by WIN PERCENTAGE, and head-to-head separates clubs
 * that are level on it. The first draft bucketed on raw wins and only compared
 * `winPct` inside a bucket, which meant `winPct` could never reorder two clubs
 * with different win counts: with unequal games played -- an odd club count
 * gives byes, and any mid-season read is unequal -- a 4-0 club (1.000) ranked
 * below a 5-3 one (.625). At the end of a full round robin the two orders
 * agree, which is why the seeding and the draft order never showed it.
 */
export const rankStandings = (rows: readonly StandingRow[], results: readonly CompletedResult[]): StandingRow[] => {
	const sorted = [...rows].sort((a, b) => b.winPct - a.winPct || (a.teamId < b.teamId ? -1 : 1));
	const out: StandingRow[] = [];
	for (let i = 0; i < sorted.length; ) {
		let j = i;
		while (j < sorted.length && sorted[j]!.winPct === sorted[i]!.winPct) j += 1;
		const group = sorted.slice(i, j);
		const among = new Set(group.map((g) => g.teamId));
		const h2h = new Map(group.map((g) => [g.teamId, headToHeadWins(results, g.teamId, among)]));
		group.sort(
			(a, b) =>
				h2h.get(b.teamId)! - h2h.get(a.teamId)! ||
				b.wins - a.wins ||
				b.margin - a.margin ||
				b.pointsFor - a.pointsFor ||
				(a.teamId < b.teamId ? -1 : 1),
		);
		out.push(...group);
		i = j;
	}
	return out;
};

export const standingsTable = (teamIds: readonly string[], results: readonly CompletedResult[]): StandingRow[] => {
	const rows = foldStandings(teamIds, results);
	const table = rankStandings([...rows.values()], results);
	const leader = table[0];
	for (const row of table) {
		if (leader) row.gamesBehind = gamesBehind(leader, row);
		row.strengthOfSchedule = strengthOfSchedule(row.teamId, rows, results);
	}
	return table;
};
