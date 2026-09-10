/**
 * The read model.
 *
 * An agent reads this every turn, so it is built to be small and
 * decision-oriented: your club with availability and contracts, the pending
 * decision with its choice set, the table, what is next, what just happened,
 * leaders, the market and the legal actions with their shapes. Realized
 * stats come only from the folded boxes and are `null` before anyone has
 * played; ratings are labelled as ratings. Deep detail (a player, a box, a
 * play-by-play) is pull-only through the reads at the bottom.
 */

import { GYRE_ATTRIBUTE_KEYS } from "../../attributes/derive";
import { renderPlayByPlay } from "../../pbp/render";
import { SLOT_IDS, SLOT_ROLE, type Role, type SlotId } from "../../team/types";
import { coachOf } from "../coaches";
import { pickOwner } from "../draft";
import { postureOf } from "../frontOffice";
import { previewGamePlan } from "./plan";
import type { MatchBox } from "../types";
import type { TacticalLine } from "./types";
import { evaluateTrade, tradeSeasonsOpen } from "../trades";
import type { Role as RenderRole } from "../../engine/types";
import { attrsOfPlayer } from "../../team/generate";
import { roleFits } from "../../team/roles";
import { PHASE_LABEL } from "../phases";
import { capSpace, contractSeasonOf, payroll } from "../contracts";
import { legalActions as leagueLegalActions } from "../guards";
import { boxScore as boxOf, draftBoard, freeAgentPool, rosterView, standings as standingsOf, teamOf, upcomingFor, recentFor } from "../queries";
import { regularSeasonComplete } from "../effects/regularSeason";
import { coachReputation } from "../coaches";
import { COMPACT_LEADER_KEYS, leaderRound, leaderValue, OBSERVED_LEADER_KEYS } from "../leaders";
import { LEADER_KEYS, type DraftPick, type FrontOffice, type LeaderKey, type LeagueCoach, type LeagueState, type PlayerTotals } from "../types";
import { bestRole, contractAsk, playerValue, yearsLeft } from "../value";
import { playerName } from "../support";
import { HINTS } from "./hints";
import type {
	BoxLine,
	BoxScoreView,
	GameActionType,
	ObsClock,
	ObsFixture,
	ObsFreeAgent,
	ObsLeader,
	ObsLegalAction,
	ObsPending,
	ObsProspect,
	ObsResult,
	ObsRosterMember,
	ObsSeasonLine,
	ObsStandingRow,
	ObsYou,
	Observation,
	ObserveOptions,
	PlayByPlayView,
	PlayerDetail,
	SaveInfo,
	ObsCoach,
	ObsFrontOffice,
	ObsOffer,
} from "./types";

const DEFAULT_TOP = { roster: 16, leaders: 5, freeAgents: 10, prospects: 12, recent: 5, upcoming: 3, news: 8 } as const;
const idOrder = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const r1 = (x: number): number => Math.round(x * 10) / 10;

export const seasonLineOf = (t: PlayerTotals | undefined): ObsSeasonLine | null =>
	t
		? {
				gp: t.gp,
				minutes: Math.round(t.secondsPlayed / 60),
				points: t.points,
				scores1: t.scores1,
				scores2: t.scores2,
				assists: t.assists,
				intercepts: t.intercepts,
				strips: t.strips,
				blocks: t.blocks,
				turnovers: t.turnovers,
				foulsMajor: t.foulsMajor,
				plusMinus: t.plusMinus,
			}
		: null;

export const clockOf = (state: LeagueState): ObsClock => {
	const clock: ObsClock = {
		season: state.season,
		phase: state.phase.phase,
		phaseLabel: PHASE_LABEL[state.phase.phase],
		regularSeasonComplete: regularSeasonComplete(state),
		autoMode: state.autoMode === true,
	};
	if (state.active) {
		clock.matchday = state.active.matchday;
		clock.regularMatchdays = state.active.regularMatchdays;
	}
	if (state.config.humanTeamId) clock.humanTeamId = state.config.humanTeamId;
	if (state.pending) clock.pendingKind = state.pending.kind;
	return clock;
};

