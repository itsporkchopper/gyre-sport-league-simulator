/**
 * The quick engine: a rating-based stand-in behind the frozen seam.
 *
 * A positional match costs several seconds of CPU; a 16-club double round
 * robin is 240 of them, and a league test that plays whole seasons cannot
 * afford that. Before this module existed the only `MatchEngine` was the
 * positional one, so nothing above the seam could be tested at season scale
 * and the driver had no "instant" mode. `quickEngine` produces a complete,
 * conservation-clean `MatchResult` (stat lines included, events omitted) in
 * well under a millisecond from the same `MatchRequest`, drawing only from
 * the `Rng` it is handed. It is a different engine (`gyre-quick`), so its
 * results never mix with positional fingerprints; the league layer treats
 * both through `MatchEngine` and never names either.
 *
 * Shape targets come from the measured 0.3.0 calibration (README): about 30
 * points and 22.5 scores a match, 1.34 points a score, one-point conversion
 * near 36%, two-point conversion near 17%, margin sd near 8.5, home win share
 * near 50%. Talent enters through the composites the seam carries; the
 * stronger roster wins about 80% of one-band-gapped pairings. Re-centre these
 * whenever the positional engine's calibration moves: a league that quick-sims
 * some matches and plays others must not tell them apart by the box score.
 */

import type { GyreComposites } from "../attributes/composites";
import type { Rng } from "../rng/Rng";
import { emptyPlayerLine, emptyTeamLine } from "../stats/fold";
import type { PlayerStatLine, TeamStatLine } from "../stats/types";
import { SLOT_IDS, type SlotId } from "../team/types";
import type { Side, TurnNumber } from "./events";
import { resolveRuleset } from "./ruleset";
import type { MatchEngine, MatchRequest, MatchResult, PlayerInput, TeamInput, TurnScore } from "./types";

export const QUICK_ENGINE_NAME = "gyre-quick";
export const QUICK_ENGINE_VERSION = "0.1.0";

/** Expected scores per team per regulation Turn at even talent (22.52 a match / 2 / 3). */
const SCORES_PER_TURN = 3.75;
/** Share of makes that are twos (50.2% of points from twos). */
const TWO_SHARE = 0.335;
const CONVERSION_1 = 0.358;
const CONVERSION_2 = 0.168;
/** Log-rate swing per composite point of attack-minus-defence gap. */
const TALENT_GAIN = 0.045;
/** Per-Turn multiplicative noise so scorelines vary beyond the Poisson. */
const FORM_SD = 0.18;
const TURNOVERS_PER_TURN = 4.2;
const PASSES_PER_TURN = 38;
const PASS_COMPLETION = 0.86;
const FOULS_PER_TURN = 2.6;
const MAJOR_SHARE = 0.2;
const STILL_SHOT_P = 0.72;

const SLOT_WEIGHT_SHOT: Record<SlotId, number> = { W: 0.04, P1: 0.16, P2: 0.16, S1: 0.24, S2: 0.24, A: 0.08, R: 0.08 };
const SLOT_WEIGHT_TWO: Record<SlotId, number> = { W: 0.01, P1: 0.08, P2: 0.08, S1: 0.36, S2: 0.36, A: 0.06, R: 0.05 };
const STARTER_SEC = 32 * 60;
const WARDEN_SEC = 26 * 60;

interface SideModel {
	input: TeamInput;
	attack: number;
	defence: number;
	starters: PlayerInput[];
	bench: PlayerInput[];
	byId: Map<string, PlayerInput>;
}

const mean = (xs: readonly number[]): number => (xs.length === 0 ? 0 : xs.reduce((s, x) => s + x, 0) / xs.length);

