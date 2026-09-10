/**
 * GameController: the one control surface.
 *
 * Both the one-shot CLI and the REPL drive this object, so they cannot
 * drift. `act` is total (a malformed or illegal action is an answer, not a
 * throw), the acting club is always the human club, and `advance` is a
 * generator-driven walk so the same state machine runs whether matchdays are
 * simulated inline or on worker shards. The controller never touches the
 * clock or the file system; saves are strings the caller stores.
 */

import type { MatchEngine, MatchResult } from "../../engine/types";
import { Rng } from "../../rng/Rng";
import {
	autoResolvePending,
	clearLineup,
	draftPick,
	executeHumanTrade,
	proposeTrade,
	resignDecision,
	setAutoMode,
	setMatchPhysics,
	setHumanTeam,
	setLineup,
	setTactics,
	signFreeAgent,
	skipFreeAgency,
	submitFaOffers,
	waivePlayer,
	respondTradeOffer,
	hireCoach,
} from "../actions";
import type { LeagueConfigInput } from "../config";
import { careerTotals, splits as splitsOf, type SplitBy } from "../splits";
import type { BegunMatchday } from "../definitions";
import { advancePhase, beginMatchday, createLeague, finishMatchday, LeagueError, PHASE_DEFINITIONS } from "../engine";
import { regularSeasonComplete } from "../effects/regularSeason";
import { simulatePrepared } from "../matchday";
import { isMatchPhase, type LeaguePhase } from "../phases";
import { standings as standingsOf, transactionsFor } from "../queries";
import { evaluateTrade, type TradeProposal } from "../trades";
import type { ActionResult as LeagueActionResult, LeagueState, MatchBox, PreparedMatch } from "../types";
import { tradeValue, weakestSlot } from "../value";
import { teamOf } from "../roster";
import { roleFit } from "../../team/roles";
import { attrsOfPlayer } from "../../team/generate";
import { HINTS } from "./hints";
import { buildObservation, boxScoreViewOf, clockOf, coachViewOf, legalActionsOf, pendingOf, playByPlayOf, playerDetailOf, saveInfoOf, standingsViewOf } from "./observe";
import { coachOf } from "../coaches";
import { decodeSave, encodeSave, SaveError } from "./save";
import type { ActionResult, AdvanceMode, AdvanceReport, GameAction, Observation, ObserveOptions, ObsResult, SaveInfo, TradeInput } from "./types";
import { validateAction } from "./validate";
import { applyPlayerEdit, validatePlayerEdit } from "./edit";

export interface NewLeagueOptions {
	seed: string;
	config?: LeagueConfigInput;
	humanTeamId?: string;
	/** Recorded in the save for `info`; the engine object is injected separately. */
	engineName?: string;
}

export const WEEK_MATCHDAYS = 3;
const MAX_STEPS = 2000;

export interface TradeIdea {
	partnerTeamId: string;
	target: { id: string; name: string; role: string; value: number };
	trade: TradeInput;
	evaluation: ReturnType<typeof evaluateTrade>;
}

/** The human's trade input as a proposal from the human club. */
const proposalOf = (me: string, t: TradeInput): TradeProposal => ({
	from: me,
	to: t.partnerTeamId,
	give: t.send,
	receive: t.receive,
	...(t.sendPicks && t.sendPicks.length > 0 ? { givePicks: t.sendPicks } : {}),
	...(t.receivePicks && t.receivePicks.length > 0 ? { receivePicks: t.receivePicks } : {}),
});

export class GameController {
	private constructor(
		private st: LeagueState,
		private readonly engine: MatchEngine,
		private engineName: string,
	) {}

	static newLeague(opts: NewLeagueOptions, engine: MatchEngine): GameController {
		const config: LeagueConfigInput = { ...(opts.config ?? {}) };
		if (opts.humanTeamId !== undefined) config.humanTeamId = opts.humanTeamId;
		const state = createLeague({ seed: opts.seed, config });
		return new GameController(state, engine, opts.engineName ?? engine.name);
	}

	static fromState(state: LeagueState, engine: MatchEngine, engineName?: string): GameController {
		return new GameController(state, engine, engineName ?? engine.name);
	}

	/** Throws `SaveError`. `engineWarning` is set when the save was last played on another engine. */
	static load(text: string, engine: MatchEngine): { controller: GameController; engineWarning?: string } {
		const env = decodeSave(text);
		const c = new GameController(env.state, engine, engine.name);
		if (env.engine !== engine.name && env.engine !== "unknown") {
			return { controller: c, engineWarning: `Save was last played on engine "${env.engine}"; continuing on "${engine.name}". Results from here will differ from a pure "${env.engine}" replay.` };
		}
		return { controller: c };
	}