export const legalActionsOf = (state: LeagueState): ObsLegalAction[] => {
	const types: GameActionType[] = [];
	const human = state.config.humanTeamId;
	if (!state.pending) types.push("setHumanTeam");
	const pending = state.pending;
	for (const a of leagueLegalActions(state)) {
		switch (a) {
			case "lineup":
				types.push("setLineup", "clearLineup");
				break;
			case "tactics":
				types.push("setTactics");
				break;
			case "waive":
				types.push("waive");
				break;
			case "sign":
				types.push("signFreeAgent");
				break;
			case "trade":
				types.push("evalTrade", "executeTrade");
				break;
			case "draftPick":
				if (pending?.kind === "draftPick") types.push("draftPick");
				break;
			case "resign":
				if (pending?.kind === "resign") types.push("resignDecision");
				break;
			case "faOffers":
				if (pending?.kind === "freeAgency") types.push("submitFaOffers", "skipFreeAgency");
				break;
			case "hire":
				if (human && (state.coachPool ?? []).length > 0) types.push("hireCoach");
				break;
			default:
				break;
		}
	}
	if (pending?.kind === "rosterLimit") {
		if (!types.includes("waive")) types.push("waive");
		if (!types.includes("signFreeAgent")) types.push("signFreeAgent");
	}
	if (human && types.includes("executeTrade") && (state.tradeOffers ?? []).length > 0) types.push("respondTradeOffer");
	if (human) types.push("setAutoMode");
	// `setMatchPhysics` is deliberately NOT listed. `legalActions` is the menu of moves
	// in the competition, read on every turn by an agent paying for every byte of it,
	// and the physics are a league setting you touch once rather than a matchday
	// decision -- the same reasoning that keeps the commissioner's `editPlayer` out of
	// `GameAction`. It stays callable through `act` and documented in `HINTS`, so
	// `gm help setMatchPhysics` still describes it; it just does not bill every
	// observation 396 bytes for a knob nobody sets twice.
	return types.map((type) => ({ type, ...HINTS[type] }));
};

const coachStyle = (c: LeagueCoach): string => {
	const words: string[] = [];
	words.push(c.tempo >= 0.65 ? "fast" : c.tempo <= 0.35 ? "patient" : "measured");
	if (c.twoPoint >= 0.65) words.push("shoots twos");
	else if (c.twoPoint <= 0.35) words.push("works inside");
	if (c.press >= 0.65) words.push("presses the Spout");
	if (c.axis >= 0.65) words.push("owns the axis");
	else if (c.axis <= 0.35) words.push("shades the lead");
	if (c.rotation >= 0.65) words.push("rotates deep");
	else if (c.rotation <= 0.35) words.push("rides the seven");
	if (c.risk >= 0.65) words.push("gambles");
	else if (c.risk <= 0.35) words.push("plays safe");
	return words.join(", ");
};

export const coachViewOf = (state: LeagueState, c: LeagueCoach, compact = false): ObsCoach => {
	const out: ObsCoach = { id: c.id, name: c.name, style: coachStyle(c) };
	if (!compact) Object.assign(out, { adaptability: c.adaptability, scouting: c.scouting, imprint: c.imprint, favoured: c.favoured });
	// A GM hiring from the pool could read a candidate's dials but not his age
	// and not whether he had ever won anything, which are the first two things
	// anyone asks about a coach.
	if (c.age !== undefined) out.age = c.age;
	if (c.record.length > 0) {
		out.seasons = c.record.length;
		out.reputation = r2(coachReputation(c, state.active?.regularMatchdays ?? 0));
	}
	if (c.teamId) {
		out.tenure = Math.max(0, state.season - c.hired + 1);
		if (!compact) out.record = c.record.map((r) => ({ ...r }));
	}
	return out;
};

