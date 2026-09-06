/**
 * Sanctions, exclusions and dismissals, TDD section 7.8.
 *
 * A minor foul is a free pass with the clock running; a major stops the
 * clock, gives a Still Shot and sends the offender off for two minutes with
 * no replacement (10.3). A second major is a dismissal (8.1). The Arbiter may
 * hold a minor foul for advantage (8.2); that state lives here and lapses
 * in the loop. The classification itself is `rules/rulings.ts`.
 */

import type { FoulType, Side } from "../events";
import type { EventSink } from "../events";
import { classifyFoul, type RulingContext } from "../../rules/rulings";
import { offsetFromHeading } from "../../geometry/angles";
import { player, polarOf, radiusOf, otherSide, type MatchState, type PlayerLive } from "./state";
import { roleFit } from "../../team/roles";
import { startGateTransition } from "./movement";

export const rulingContext = (state: MatchState): RulingContext => ({
	cinderRadiusM: state.rs.cinderRadiusM,
	ringRadiusM: state.rs.ringRadiusM,
	collarRadiusM: state.rs.collarRadiusM,
	cinderOccupancy: state.rs.cinderOccupancy,
	insidePoints: state.rs.insidePoints,
	outsidePoints: state.rs.outsidePoints,
	practicalHalfAngleDeg: state.rs.practicalHalfAngleDeg,
});

export interface FoulOutcome {
	class: "minor" | "major";
	sanction: "freePass" | "stillShotExclusion" | "dismissal";
	inCone: boolean;
	fouledSide: Side;
	victim: PlayerLive | null;
}

export interface FoulOptions {
	victim: PlayerLive | null;
	type: FoulType;
	/**
	 * The first disjunct of TDD 7.8's holding/pushing escalation. Always false in
	 * this engine: a shot resolves the instant it is decided, so there is no state
	 * in which a player is mid-shot and can be fouled. The second disjunct -- in
	 * the Cinder with the Window open -- is derived below and is what enforces the
	 * law. Kept as a parameter so the rule reads as the TDD writes it.
	 */
	victimShooting: boolean;
	preventedShot: boolean;
	/** The foul was held for advantage and is being sanctioned late. */
	advantage?: true;
}

/** Classify and record a foul; the caller applies the restart. */
export const recordFoul = (state: MatchState, sink: EventSink, offender: PlayerLive, o: FoulOptions): FoulOutcome => {
	const victimOffset = o.victim ? offsetFromHeading(polarOf(o.victim.pos).bearing, state.heading, state.dir) : 180;
	const victimInCinder = o.victim ? radiusOf(o.victim.pos) <= state.rs.cinderRadiusM : false;
	const ruling = classifyFoul(rulingContext(state), {
		type: o.type,
		victimShootingOrOpenInCinder: o.victimShooting || (victimInCinder && Math.abs(victimOffset) <= state.rs.practicalHalfAngleDeg),
		preventedShot: o.preventedShot,
		offenderPriorMajors: offender.foulsMajor,
		offenderPriorDissent: offender.dissent,
		victimOffsetDeg: victimOffset,
		highContactDismissal: false,
	});
	if (ruling.class === "minor") offender.foulsMinor += 1;
	else offender.foulsMajor += 1;
	if (o.type === "dissent" || o.type === "simulation") offender.dissent += 1;
	sink.emit({
		kind: "foul",
		side: offender.side,
		offender: offender.id,
		...(o.victim ? { victim: o.victim.id } : {}),
		class: ruling.class,
		type: o.type,
		inCone: ruling.inCone,
		sanction: ruling.sanction === "stillShot" ? "stillShotExclusion" : ruling.sanction,
		...(o.advantage ? { advantage: true } : {}),
	});
	return {
		class: ruling.class,
		sanction: ruling.sanction === "stillShot" ? "stillShotExclusion" : ruling.sanction,
		inCone: ruling.inCone,
		fouledSide: otherSide(offender.side),
		victim: o.victim,
	};
};

/** Remove a player from the pitch for an exclusion or a dismissal; the slot stays vacant (10.3). */
export const removeFromPitch = (state: MatchState, sink: EventSink, p: PlayerLive, until: number | null): void => {
	const team = state.teams[p.side];
	if (p.isWarden) handBandsForExclusion(state, sink, p);
	p.onPitch = false;
	startGateTransition(state, p, "leaving");
	if (p.slot) team.slots[p.slot] = null;
	p.slot = null;
	team.onPitch = team.onPitch.filter((id) => id !== p.id);
	if (until === null) {
		p.dismissed = true;
		p.excludedUntilT = null;
	} else p.excludedUntilT = until;
	// Cancel any procedure involving this player.
	if (team.sub && (team.sub.out === p.id || team.sub.in === p.id)) team.sub = null;
	if (team.band && team.band.reason !== "exclusion" && (team.band.out === p.id || team.band.in === p.id)) team.band = null;
};

/** The excluded Warden meets a replacement outside the Ring before leaving through the gate. */
export const handBandsForExclusion = (state: MatchState, sink: EventSink, w: PlayerLive): void => {
	const team = state.teams[w.side];
	w.isWarden = false;
	team.bandHolder = null;
	const candidates = team.onPitch.map((id) => player(state, id)).filter((p) => p.id !== w.id && p.onPitch && p.mode !== "gate");
	if (candidates.length === 0) {
		team.bandHolder = null;
		return;
	}
	candidates.sort((a, b) => roleFit(b.attrs, "W") - roleFit(a.attrs, "W") || (a.id < b.id ? -1 : 1));
	team.band = { out: w.id, in: candidates[0]!.id, phase: "stepOut", startedT: state.elapsedSec, phaseT: state.elapsedSec, reason: "exclusion" };
};

export const exclusionLength = (state: MatchState): number => state.rs.exclusionSeconds;