/*
 * Attack and defence read FIFTEEN of the seventeen composites between them.
 *
 * They used to read eight - shooting/range/passing/timing/playmaking and
 * ringDefence/lanePlay/fieldDefence - which meant `handling`, `pace`,
 * `conditioning`, `lateral`, `poise`, `temperament` and `frame` were never
 * consulted, and so catching, ballSecurity, groundBall, speed, acceleration,
 * endurance, orbitEndurance, discipline, aggression, workRate, strength and
 * height had literally no effect on a quick-sim season. A league that
 * quick-sims some matches and plays others must not tell them apart by the box
 * score, and it certainly must not tell them apart by which half of the rating
 * sheet it believes in. The original eight keep their relative ordering
 * (shooting still dominates attack, ringDefence still dominates defence); the
 * new terms are small because they are contributory, not decisive.
 *
 * The two composites still unread are deliberate, not oversights.
 * `steadiness` carries `consistency`, which buys within-roster spread rather
 * than a margin (night form is re-centred to a team mean of zero on purpose),
 * and this engine has no per-player variance channel to spend it in.
 * `robustness` carries `durability`, which is a between-match injury input
 * and is never read inside a match by either engine.
 */
const attackOf = (c: GyreComposites): number =>
	0.28 * c.shooting + 0.15 * c.range + 0.12 * c.passing + 0.12 * c.timing + 0.12 * c.playmaking + 0.1 * c.handling + 0.07 * c.pace + 0.02 * c.conditioning + 0.02 * c.poise;
const defenceOf = (c: GyreComposites): number =>
	0.29 * c.ringDefence + 0.22 * c.lanePlay + 0.22 * c.fieldDefence + 0.08 * c.lateral + 0.06 * c.frame + 0.05 * c.conditioning + 0.05 * c.temperament + 0.03 * c.poise;

const sideModel = (input: TeamInput): SideModel => {
	const byId = new Map(input.roster.map((p) => [p.playerId, p]));
	const starters = SLOT_IDS.map((s) => {
		const p = byId.get(input.lineup.slots[s]);
		if (!p) throw new Error(`quickEngine: ${input.teamId} lineup slot ${s} names no rostered player`);
		return p;
	});
	const starterIds = new Set(starters.map((p) => p.playerId));
	const bench = input.roster.filter((p) => !starterIds.has(p.playerId));
	const warden = byId.get(input.lineup.slots.W)!;
	const attack = mean(starters.map((p) => attackOf(p.composites)));
	const defence = 0.55 * defenceOf(warden.composites) + 0.45 * mean(starters.map((p) => defenceOf(p.composites)));
	return { input, attack, defence, starters, bench, byId };
};

const poisson = (rng: Rng, lambda: number): number => {
	if (lambda <= 0) return 0;
	const l = Math.exp(-lambda);
	let k = 0;
	let p = 1;
	do {
		k += 1;
		p *= rng.next();
	} while (p > l);
	return k - 1;
};

const binomial = (rng: Rng, n: number, p: number): number => {
	let k = 0;
	for (let i = 0; i < n; i++) if (rng.next() < p) k += 1;
	return k;
};

interface TurnTally {
	scores1: number;
	scores2: number;
	shots1: number;
	shots2: number;
	points: number;
}

const playTurn = (rng: Rng, us: SideModel, them: SideModel, seconds: number, suddenDeath: boolean): TurnTally => {
	const rate = SCORES_PER_TURN * (seconds / 900) * Math.exp(TALENT_GAIN * (us.attack - them.defence)) * Math.exp(rng.gauss(0, FORM_SD));
	let scores = poisson(rng, rate);
	if (suddenDeath) scores = Math.min(scores, 1);
	const scores2 = binomial(rng, scores, TWO_SHARE);
	const scores1 = scores - scores2;
	const shots1 = scores1 + poisson(rng, (scores1 + 0.5) * ((1 - CONVERSION_1) / CONVERSION_1));
	const shots2 = scores2 + poisson(rng, (scores2 + 0.5) * ((1 - CONVERSION_2) / CONVERSION_2));
	return { scores1, scores2, shots1, shots2, points: scores1 + 2 * scores2 };
};

const weightedSlotPick = (rng: Rng, weights: Record<SlotId, number>): SlotId => rng.weightedPick(SLOT_IDS, SLOT_IDS.map((s) => weights[s]));

interface Lines {
	team: TeamStatLine;
	players: Map<string, PlayerStatLine>;
	wardenId: string;
}