const r2 = (x: number): number => Math.round(x * 100) / 100;

export const frontOfficeViewOf = (fo: FrontOffice, compact = false): ObsFrontOffice => ({
	window: fo.window,
	windowSince: fo.windowSince,
	posture: postureOf(fo),
	...(compact ? {} : { leans: { ambition: fo.ambition, risk: fo.risk, youth: fo.youth, loyalty: fo.loyalty, scouting: fo.scouting, spend: fo.spend } }),
});

export const picksOf = (state: LeagueState, teamId: string): DraftPick[] => {
	const [lo, hi] = tradeSeasonsOpen(state);
	const out: DraftPick[] = [];
	for (let season = lo; season <= hi; season++) {
		for (let round = 1; round <= state.config.draftRounds; round++) {
			for (const original of state.teamIds) if (pickOwner(state, season, round, original) === teamId) out.push({ season, round, original });
		}
	}
	return out;
};

export const offersOf = (state: LeagueState): ObsOffer[] => {
	const human = state.config.humanTeamId;
	if (!human) return [];
	return (state.tradeOffers ?? []).map((o) => {
		const ev = evaluateTrade(state, { from: o.from, to: human, give: o.give, receive: o.receive, givePicks: o.givePicks, receivePicks: o.receivePicks });
		return {
			id: o.id,
			from: o.from,
			fromName: state.teams[o.from]?.name ?? o.from,
			give: o.give.map((id) => ({ id, name: playerName(state, id) })),
			givePicks: o.givePicks.map((p) => ({ ...p })),
			receive: o.receive.map((id) => ({ id, name: playerName(state, id) })),
			receivePicks: o.receivePicks.map((p) => ({ ...p })),
			expiresMatchday: o.expiresMatchday,
			rationale: o.rationale,
			yourDelta: ev.toDelta,
		};
	});
};

export const coachPoolOf = (state: LeagueState): ObsCoach[] =>
	(state.coachPool ?? [])
		.map((id) => state.coaches?.[id])
		.filter((c): c is LeagueCoach => !!c && !c.teamId)
		.map((c) => coachViewOf(state, c));

const pick = <T extends object>(obj: T, fields: string[] | undefined): T => {
	if (!fields) return obj;
	const out: Record<string, unknown> = {};
	for (const k of fields) if (k in obj) out[k] = (obj as Record<string, unknown>)[k];
	return out as T;
};

export const rosterOf = (state: LeagueState, teamId: string, opts: ObserveOptions): ObsRosterMember[] => {
	const top = opts.top?.roster ?? DEFAULT_TOP.roster;
	return rosterView(state, teamId)
		.slice(0, top)
		.map((m) => {
			const out: ObsRosterMember = {
				id: m.playerId,
				name: m.name,
				age: m.age,
				role: m.role,
				slot: m.slot,
				ovr: Math.round(Math.max(...Object.values(m.fits))),
				contract: m.contract ? { amount: m.contract.amount, yearsLeft: m.contract.yearsLeft } : null,
			};
			if (!opts.compact) {
				out.fits = m.fits;
				out.season = seasonLineOf(state.active?.playerTotals[m.playerId]);
			}
			if (m.reason) out.unavailable = m.reason;
			return pick(out, opts.fields?.roster);
		});
};

