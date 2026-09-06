/**
 * The league table.
 *
 * Standings are a pure fold over completed results so they can never drift
 * from the results that produced them; nothing stores a win count. Gyre has
 * no draws (law 1.4 plays a Sudden Turn and a shootout), so the table is
 * wins and losses. Tiebreakers, in order: wins, head-to-head wins between the
 * tied clubs, points margin, points scored, then club id so the order is total.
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
});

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
	return rows;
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

export const standingsTable = (teamIds: readonly string[], results: readonly CompletedResult[]): StandingRow[] =>
	rankStandings([...foldStandings(teamIds, results).values()], results);