	save(): string {
		return encodeSave(this.st, this.engineName);
	}

	state(): Readonly<LeagueState> {
		return this.st;
	}

	humanTeamId(): string | undefined {
		return this.st.config.humanTeamId;
	}

	info(): SaveInfo {
		return saveInfoOf(this.st, this.engineName);
	}

	observe(opts: ObserveOptions = {}): Observation {
		return buildObservation(this.st, opts);
	}

	legal() {
		return legalActionsOf(this.st);
	}

	inspectPlayer(playerId: string) {
		return playerDetailOf(this.st, playerId);
	}

	/**
	 * A player's season cut one way, plus his career line. The read side had one
	 * row per player -- this season, everything summed -- so a GM could not ask
	 * whether a man travelled, whether he had ever done anything against the club
	 * he was about to be traded to, or what he had done before this year.
	 */
	splits(playerId: string, opts: { by?: SplitBy; season?: number | "all" } = {}) {
		const by = opts.by ?? "venue";
		const rows = splitsOf(this.st, playerId, opts.season === undefined ? { by } : { by, season: opts.season });
		return {
			playerId,
			by,
			season: opts.season ?? this.st.season,
			splits: rows.map((r) => ({ key: r.key, label: r.label, gp: r.totals.gp, minutes: r.totals.minutes, points: r.totals.points, assists: r.totals.assists, blocks: r.totals.blocks, intercepts: r.totals.intercepts, strips: r.totals.strips, turnovers: r.totals.turnovers, plusMinus: r.totals.plusMinus })),
			career: (() => {
				const c = careerTotals(this.st, playerId, { playoffs: true });
				return { gp: c.gp, minutes: c.minutes, points: c.points, assists: c.assists, blocks: c.blocks, intercepts: c.intercepts, strips: c.strips, turnovers: c.turnovers, plusMinus: c.plusMinus };
			})(),
		};
	}

	boxScore(fixtureId: string) {
		return boxScoreViewOf(this.st, fixtureId);
	}

	playByPlay(fixtureId: string, opts: { mode?: "highlights" | "full"; maxLines?: number } = {}) {
		return playByPlayOf(this.st, fixtureId, opts.mode ?? "highlights", opts.maxLines ?? 400);
	}

	standings() {
		return standingsViewOf(this.st);
	}

	schedule(opts: { teamId?: string; from?: number; to?: number } = {}) {
		const s = this.st;
		const teamId = opts.teamId ?? s.config.humanTeamId;
		const all = [...(s.active?.fixtures ?? []), ...(s.active?.playoffFixtures ?? [])];
		const played = new Set(Object.keys(s.active?.boxScores ?? {}));
		return all
			.filter((f) => (!teamId || f.home === teamId || f.away === teamId) && (opts.from === undefined || f.matchday >= opts.from) && (opts.to === undefined || f.matchday <= opts.to))
			.sort((a, b) => a.matchday - b.matchday || (a.id < b.id ? -1 : 1))
			.map((f) => {
				const box = s.active?.boxScores[f.id];
				return { fixtureId: f.id, matchday: f.matchday, home: f.home, away: f.away, played: played.has(f.id), ...(box ? { score: box.score, method: box.method } : {}) };
			});
	}

	leaders(opts: { top?: number } = {}) {
		return buildObservation(this.st, { sections: ["leaders"], top: { leaders: opts.top ?? 10 } }).leaders ?? {};
	}

	history() {
		const s = this.st;
		return {
			champions: s.history.champions,
			seasons: s.history.seasons.map((r) => ({ season: r.season, champion: r.champion, runnerUp: r.runnerUp, bestRecord: r.bestRecord, mvp: r.mvp, table: r.table.map((row) => ({ teamId: row.teamId, wins: row.wins, losses: row.losses })) })),
			awards: s.history.awards,
			drafts: s.history.drafts.map((d) => ({ season: d.season, lottery: d.lottery.winners, firstRound: d.picks.filter((p) => p.round === 1) })),
			records: s.history.records,
			transactions: s.config.humanTeamId ? transactionsFor(s, s.config.humanTeamId).slice(-40) : s.transactions.slice(-40),
		};
	}

	news(n = 20) {
		return this.st.news.slice(-n);
	}