const openLines = (side: Side, m: SideModel): Lines => {
	const team = emptyTeamLine(side, m.input.teamId);
	const players = new Map<string, PlayerStatLine>();
	const starterIds = new Set(m.starters.map((p) => p.playerId));
	for (const p of m.input.roster) players.set(p.playerId, emptyPlayerLine(p.playerId, side, starterIds.has(p.playerId)));
	return { team, players, wardenId: m.input.lineup.slots.W };
};

const creditTurn = (rng: Rng, m: SideModel, lines: Lines, tally: TurnTally, turnSeconds: number, opp: Lines, sudden: boolean): void => {
	const { team } = lines;
	const slotPlayer = (s: SlotId): PlayerStatLine => lines.players.get(m.input.lineup.slots[s])!;
	const credit = (value: 1 | 2, made: boolean): void => {
		const slot = weightedSlotPick(rng, value === 2 ? SLOT_WEIGHT_TWO : SLOT_WEIGHT_SHOT);
		const p = slotPlayer(slot);
		const inCone = rng.chance(0.35);
		p.shots += 1;
		team.shots += 1;
		if (value === 1) {
			p.shots1 += 1;
			team.shots1 += 1;
		} else {
			p.shots2 += 1;
			team.shots2 += 1;
		}
		if (inCone) {
			p.shotsInCone += 1;
			team.shotsInCone += 1;
		}
		if (rng.chance(0.55)) {
			p.shotsLeading += 1;
			team.shotsLeading += 1;
		} else {
			p.shotsTrailing += 1;
			team.shotsTrailing += 1;
		}
		if (made) {
			p.scores += 1;
			team.scores += 1;
			if (value === 1) {
				p.scores1 += 1;
				team.scores1 += 1;
			} else {
				p.scores2 += 1;
				team.scores2 += 1;
			}
			p.points += value;
			team.points += value;
			if (inCone) {
				p.scoresInCone += 1;
				team.scoresInCone += 1;
			}
			if (rng.chance(0.62)) {
				const a = slotPlayer(rng.weightedPick(SLOT_IDS, [0.05, 0.2, 0.2, 0.1, 0.1, 0.15, 0.2]));
				if (a.playerId !== p.playerId) {
					a.assists += 1;
					team.assists += 1;
				}
			}
		} else {
			const outcome = rng.weightedPick(["miss_wide", "miss_short", "blocked_warden", "blocked_other", "rim"] as const, [0.34, 0.16, 0.3, 0.06, 0.14]);
			p.missesBy[outcome] += 1;
			team.missesBy[outcome] += 1;
			if (outcome === "blocked_warden") {
				const w = opp.players.get(oppWarden(opp))!;
				w.blocks += 1;
				w.blocksAsWarden += 1;
				opp.team.blocks += 1;
				opp.team.blocksAsWarden += 1;
			} else if (outcome === "blocked_other") {
				const b = opp.players.get(pickStarter(rng, opp))!;
				b.blocks += 1;
				opp.team.blocks += 1;
			}
		}
	};
	for (let i = 0; i < tally.scores1; i++) credit(1, true);
	for (let i = 0; i < tally.shots1 - tally.scores1; i++) credit(1, false);
	for (let i = 0; i < tally.scores2; i++) credit(2, true);
	for (let i = 0; i < tally.shots2 - tally.scores2; i++) credit(2, false);

	const scale = turnSeconds / 900;
	const turnovers = poisson(rng, TURNOVERS_PER_TURN * scale);
	for (let i = 0; i < turnovers; i++) {
		const p = slotPlayer(weightedSlotPick(rng, { W: 0.05, P1: 0.15, P2: 0.15, S1: 0.15, S2: 0.15, A: 0.15, R: 0.2 }));
		const cause = rng.weightedPick(["intercept", "strip", "steps", "seconds", "double_release", "coping_out", "spout_lost"] as const, [0.3, 0.25, 0.1, 0.11, 0.04, 0.05, 0.15]);
		p.turnovers += 1;
		p.turnoversBy[cause] += 1;
		team.turnovers += 1;
		team.turnoversBy[cause] += 1;
		if (cause === "intercept" || cause === "strip") {
			const d = opp.players.get(pickStarter(rng, opp))!;
			if (cause === "intercept") {
				d.intercepts += 1;
				opp.team.intercepts += 1;
			} else {
				d.strips += 1;
				opp.team.strips += 1;
			}
		}
	}
	const passes = poisson(rng, PASSES_PER_TURN * scale);
	for (let i = 0; i < passes; i++) {
		const p = slotPlayer(weightedSlotPick(rng, { W: 0.08, P1: 0.16, P2: 0.16, S1: 0.12, S2: 0.12, A: 0.16, R: 0.2 }));
		const wall = rng.chance(0.08);
		const complete = rng.chance(wall ? 0.67 : PASS_COMPLETION);
		p.passes += 1;
		team.passes += 1;
		if (complete) {
			p.passesComplete += 1;
			team.passesComplete += 1;
		}
		if (wall) {
			p.wallPasses += 1;
			team.wallPasses += 1;
			if (complete) {
				p.wallPassesComplete += 1;
				team.wallPassesComplete += 1;
			}
		}
	}
	const fouls = poisson(rng, FOULS_PER_TURN * scale);
	for (let i = 0; i < fouls; i++) {
		const p = slotPlayer(weightedSlotPick(rng, { W: 0.18, P1: 0.18, P2: 0.18, S1: 0.1, S2: 0.1, A: 0.14, R: 0.12 }));
		const major = rng.chance(MAJOR_SHARE);
		const type = major
			? rng.weightedPick(["holding", "pushing", "crowding", "plugging"] as const, [0.4, 0.3, 0.2, 0.1])
			: rng.weightedPick(["holding", "pushing", "crowding", "steps", "seconds"] as const, [0.35, 0.3, 0.15, 0.1, 0.1]);
		p.fouls += 1;
		p.foulsBy[type] += 1;
		team.fouls += 1;
		team.foulsBy[type] += 1;
		if (major) {
			p.foulsMajor += 1;
			team.foulsMajor += 1;
			p.exclusions += 1;
			team.exclusions += 1;
			if (p.foulsMajor >= 2 && !p.dismissed) {
				p.dismissed = true;
				team.dismissals += 1;
			}
			if (rng.chance(0.45)) {
				p.foulsInCone += 1;
				team.foulsInCone += 1;
			}
			// A major awards the opponent a Still Shot (law 8.1).
			const shooter = opp.players.get(pickStarter(rng, opp))!;
			shooter.stillShotAttempts += 1;
			opp.team.stillShotAttempts += 1;
			// In a Sudden Turn the first score ends play, so a Still Shot make is not modelled there.
			if (!sudden && rng.chance(STILL_SHOT_P)) {
				shooter.stillShotMade += 1;
				opp.team.stillShotMade += 1;
				shooter.scores += 1;
				shooter.scores1 += 1;
				shooter.shots += 1;
				shooter.shots1 += 1;
				shooter.points += 1;
				opp.team.scores += 1;
				opp.team.scores1 += 1;
				opp.team.shots += 1;
				opp.team.shots1 += 1;
				opp.team.points += 1;
				opp.team.pointsByTurn[opp.team.pointsByTurn.length - 1] = (opp.team.pointsByTurn[opp.team.pointsByTurn.length - 1] ?? 0) + 1;
				if (rng.chance(0.5)) {
					shooter.shotsLeading += 1;
					opp.team.shotsLeading += 1;
				} else {
					shooter.shotsTrailing += 1;
					opp.team.shotsTrailing += 1;
				}
			} else {
				shooter.shots += 1;
				shooter.shots1 += 1;
				shooter.missesBy.rim += 1;
				opp.team.shots += 1;
				opp.team.shots1 += 1;
				opp.team.missesBy.rim += 1;
				if (rng.chance(0.5)) {
					shooter.shotsLeading += 1;
					opp.team.shotsLeading += 1;
				} else {
					shooter.shotsTrailing += 1;
					opp.team.shotsTrailing += 1;
				}
			}
		} else {
			p.foulsMinor += 1;
			team.foulsMinor += 1;
		}
	}
	team.possessions += Math.round(30 * scale + rng.gauss(0, 2));
	team.possessionSec += Math.round(turnSeconds * 0.5);
	team.possessionRevolutions += Math.round((turnSeconds / 60) * 0.5 * 100) / 100;
	team.wardenOrbitDegByTurn.push(Math.round(360 * 10 * scale + rng.gauss(0, 200)));
};

