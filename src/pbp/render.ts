/**
 * Play-by-play renderer: a pure function of the event stream. No randomness;
 * phrase variety comes from hashing the event index. Runs a running context
 * (score, lead, Warden, exclusions, possession) over every event regardless
 * of mode so highlights read consistently.
 *
 * The call reads the SITUATION as well as the event. A score inside the last
 * three minutes of a close match, a score in a match already gone, and a score
 * that extends a run are three different moments, and the renderer says so by
 * preferring a situational bank when one exists. The thresholds are the
 * engine's own -- a clutch moment here is the same moment the decision layer
 * calls clutch -- so the commentary and the coaching agree about when a match
 * is tight.
 *
 * `dirOf` and `offsetFromHeading` used to sit at the bottom of the loop behind
 * `void`, waiting to turn a bearing into a leading or trailing edge. They are
 * gone: `MatchEvent.offsetDeg` is ALREADY signed against the rotation at the
 * source (positive is the leading edge in either direction), so applying the
 * direction again here would have inverted every counter-clockwise Turn.
 */

import type { MatchEvent, RotationDirection, Side } from "../engine/events";
import { CLUTCH_MARGIN, CLUTCH_SECONDS } from "../engine/positional/constants";
import type { Role } from "../engine/types";
import { fnv1a, FNV_OFFSET } from "../replay/fingerprint";
import { clockWord, prefix, turnLabel } from "./format";
import { FOUL_VERB, FOUL_WORD, ROLE_WORD, edgeWord, foulPhrase, inferRole, metres, zoneWord } from "./labels";
import { BANKS, type BankId } from "./phrases";

export interface RenderOptions {
	homeName: string;
	awayName: string;
	nameOf: (id: string) => string;
	roles?: Record<string, Role>;
	mode?: "full" | "highlights";
	showClockPosition?: boolean;
}

const HIGHLIGHT_KINDS = new Set<MatchEvent["kind"]>(["turnStart", "turnEnd", "score", "stillShot", "dismissal", "band", "matchEnd", "spin"]);

/** The situations a bank may have a variant for. */
export type Situation = "clutch" | "blowout" | "run";

/** The last Turn of regulation (TDD 1.1: three), after which a close match is live. */
export const LAST_REGULATION_TURN = 3;
/**
 * Margin at which a match has gone. Twice `CLUTCH_MARGIN` plus the value of a
 * two-pointer: far enough that a side would need three unanswered scores just
 * to make the match close again.
 */
export const BLOWOUT_MARGIN = 2 * CLUTCH_MARGIN + 2;
/** Consecutive scores by one side before the call starts calling it a run. */
export const RUN_LENGTH = 3;

/**
 * What the Arbiter gives for the foul, stated in full every time: the class,
 * the restart and who takes it, and what happens to the offender (7.8, 8.1,
 * 8.2). This is the load-bearing half of a foul call, so it is never a phrase
 * bank -- there is one sentence per sanction and it always names the teams.
 */
const sanctionText = (e: Extract<MatchEvent, { kind: "foul" }>, offender: string, fouledTeam: string, advantage: boolean): string => {
	if (e.sanction === "freePass") {
		if (advantage) return `Minor: the Arbiter plays advantage, ${fouledTeam} keep the ball, and the free pass comes back if they lose it.`;
		return `Minor: free pass to ${fouledTeam}, clock running.`;
	}
	const head = `Major: clock stopped, Still Shot to ${fouledTeam}`;
	if (e.sanction === "dismissal") return `${head}, and ${offender} is dismissed for the match with no replacement.`;
	if (e.sanction === "stillShotExclusion") return `${head}, and ${offender} to the bench for two minutes with no replacement.`;
	return `${head}.`;
};

const fill = (template: string, slots: Record<string, string | number>): string =>
	template.replace(/\{(\w+)\}/g, (_, k: string) => (k in slots ? String(slots[k]) : `{${k}}`));