	/** Trades a partner would accept that improve your weakest starting role. Read-only. */
	tradeIdeas(opts: { partner?: string; top?: number } = {}): TradeIdea[] {
		const s = this.st;
		const me = s.config.humanTeamId;
		if (!me) return [];
		if (s.teams[me]!.roster.length < 7) return [];
		const mine = teamOf(s, me);
		if (mine.players.length < 7) return [];
		const need = weakestSlot(mine.depthChart.starters.slots, mine.attrs);
		const starters = new Set(Object.values(mine.depthChart.starters.slots));
		const gives = [...s.teams[me]!.roster].filter((id) => !starters.has(id)).sort((a, b) => tradeValue(s.players[a]!, s.careers[a]?.contract, s.season) - tradeValue(s.players[b]!, s.careers[b]?.contract, s.season) || (a < b ? -1 : 1));
		const ideas: TradeIdea[] = [];
		const partners = opts.partner ? [opts.partner] : s.teamIds.filter((t) => t !== me);
		for (const partner of partners) {
			if (!s.teams[partner] || s.teams[partner]!.roster.length < 7) continue;
			const them = teamOf(s, partner);
			const targets = them.players
				.filter((p) => roleFit(them.attrs[p.id]!, need.role) > need.fit + 2)
				.sort((a, b) => roleFit(them.attrs[b.id]!, need.role) - roleFit(them.attrs[a.id]!, need.role))
				.slice(0, 3);
			for (const target of targets) {
				for (let k = 1; k <= Math.min(2, gives.length) && ideas.length < (opts.top ?? 6); k++) {
					let found = false;
					for (let i = 0; i + k <= Math.min(gives.length, 6) && !found; i++) {
						const send = gives.slice(i, i + k);
						const proposal: TradeProposal = { from: me, to: partner, give: send, receive: [target.id] };
						const ev = evaluateTrade(s, proposal);
						if (ev.acceptable) {
							ideas.push({ partnerTeamId: partner, target: { id: target.id, name: target.name, role: need.role, value: Math.round(tradeValue(target, s.careers[target.id]?.contract, s.season) * 10) / 10 }, trade: { partnerTeamId: partner, send, receive: [target.id] }, evaluation: ev });
							found = true;
						}
					}
					if (found) break;
				}
				if (ideas.length >= (opts.top ?? 6)) return ideas;
			}
		}
		void attrsOfPlayer;
		return ideas;
	}

	// -----------------------------------------------------------------------
	// Actions
	// -----------------------------------------------------------------------

	act(input: unknown): ActionResult {
		const v = validateAction(input);
		if (!v.ok) return this.result({ ok: false, error: { code: "contractInvalid", message: v.error } });
		const action = v.action;
		try {
			return this.dispatch(action);
		} catch (e) {
			const message = e instanceof Error ? e.message : String(e);
			return this.result({ ok: false, error: { code: "wrongPhase", message: `Internal error while applying ${action.type}: ${message}` } });
		}
	}

	/**
	 * The commissioner's edit, deliberately outside `act`: it names a player on
	 * any club, which no `GameAction` is allowed to do.
	 */
	editPlayer(input: unknown): ActionResult {
		const v = validatePlayerEdit(input);
		if (!v.ok) return this.result({ ok: false, error: { code: "contractInvalid", message: v.error } });
		try {
			return this.result(applyPlayerEdit(this.st, v.edit));
		} catch (e) {
			const message = e instanceof Error ? e.message : String(e);
			return this.result({ ok: false, error: { code: "contractInvalid", message: `Internal error while editing ${v.edit.playerId}: ${message}` } });
		}
	}