const oppWarden = (l: Lines): string => l.wardenId;

const pickStarter = (rng: Rng, l: Lines): string => {
	const starters = [...l.players.values()].filter((p) => p.started);
	return rng.pick(starters).playerId;
};

const finishMinutes = (m: SideModel, lines: Lines, totalSec: number): void => {
	const scale = totalSec / 2700;
	const wardenId = m.input.lineup.slots.W;
	const benchShare = m.bench.length > 0 ? (7 * 2700 - 6 * STARTER_SEC - WARDEN_SEC) / m.bench.length : 0;
	for (const p of lines.players.values()) {
		const target = p.playerId === wardenId ? WARDEN_SEC : p.started ? STARTER_SEC : benchShare;
		p.secondsPlayed = Math.round(target * scale);
		p.minutes = Math.round(p.secondsPlayed / 60);
		p.distanceM = Math.round(p.secondsPlayed * 1.35);
		p.zoneSec.field = Math.round(p.secondsPlayed * 0.5);
		p.zoneSec.cinder = Math.round(p.secondsPlayed * 0.3);
		p.zoneSec.verge = p.secondsPlayed - p.zoneSec.field - p.zoneSec.cinder;
		if (p.playerId === wardenId) {
			p.secondsAsWarden = p.secondsPlayed;
			p.wardenOrbitDeg = lines.team.wardenOrbitDegByTurn.reduce((s, x) => s + x, 0);
			p.zoneSec.ring = p.secondsPlayed;
			p.zoneSec.field = 0;
			p.zoneSec.cinder = 0;
			p.zoneSec.verge = 0;
		}
	}
	lines.team.ownScores = lines.team.scores;
	lines.team.subs = m.bench.length > 0 ? 6 : 0;
};