export const youOf = (state: LeagueState, teamId: string, opts: ObserveOptions): ObsYou | null => {
	const team = state.teams[teamId];
	if (!team) return null;
	const table = standingsOf(state);
	const rank = table.findIndex((r) => r.teamId === teamId);
	const row = table[rank];
	const t = team.roster.length >= 7 ? teamOf(state, teamId) : null;
	const capSeason = contractSeasonOf(state);
	const you: ObsYou = {
		teamId,
		name: team.name,
		abbrev: team.abbrev,
		record: { wins: row?.wins ?? 0, losses: row?.losses ?? 0, rank: rank + 1 },
		// The books the human is shown are the books `canSign` enforces: in the
		// off-season phases that is next season, not the one just finished.
		payroll: { payroll: payroll(state, teamId, capSeason), cap: state.config.salaryCap, space: r1(capSpace(state, teamId, capSeason)), floor: state.config.capFloor },
		rosterBand: { min: state.config.rosterMin, max: state.config.rosterMax, size: team.roster.length },
		roster: rosterOf(state, teamId, opts),
		lineup: team.lineup ? { slots: { ...team.lineup.slots }, bench: [...team.lineup.bench], pinned: true } : { slots: { ...t?.depthChart.starters.slots }, bench: t?.depthChart.bench.slice(0, 5) ?? [], pinned: false },
	};
	if (team.tactics) you.tactics = team.tactics;
	const coach = coachOf(state, teamId);
	// Identity is stable across turns: a compact observation leaves it to the full read.
	if (!opts.compact) {
		if (coach) you.coach = coachViewOf(state, coach);
		if (team.frontOffice) you.frontOffice = frontOfficeViewOf(team.frontOffice);
		you.picks = picksOf(state, teamId);
	}
	return you;
};

export const prospectsOf = (state: LeagueState, n: number, fields?: string[]): ObsProspect[] =>
	draftBoard(state)
		.slice(0, n)
		.map((p) => pick({ id: p.playerId, name: p.name, age: p.age, role: p.role, value: p.value, archetype: p.archetype }, fields));

export const freeAgentsOf = (state: LeagueState, n: number, fields?: string[]): ObsFreeAgent[] =>
	freeAgentPool(state, n).map((f) => pick({ id: f.playerId, name: f.name, age: f.age, role: f.role, value: f.value, ask: f.ask }, fields));

export const pendingOf = (state: LeagueState, opts: ObserveOptions): ObsPending | null => {
	const p = state.pending;
	if (!p) return null;
	switch (p.kind) {
		case "draftPick": {
			const board = draftBoard(state);
			return { kind: "draftPick", round: p.round, pick: p.pick, overall: p.overall, board: prospectsOf(state, opts.top?.prospects ?? DEFAULT_TOP.prospects, opts.fields?.prospects), boardSize: board.length, clear: "draftPick" };
		}
		case "resign": {
			const pl = state.players[p.playerId]!;
			const attrs = attrsOfPlayer(pl);
			return { kind: "resign", playerId: p.playerId, name: pl.name, age: pl.age, role: bestRole(attrs), value: r1(playerValue(pl)), ask: { amount: p.ask.amount, years: p.ask.endSeason - p.ask.startSeason + 1 }, remaining: p.remaining, clear: "resignDecision" };
		}
		case "freeAgency": {
			const pool = freeAgentPool(state);
			return {
				kind: "freeAgency",
				round: p.round,
				rounds: p.rounds,
				capSpace: r1(capSpace(state, p.teamId, p.season)),
				rosterRoom: state.config.rosterMax - state.teams[p.teamId]!.roster.length,
				pool: freeAgentsOf(state, opts.top?.freeAgents ?? DEFAULT_TOP.freeAgents, opts.fields?.freeAgents),
				poolSize: pool.length,
				clear: "submitFaOffers | skipFreeAgency",
			};
		}
		case "rosterLimit":
			return { kind: "rosterLimit", size: p.size, min: state.config.rosterMin, max: state.config.rosterMax, breach: p.breach, clear: "waive | signFreeAgent" };
	}
};

/**
 * What a standings row carries when the caller does not ask for anything in
 * particular. The table knows more than this -- scoring rates, the record the
 * points deserved, the schedule faced -- but an agent reads the standings
 * every tick and pays for every field, so the extras are opt-in by name
 * through `ObserveOptions.fields.standings`.
 */