	private dispatch(action: GameAction): ActionResult {
		const s = this.st;
		const me = s.config.humanTeamId;
		const needHuman = (): ActionResult | undefined =>
			me ? undefined : this.result({ ok: false, error: { code: "noHumanTeam", message: `No human club. act {"type":"setHumanTeam","teamId":"t01"} first (ids in observe().standings).` } });
		switch (action.type) {
			case "setHumanTeam":
				return this.result(setHumanTeam(s, action.teamId));
			case "setAutoMode":
				return this.result(setAutoMode(s, action.on));
			case "setMatchPhysics":
				return this.result(setMatchPhysics(s, action));
			case "setLineup":
				return needHuman() ?? this.result(setLineup(s, me!, { slots: action.slots, bench: action.bench ?? [] }));
			case "clearLineup":
				return needHuman() ?? this.result(clearLineup(s, me!));
			case "setTactics":
				return needHuman() ?? this.result(setTactics(s, me!, action.tactics));
			case "waive":
				return needHuman() ?? this.result(waivePlayer(s, me!, action.playerId));
			case "signFreeAgent": {
				if (!me) return needHuman()!;
				const r = signFreeAgent(s, me, action.playerId, action.years);
				return this.result(r, r.ok ? { contract: r.value } : {});
			}
			case "resignDecision": {
				if (!me) return needHuman()!;
				const r = resignDecision(s, me, action.playerId, action.keep);
				const extra = r.ok && r.value ? { contract: r.value } : {};
				return this.result(r, extra, true);
			}
			case "submitFaOffers": {
				if (!me) return needHuman()!;
				const r = submitFaOffers(s, me, action.offers);
				return this.result(r, r.ok ? { faOutcomes: r.value.humanOutcomes, faRounds: [r.value] } : {}, true);
			}
			case "skipFreeAgency": {
				if (!me) return needHuman()!;
				const r = skipFreeAgency(s, me);
				return this.result(r, r.ok ? { faRounds: r.value } : {}, true);
			}
			case "draftPick": {
				if (!me) return needHuman()!;
				const r = draftPick(s, me, action.playerId);
				return this.result(r, r.ok ? { pick: r.value } : {}, true);
			}
			case "evalTrade": {
				if (!me) return needHuman()!;
				const partner = action.trade.partnerTeamId;
				if (partner === me) return this.result({ ok: false, error: { code: "tradeIllegal", message: "You cannot trade with yourself." } });
				const ev = proposeTrade(s, proposalOf(me, action.trade));
				return this.result({ ok: true, value: undefined }, { trade: ev });
			}
			case "executeTrade": {
				if (!me) return needHuman()!;
				const r = executeHumanTrade(s, proposalOf(me, action.trade));
				return this.result(r, r.ok ? { trade: r.value } : {});
			}
			case "respondTradeOffer": {
				if (!me) return needHuman()!;
				const r = respondTradeOffer(s, me, action.offerId, action.accept);
				return this.result(r, r.ok ? { offer: r.value.offer, ...(r.value.evaluation ? { trade: r.value.evaluation } : {}) } : {});
			}
			case "hireCoach": {
				if (!me) return needHuman()!;
				const r = hireCoach(s, me, action.coachId);
				const coach = r.ok ? coachOf(s, me) : undefined;
				return this.result(r, coach ? { coach: coachViewOf(s, coach) } : {});
			}
		}
	}

	private result(r: LeagueActionResult<unknown>, extra: Partial<ActionResult> = {}, continueToDecision = false): ActionResult {
		if (r.ok && continueToDecision && this.st.config.humanTeamId) this.walk("toDecision");
		const out: ActionResult = { ok: r.ok, ...extra, pending: pendingOf(this.st, {}), legalActions: legalActionsOf(this.st) };
		if (!r.ok) out.error = r.error;
		return out;
	}

	// -----------------------------------------------------------------------
	// Time
	// -----------------------------------------------------------------------

	/** Advance inline on the injected engine. */
	advance(mode: AdvanceMode): AdvanceReport {
		const gen = this.walkGen(mode);
		let step = gen.next();
		while (!step.done) {
			const results = step.value.prepared.map((job) => simulatePrepared(this.engine, job));
			step = gen.next(results);
		}
		return step.value;
	}

	/** Advance with matchdays simulated by `runner` (a worker pool, for instance). */
	async advanceAsync(mode: AdvanceMode, runner: (jobs: PreparedMatch[]) => Promise<MatchResult[]>): Promise<AdvanceReport> {
		const gen = this.walkGen(mode);
		let step = gen.next();
		while (!step.done) {
			const results = step.value.prepared.length > 0 ? await runner(step.value.prepared) : [];
			step = gen.next(results);
		}
		return step.value;
	}

	private walk(mode: AdvanceMode): AdvanceReport {
		return this.advance(mode);
	}