export const renderPlayByPlay = (events: readonly MatchEvent[], opts: RenderOptions): string[] => {
	const mode = opts.mode ?? "full";
	const showClock = opts.showClockPosition ?? true;
	const lastPick = new Map<BankId, number>();
	/**
	 * A variant from `bank`, or from `bank.situation` when that variant exists.
	 * The anti-repeat memory is kept per resolved bank, so a clutch line and a
	 * plain line do not push each other around.
	 */
	const pick = (bank: BankId, index: number, situation?: Situation): string => {
		const id = situation ? (`${bank}.${situation}` as BankId) : bank;
		const resolved = id in BANKS ? id : bank;
		const list = BANKS[resolved];
		if (list.length === 1) return list[0]!;
		let i = fnv1a(FNV_OFFSET, `${resolved}:${index}`) % list.length;
		if (i === lastPick.get(resolved)) i = (i + 1) % list.length;
		lastPick.set(resolved, i);
		return list[i]!;
	};
	const teamName = (side: Side): string => (side === "home" ? opts.homeName : opts.awayName);
	const other = (side: Side): Side => (side === "home" ? "away" : "home");
	const name = (id: string): string => opts.nameOf(id);
	const roleOf = (id: string, radiusM: number, bearing: number, heading: number): string =>
		ROLE_WORD[opts.roles?.[id] ?? inferRole(radiusM, bearing, heading)];
	let direction: RotationDirection = "cw";
	let leader: Side | null = null;
	let lastScore: [number, number] = [0, 0];
	/** Consecutive scores by one side, for the run situation. */
	let runSide: Side | null = null;
	let runLength = 0;

	/**
	 * How the moment reads, in the order a caller would weigh it: whether the
	 * match is still live and close, whether it has gone, and whether one side
	 * is scoring unanswered. Clutch outranks a run because a run inside a tight
	 * last Turn is the tight last Turn first.
	 */
	const situationOf = (e: MatchEvent, scorer?: Side): Situation | undefined => {
		const margin = Math.abs(e.score[0] - e.score[1]);
		const lastTurn = e.turn >= LAST_REGULATION_TURN;
		if (lastTurn && e.clock <= CLUTCH_SECONDS && margin <= CLUTCH_MARGIN) return "clutch";
		if (margin >= BLOWOUT_MARGIN) return "blowout";
		if (scorer && runSide === scorer && runLength >= RUN_LENGTH) return "run";
		return undefined;
	};
	const out: string[] = [];
	const emit = (e: MatchEvent, text: string, highlight: boolean): void => {
		if (mode === "highlights" && !highlight) return;
		out.push(prefix(e.turn, e.clock, e.heading, e.score, showClock) + text);
	};

	events.forEach((e, index) => {
		let text = "";
		let highlight = HIGHLIGHT_KINDS.has(e.kind);
		switch (e.kind) {
			case "turnStart": {
				direction = e.direction;
				const bank = (`turnStart${e.turn}` as BankId) in BANKS ? (`turnStart${e.turn}` as BankId) : "turnStart1";
				text = pick(bank, index);
				break;
			}
			case "spin":
				text = fill(pick("spin", index), { direction: direction === "cw" ? "clockwise" : "counter-clockwise" });
				break;
			case "spout": {
				const stolen = e.afterScoreBy !== e.side;
				text = fill(pick(stolen ? "spoutStolen" : e.contested ? "spoutContested" : "spoutUncontested", index), {
					player: name(e.player),
					team: teamName(e.side),
					lip: e.secondsLipToFirstTouch.toFixed(1),
				});
				break;
			}
			case "pass":
				text = fill(pick(e.complete ? "pass" : "passFail", index), { from: name(e.from), to: name(e.to), dist: e.distanceM.toFixed(0) });
				break;
			case "wallPass":
				text = fill(pick(e.complete ? "wallPass" : "wallPassFail", index), { from: name(e.from), to: name(e.to), clock: clockWord(e.copingBearing) });
				break;
			case "catch":
				if (!e.loose) return;
				text = fill(pick("catchLoose", index), { player: name(e.player), zone: zoneWord(e.radiusM) });
				break;
			case "drop":
				return;
			case "release":
				text = fill(pick("release", index), { player: name(e.player) });
				break;
			case "recover":
				text = fill(pick("recover", index), { player: name(e.player) });
				break;
			case "carry":
				text = fill(pick("carry", index), { player: name(e.player), steps: e.steps, zone: zoneWord(e.toRadiusM) });
				break;
			case "score": {
				const slots = {
					player: name(e.player),
					team: teamName(e.side),
					radius: metres(e.radiusM),
					edge: edgeWord(e.offsetDeg),
					clock: clockWord(e.headingAtEntry),
					points: e.points,
					role: roleOf(e.player, e.radiusM, 0, e.heading),
				};
				const bank: BankId = e.kicked ? "scoreKicked" : e.deflected ? "scoreDeflected" : e.tipped ? "scoreTipped" : e.points > 1 ? "score2" : "score1";
				// This score counts toward the run before the line is chosen, so the
				// third unanswered score is the first one the call names as a run.
				if (runSide === e.side) runLength += 1;
				else {
					runSide = e.side;
					runLength = 1;
				}
				text = fill(pick(bank, index, situationOf(e, e.side)), slots);
				if (e.assist) text += ` Assist ${name(e.assist)}.`;
				if (e.wall) text += " Off the coping.";
				break;
			}
			case "shot": {
				const slots = { player: name(e.player), radius: metres(e.radiusM), edge: edgeWord(e.offsetDeg), blocker: e.blocker ? name(e.blocker) : "a defender", other: teamName(other(e.side)) };
				const bank: BankId =
					e.outcome === "blocked_warden" ? "shotBlockedWarden" : e.outcome === "blocked_other" ? "shotBlockedOther" : e.outcome === "rim" ? "shotRim" : e.outcome === "miss_short" ? "shotShort" : "shotWide";
				text = fill(pick(bank, index, situationOf(e)), slots);
				if (e.outcome === "blocked_warden") highlight = true;
				break;
			}
			case "stillShot":
				text = fill(pick(e.made ? "stillMade" : "stillMissed", index), { player: name(e.shooter) });
				break;
			case "turnover": {
				const slots = { player: name(e.player), by: e.by ? name(e.by) : "the defence", team: teamName(e.side), other: teamName(other(e.side)) };
				const bank: BankId =
					e.cause === "intercept" ? "turnoverIntercept" : e.cause === "strip" ? "turnoverStrip" : e.cause === "steps" ? "turnoverSteps" : e.cause === "seconds" ? "turnoverSeconds" : e.cause === "coping_out" ? "turnoverCoping" : "turnoverSpout";
				if (e.cause === "intercept" || e.cause === "strip") highlight = true;
				text = fill(pick(bank, index), slots);
				break;
			}
			case "foul": {
				// Four-and-four and four seconds are a foul and a turnover on the same beat;
				// the turnover line carries the whole call so the two do not double up.
				if (e.type === "steps" || e.type === "seconds") return;
				// The Arbiter's signal, held for advantage, is the next event on the stream.
				const next = events[index + 1];
				const held = next?.kind === "advantage" && !next.lapsed && next.side === other(e.side);
				const slots = {
					offender: name(e.offender),
					victim: e.victim ? name(e.victim) : "",
					verb: FOUL_VERB[e.type],
					foul: FOUL_WORD[e.type],
					foulLower: foulPhrase(e.type),
					type: e.type,
					team: teamName(e.side),
					other: teamName(other(e.side)),
				};
				const bank: BankId = e.type === "crowding" ? "crowding" : e.victim ? "foulWithVictim" : "foulNoVictim";
				if (e.class === "major") highlight = true;
				text = `${fill(pick(bank, index), slots)} ${sanctionText(e, slots.offender, slots.other, e.advantage === true || held)}`;
				break;
			}
			case "advantage":
				if (!e.lapsed) return;
				text = pick("advantageLapsed", index);
				break;
			case "freePass":
				text = fill(pick("freePass", index), { taker: name(e.taker), team: teamName(e.side), zone: zoneWord(e.radiusM) });
				break;
			case "spoutRestart":
				text = "Spout restart.";
				break;
			case "clockStop":
				// A major foul is emitted foul-then-stoppage, so a bare "clock stopped: major
				// foul" only ever repeats the sanction the foul call just gave -- and, being
				// last, it is the line a one-line ticker shows instead of the call. The other
				// stoppages have no line of their own and keep theirs.
				if (e.reason === "majorFoul") return;
				text = fill(pick("clockStop", index), { reason: e.reason === "copingOut" ? "ball over the coping" : e.reason });
				break;
			case "clockStart":
				text = pick("clockStart", index);
				break;
			case "band":
				text = fill(pick(e.botched ? "bandBotched" : "band", index), { outgoing: name(e.outgoing), incoming: name(e.incoming) });
				break;
			case "sub":
				text = fill(pick("sub", index), { team: teamName(e.side), in: name(e.in), out: name(e.out) });
				break;
			case "play":
				return;
			case "plan":
				if (e.notes.length === 0) return;
				text = `${teamName(e.side)} bench: ${e.notes.join("; ")}.`;
				break;
			case "exclusionStart":
				return;
			case "exclusionEnd":
				text = fill(pick("exclusionEnd", index), { player: name(e.player), team: teamName(e.side) });
				break;
			case "dismissal":
				text = fill(pick("dismissal", index), { player: name(e.player), team: teamName(e.side) });
				break;
			case "injury":
				text = `${name(e.player)} is hurt (${e.severity}).`;
				break;
			case "turnEnd":
				text = fill(pick("turnEnd", index), { turnName: e.turn <= 3 ? `Turn ${e.turn}` : e.turn === 4 ? "the Sudden Turn" : "the shootout", home: opts.homeName, away: opts.awayName, hs: e.score[0], as: e.score[1] });
				break;
			case "matchEnd":
				text = fill(pick("matchEnd", index), { home: opts.homeName, away: opts.awayName, hs: e.score[0], as: e.score[1], method: e.method === "regulation" ? "regulation" : e.method === "suddenTurn" ? "the Sudden Turn" : "a Still Shot shootout" });
				break;
		}
		emit(e, text, highlight);
		// Lead tracking after the line.
		if (e.score[0] !== lastScore[0] || e.score[1] !== lastScore[1]) {
			const margin = e.score[0] - e.score[1];
			const now: Side | null = margin > 0 ? "home" : margin < 0 ? "away" : null;
			if (now && leader && now !== leader) emit(e, fill(pick("leadChange", index), { team: teamName(now) }), true);
			else if (!now && leader && lastScore[0] !== lastScore[1]) emit(e, pick("tie", index), false);
			if (now) leader = now;
			lastScore = [e.score[0], e.score[1]];
		}
	});
	return out;
};

export const playByPlayText = (events: readonly MatchEvent[], opts: RenderOptions): string => renderPlayByPlay(events, opts).join("\n");

export const turnHeading = turnLabel;