export const DEFAULT_STANDINGS_FIELDS = ["teamId", "abbrev", "wins", "losses", "gb", "margin", "streak", "last5"];

export const standingsViewOf = (state: LeagueState, fields?: string[]): ObsStandingRow[] =>
	standingsOf(state).map((r) =>
		pick(
			{
				teamId: r.teamId,
				abbrev: state.teams[r.teamId]?.abbrev ?? r.teamId,
				wins: r.wins,
				losses: r.losses,
				margin: r.margin,
				streak: r.streak,
				last5: r.last5.join(""),
				gb: r.gamesBehind,
				pf: r.pointsForPerGame,
				pa: r.pointsAgainstPerGame,
				pythag: r.pythagoreanWinPct,
				sos: r.strengthOfSchedule,
			},
			fields ?? DEFAULT_STANDINGS_FIELDS,
		),
	);

export const upcomingOf = (state: LeagueState, teamId: string, n: number): ObsFixture[] =>
	upcomingFor(state, teamId, n).map((f) => ({ fixtureId: f.id, matchday: f.matchday, opponent: f.home === teamId ? f.away : f.home, home: f.home === teamId }));

export const recentOf = (state: LeagueState, teamId: string, n: number): ObsResult[] =>
	recentFor(state, teamId, n).map((b) => {
		const home = b.home === teamId;
		const pts = home ? b.score.home : b.score.away;
		const oppPts = home ? b.score.away : b.score.home;
		return { fixtureId: b.fixtureId, matchday: b.matchday, opponent: home ? b.away : b.home, home, won: pts > oppPts, pts, oppPts, method: b.method };
	});

export const leadersOf = (state: LeagueState, n: number, keys: readonly LeaderKey[] = OBSERVED_LEADER_KEYS): Partial<Record<LeaderKey, ObsLeader[]>> => {
	const totals = state.active?.playerTotals ?? {};
	const minGp = Math.max(1, Math.floor(((state.active?.matchday ?? 1) - 1) * 0.5));
	const out: Partial<Record<LeaderKey, ObsLeader[]>> = {};
	const ids = Object.keys(totals).filter((id) => totals[id]!.gp >= minGp).sort(idOrder);
	for (const key of keys) {
		out[key] = ids
			.filter((id) => leaderValue(key, totals[id]!) !== null)
			.sort((a, b) => (leaderValue(key, totals[b]!) ?? 0) - (leaderValue(key, totals[a]!) ?? 0) || idOrder(a, b))
			.slice(0, n)
			.map((id) => ({ playerId: id, name: state.players[id]?.name ?? id, teamId: state.active?.playerTeams[id]?.at(-1) ?? state.careers[id]?.teamId ?? "", value: leaderRound(key, leaderValue(key, totals[id]!) ?? 0), gp: totals[id]!.gp }));
	}
	return out;
};

export const buildObservation = (state: LeagueState, opts: ObserveOptions = {}): Observation => {
	const sections = new Set(opts.sections ?? ["clock", "you", "pending", "standings", "upcoming", "recent", "leaders", "freeAgents", "legal"]);
	const teamId = opts.teamId ?? state.config.humanTeamId;
	const top = { ...DEFAULT_TOP, ...opts.top };
	const obs: Observation = {};
	if (sections.has("clock")) obs.clock = clockOf(state);
	if (sections.has("you")) obs.you = teamId ? youOf(state, teamId, opts) : null;
	if (sections.has("pending")) obs.pending = pendingOf(state, opts);
	if (sections.has("standings")) obs.standings = standingsViewOf(state, opts.fields?.standings);
	if (sections.has("upcoming")) obs.upcoming = teamId ? upcomingOf(state, teamId, top.upcoming) : [];
	if (sections.has("recent")) obs.recent = teamId ? recentOf(state, teamId, top.recent) : [];
	if (sections.has("leaders")) obs.leaders = leadersOf(state, top.leaders, opts.leaderKeys ?? (opts.compact ? COMPACT_LEADER_KEYS : OBSERVED_LEADER_KEYS));
	if (sections.has("freeAgents")) obs.freeAgents = freeAgentsOf(state, top.freeAgents, opts.fields?.freeAgents);
	if (sections.has("news")) obs.news = state.news.slice(-top.news);
	if (sections.has("legal")) obs.legalActions = legalActionsOf(state);
	if (sections.has("offers")) obs.offers = offersOf(state);
	if (sections.has("coaches")) obs.coaches = coachPoolOf(state);
	// The plan is a full read: the bench's intentions are not part of a compact turn.
	if (sections.has("plan") && !opts.compact) obs.plan = teamId ? previewGamePlan(state, teamId) : null;
	return obs;
};