	private *walkGen(mode: AdvanceMode): Generator<BegunMatchday, AdvanceReport, MatchResult[]> {
		const s = this.st;
		const phaseBefore = s.phase.phase;
		const me = s.config.humanTeamId;
		const boxesOf = (): MatchBox[] => [...Object.values(s.active?.boxScores ?? {}), ...Object.values(s.history.boxScores)];
		const resultsBefore = new Set(boxesOf().map((b) => b.fixtureId));
		let played = 0;
		let stopped: AdvanceReport["stoppedBecause"] = "done";
		let steps = 0;
		const startSeason = s.season;
		const startPhase = s.phase.phase;
		const blockedOn = (): boolean => !!s.pending && !s.autoMode;

		const playOne = function* (this: GameController): Generator<BegunMatchday, boolean, MatchResult[]> {
			const begun = beginMatchday(s, this.engine);
			if (begun.kind === "blocked") return false;
			const results: MatchResult[] = yield begun;
			finishMatchday(s, this.engine, begun, results);
			played += 1;
			return true;
		}.bind(this);

		const crossPhase = (): boolean => {
			const r = advancePhase(s, this.engine);
			return r.kind === "advanced";
		};

		const inPlayableMatchday = (): boolean => isMatchPhase(s.phase.phase) && !PHASE_DEFINITIONS[s.phase.phase].isComplete({ state: s, engine: this.engine });

		const stepOnce = function* (this: GameController): Generator<BegunMatchday, boolean, MatchResult[]> {
			// One unit of progress: a matchday if one is playable, else a phase boundary.
			if (blockedOn()) return false;
			if (inPlayableMatchday()) return yield* playOne();
			return crossPhase();
		}.bind(this);

		outer: switch (mode) {
			case "matchday": {
				if (!inPlayableMatchday()) {
					// Cross non-match phases until a matchday is playable, then play it.
					while (!inPlayableMatchday() && steps++ < MAX_STEPS) {
						if (blockedOn() || !crossPhase()) break outer;
					}
				}
				if (!(yield* playOne())) break;
				break;
			}
			case "week": {
				for (let i = 0; i < WEEK_MATCHDAYS && steps++ < MAX_STEPS; i++) {
					if (blockedOn()) break;
					if (!inPlayableMatchday()) {
						while (!inPlayableMatchday() && steps++ < MAX_STEPS) if (blockedOn() || !crossPhase()) break outer;
					}
					if (!(yield* playOne())) break;
				}
				break;
			}
			case "toDecision": {
				// Until the human must decide, or one full season has passed.
				while (steps++ < MAX_STEPS && !(s.season === startSeason + 1 && s.phase.phase === "preseason")) {
					if (!(yield* stepOnce())) break;
				}
				break;
			}
			case "toPlayoffs": {
				while (steps++ < MAX_STEPS && !(s.phase.phase === "playoffs" || (s.phase.phase === "regularSeason" && regularSeasonComplete(s)))) {
					if (!(yield* stepOnce())) break;
				}
				if (s.phase.phase === "regularSeason" && regularSeasonComplete(s) && !blockedOn()) crossPhase();
				break;
			}
			case "season": {
				while (steps++ < MAX_STEPS && !(s.season === startSeason + 1 && s.phase.phase === "preseason")) {
					if (!(yield* stepOnce())) break;
				}
				break;
			}
			case "nextPhase": {
				const target = startPhase;
				while (steps++ < MAX_STEPS && s.phase.phase === target && s.season === startSeason) {
					if (!(yield* stepOnce())) break;
				}
				break;
			}
		}
		// A phase entered at the very end may have raised a decision; auto mode answers it now.
		if (s.pending && s.autoMode) autoResolvePending(s);
		if (s.pending) stopped = "pending";
		if (steps >= MAX_STEPS) throw new LeagueError(`advance(${mode}) did not terminate`, "stuck");

		const yourResults: ObsResult[] = me
			? boxesOf()
					.filter((b) => !resultsBefore.has(b.fixtureId) && (b.home === me || b.away === me))
					.sort((a, b) => a.season - b.season || a.matchday - b.matchday || (a.fixtureId < b.fixtureId ? -1 : 1))
					.map((b) => {
						const home = b.home === me;
						const pts = home ? b.score.home : b.score.away;
						const oppPts = home ? b.score.away : b.score.home;
						return { fixtureId: b.fixtureId, matchday: b.matchday, opponent: home ? b.away : b.home, home, won: pts > oppPts, pts, oppPts, method: b.method };
					})
			: [];
		return {
			mode,
			matchdaysPlayed: played,
			phaseBefore,
			phaseAfter: s.phase.phase,
			seasonAfter: s.season,
			stoppedBecause: stopped,
			pending: pendingOf(s, {}),
			yourResults,
			clock: clockOf(s),
			legalActions: legalActionsOf(s),
		};
	}
}

export { SaveError, HINTS, standingsOf as leagueStandings, Rng, type MatchBox, type LeaguePhase };