const plusMinus = (lines: Lines, margin: number): void => {
	for (const p of lines.players.values()) p.plusMinus = p.started ? margin : Math.round(margin * 0.3);
};

const spouts = (rng: Rng, us: Lines, them: Lines): void => {
	// Own retention about 60%; the rest are collected by the opponent.
	const ownKept = binomial(rng, us.team.scores, 0.6);
	us.team.ownSpoutsCollected = ownKept;
	them.team.oppSpoutsCollected = ownKept === us.team.scores ? 0 : Math.min(us.team.scores - ownKept, binomial(rng, us.team.scores - ownKept, 0.7));
	us.team.oppScores = them.team.scores;
	const collectors = [...us.players.values()].filter((p) => p.started);
	for (let i = 0; i < ownKept; i++) {
		const p = rng.pick(collectors);
		p.spoutsCollected += 1;
		p.spoutsCollectedOwn += 1;
	}
	us.team.spoutsCollected += ownKept;
};

const simulate = (request: MatchRequest, rng: Rng): MatchResult => {
	const rngState = rng.getState();
	const rs = resolveRuleset(request.ruleset);
	const home = sideModel(request.home);
	const away = sideModel(request.away);
	const hl = openLines("home", home);
	const al = openLines("away", away);
	const byTurn: TurnScore[] = [];
	let durationSec = 0;
	let method: MatchResult["method"] = "regulation";
	const turns = rs.turns;
	const play = (turn: TurnNumber, seconds: number, sudden: boolean): void => {
		const th = playTurn(rng, home, away, seconds, sudden);
		const ta = playTurn(rng, away, home, seconds, sudden);
		if (sudden && th.points > 0 && ta.points > 0) {
			// First score wins: the coin decides who got there.
			if (rng.chance(0.5)) ta.points = ta.scores1 = ta.scores2 = 0;
			else th.points = th.scores1 = th.scores2 = 0;
			th.shots1 = Math.max(th.shots1, th.scores1);
			th.shots2 = Math.max(th.shots2, th.scores2);
			ta.shots1 = Math.max(ta.shots1, ta.scores1);
			ta.shots2 = Math.max(ta.shots2, ta.scores2);
		}
		const secs = sudden ? Math.round(rng.uniform(60, seconds)) : seconds;
		// Both Turn tallies are opened before either side is credited so a Still
		// Shot awarded against one side lands in the opponent's CURRENT Turn.
		hl.team.pointsByTurn.push(th.points);
		al.team.pointsByTurn.push(ta.points);
		creditTurn(rng, home, hl, th, secs, al, sudden);
		creditTurn(rng, away, al, ta, secs, hl, sudden);
		const hp = hl.team.pointsByTurn[hl.team.pointsByTurn.length - 1] ?? 0;
		const ap = al.team.pointsByTurn[al.team.pointsByTurn.length - 1] ?? 0;
		byTurn.push({ turn, direction: turn === 2 ? "ccw" : "cw", home: hp, away: ap, seconds: secs });
		durationSec += secs;
	};
	for (let t = 1; t <= turns; t++) play(t as TurnNumber, rs.turnSeconds, false);
	if (hl.team.points === al.team.points) {
		method = "suddenTurn";
		play(4, rs.suddenTurnMaxSeconds, true);
		if (hl.team.points === al.team.points) {
			method = "shootout";
			let hs = 0;
			let as = 0;
			const hShooters = home.starters.slice(0, 3);
			const aShooters = away.starters.slice(0, 3);
			const shoot = (l: Lines, shooter: PlayerInput): boolean => {
				const p = l.players.get(shooter.playerId)!;
				p.stillShotAttempts += 1;
				l.team.stillShotAttempts += 1;
				const made = rng.chance(STILL_SHOT_P);
				if (made) {
					p.stillShotMade += 1;
					l.team.stillShotMade += 1;
				}
				return made;
			};
			let round = 0;
			for (;;) {
				const h = hShooters[round % 3]!;
				const a = aShooters[round % 3]!;
				if (shoot(hl, h)) hs += 1;
				if (shoot(al, a)) as += 1;
				round += 1;
				if (round >= 3 && hs !== as) break;
				if (round > 12) {
					hs += 1;
					break;
				}
			}
			// Shootout makes are scored one point each, credited to the round winner's tally (law 1.4).
			const winner: Side = hs > as ? "home" : "away";
			const wl = winner === "home" ? hl : al;
			const shooters = winner === "home" ? hShooters : aShooters;
			const p = wl.players.get(shooters[0]!.playerId)!;
			p.points += 1;
			p.scores += 1;
			p.scores1 += 1;
			p.shots += 1;
			p.shots1 += 1;
			p.shotsLeading += 1;
			wl.team.points += 1;
			wl.team.scores += 1;
			wl.team.scores1 += 1;
			wl.team.shots += 1;
			wl.team.shots1 += 1;
			wl.team.shotsLeading += 1;
			wl.team.pointsByTurn.push(1);
			(winner === "home" ? al : hl).team.pointsByTurn.push(0);
			byTurn.push({ turn: 5, direction: "cw", home: winner === "home" ? 1 : 0, away: winner === "away" ? 1 : 0, seconds: 0 });
		}
	}
	finishMinutes(home, hl, durationSec);
	finishMinutes(away, al, durationSec);
	spouts(rng, hl, al);
	spouts(rng, al, hl);
	const margin = hl.team.points - al.team.points;
	plusMinus(hl, margin);
	plusMinus(al, -margin);
	hl.team.biggestLead = Math.max(0, margin, ...byTurn.map((b) => b.home - b.away));
	al.team.biggestLead = Math.max(0, -margin, ...byTurn.map((b) => b.away - b.home));
	hl.team.leadChanges = al.team.leadChanges = Math.min(byTurn.length, poisson(rng, 2.2));
	const players = [...hl.players.values(), ...al.players.values()];
	return {
		matchId: request.matchId,
		engine: QUICK_ENGINE_NAME,
		engineVersion: QUICK_ENGINE_VERSION,
		home: hl.team,
		away: al.team,
		players,
		score: { home: hl.team.points, away: al.team.points },
		byTurn,
		winner: margin > 0 ? "home" : "away",
		method,
		durationSec,
		replay: { rngState },
	};
};

export const quickEngine: MatchEngine = {
	name: QUICK_ENGINE_NAME,
	version: QUICK_ENGINE_VERSION,
	simulate,
};