// ---------------------------------------------------------------------------
// Deep reads
// ---------------------------------------------------------------------------

export const playerDetailOf = (state: LeagueState, playerId: string): PlayerDetail | null => {
	const p = state.players[playerId];
	const c = state.careers[playerId];
	if (!p || !c) return null;
	const attrs = attrsOfPlayer(p);
	const fits = roleFits(attrs);
	const rounded = {} as Record<Role, number>;
	for (const [k, v] of Object.entries(fits)) rounded[k as Role] = Math.round(v);
	const attributes: Record<string, number> = {};
	for (const k of GYRE_ATTRIBUTE_KEYS) attributes[k] = Math.round(attrs[k]);
	const raw: Record<string, number> = {};
	for (const [k, v] of Object.entries(p.raw)) raw[k] = Math.round(v);
	const detail: PlayerDetail = {
		id: p.id,
		name: p.name,
		age: p.age,
		heightCm: p.anthro.heightCm,
		archetype: p.archetype,
		teamId: c.teamId ?? null,
		status: c.status,
		role: bestRole(attrs),
		value: r1(playerValue(p)),
		fits: rounded,
		attributes,
		raw,
		contract: c.contract ?? null,
		ask: contractAsk(playerValue(p), state.config.contractMin, state.config.contractMax),
		thisSeason: seasonLineOf(state.active?.playerTotals[playerId]),
		seasons: c.seasons.map((s) => ({ season: s.season, teamIds: s.teamIds, regular: seasonLineOf(s.regular)!, ...(s.playoffs ? { playoffs: seasonLineOf(s.playoffs)! } : {}) })),
		awards: c.awards.map((a) => (a.slot ? { season: a.season, award: a.award, slot: a.slot } : { season: a.season, award: a.award })),
	};
	if (c.injury) {
		detail.injury = { kind: c.injury.kind, matchesOut: c.injury.matchesOut };
		if (c.injury.knocks) detail.injury.knocks = { ...(c.injury.knocks as Record<string, number>) };
	}
	if (c.suspension) detail.suspension = { ...c.suspension };
	if (c.draft) detail.draft = { ...c.draft };
	return detail;
};

export const boxScoreViewOf = (state: LeagueState, fixtureId: string): BoxScoreView | null => {
	const box = boxOf(state, fixtureId);
	if (!box) return null;
	const lines = (side: "home" | "away"): BoxLine[] =>
		box.players
			.filter((l) => l.side === side)
			.map((l) => {
				const out: BoxLine = {
					id: l.playerId,
					name: state.players[l.playerId]?.name ?? l.playerId,
					started: l.started,
					min: Math.round(l.secondsPlayed / 60),
					pts: l.points,
					s1: `${l.scores1}-${l.shots1}`,
					s2: `${l.scores2}-${l.shots2}`,
					ast: l.assists,
					to: l.turnovers,
					fl: l.fouls,
					blk: l.blocks,
					int: l.intercepts,
					str: l.strips,
					spt: l.spoutsCollected,
					pm: l.plusMinus,
				};
				if (l.dismissed) out.dismissed = true;
				return out;
			});
	return {
		fixtureId: box.fixtureId,
		season: box.season,
		matchday: box.matchday,
		stage: box.stage,
		home: { teamId: box.home, abbrev: state.teams[box.home]?.abbrev ?? box.home, pts: box.score.home, lines: lines("home") },
		away: { teamId: box.away, abbrev: state.teams[box.away]?.abbrev ?? box.away, pts: box.score.away, lines: lines("away") },
		byTurn: box.byTurn.map((t) => ({ turn: t.turn, home: t.home, away: t.away })),
		method: box.method,
		hasEvents: box.events !== undefined,
		tactical: { home: tacticalLineOf(box, "home"), away: tacticalLineOf(box, "away") },
	};
};

/** What a side called and what it produced, with the bench's interval notes when the events were kept. */
const tacticalLineOf = (box: MatchBox, side: "home" | "away"): TacticalLine => {
	const line = side === "home" ? box.homeLine : box.awayLine;
	const notes = (box.events ?? []).flatMap((e) => (e.kind === "plan" && e.side === side ? e.notes : []));
	return {
		plays: { ...line.playsCalled },
		pointsByPlay: { ...line.pointsByPlay },
		sets: { ...line.setsCalled },
		pointsConcededBySet: { ...line.pointsConcededBySet },
		recalls: line.recalls ?? 0,
		notes,
	};
};

const RENDER_ROLE: Record<SlotId, RenderRole> = { W: "warden", P1: "pivot", P2: "pivot", S1: "shelf", S2: "shelf", A: "anchor", R: "runner" };

export const playByPlayOf = (state: LeagueState, fixtureId: string, mode: "highlights" | "full" = "highlights", maxLines = 400): PlayByPlayView | null => {
	const box = boxOf(state, fixtureId);
	if (!box?.events) return null;
	const roles: Record<string, RenderRole> = {};
	for (const side of ["home", "away"] as const) for (const s of SLOT_IDS) roles[box.lineups[side].slots[s]] = RENDER_ROLE[s];
	void SLOT_ROLE;
	const all = renderPlayByPlay(box.events, {
		homeName: state.teams[box.home]?.name ?? box.home,
		awayName: state.teams[box.away]?.name ?? box.away,
		nameOf: (id) => state.players[id]?.name ?? id,
		roles,
		mode,
	});
	const lines = all.slice(0, maxLines);
	return { fixtureId, mode, lines, truncated: lines.length < all.length, totalLines: all.length };
};

export const saveInfoOf = (state: LeagueState, engine: string): SaveInfo => {
	const info: SaveInfo = {
		format: "gyre-league-save",
		saveVersion: state.version,
		engine,
		seed: state.seed,
		season: state.season,
		phase: state.phase.phase,
		teams: state.teamIds.length,
		players: Object.keys(state.players).length,
		resultsThisSeason: (state.active?.results.length ?? 0) + (state.active?.playoffResults.length ?? 0),
		seasonsPlayed: state.history.seasons.length,
	};
	if (state.active) info.matchday = state.active.matchday;
	// Both are reported only when set: a league on Earth with a rolling Spout says
	// nothing about either, which is how it reads today and how it should keep reading.
	if (state.config.gravityMps2 !== undefined) info.gravityMps2 = state.config.gravityMps2;
	if (state.config.spoutElevationDeg !== undefined) info.spoutElevationDeg = state.config.spoutElevationDeg;
	if (state.config.spoutSpeedMps !== undefined) info.spoutSpeedMps = state.config.spoutSpeedMps;
	if (state.config.rotationRpm !== undefined) info.rotationRpm = state.config.rotationRpm;
	if (state.config.humanTeamId) info.humanTeamId = state.config.humanTeamId;
	if (state.pending) info.pendingKind = state.pending.kind;
	return info;
};

export const yearsLeftOf = yearsLeft;
