/**
 * The laws as pure functions, TDD section 7.
 *
 * The match loop calls these instead of inlining the laws so the Appendix B
 * worked scenarios test the exact code a match runs. Everything here is
 * RNG-free and total: given a small `RulingContext` value it returns a ruling.
 */

import type { ClockStopReason, FoulClass, FoulType, Sanction } from "../engine/events";

export interface Pos {
	r: number;
	bearing: number;
}

/** Everything the laws need to know to rule on one situation. */
export interface RulingContext {
	cinderRadiusM: number;
	ringRadiusM: number;
	collarRadiusM: number;
	cinderOccupancy: number;
	insidePoints: number;
	outsidePoints: number;
	practicalHalfAngleDeg: number;
}

export interface ShotValueInput {
	/** Radius of the shooter's last ground contact before release (law 4.2, 6.5). */
	releaseRadiusM: number;
	kicked: boolean;
	/** A defender's DELIBERATE act on the ball (law 4.4): palm, block. */
	defenderPropelled: boolean;
	/** A defender's incidental touch that did not redirect (law 4.3, B.1). */
	defenderTipped: boolean;
	stillShot: boolean;
}

export interface ShotValueRuling {
	points: number;
	deflected: boolean;
	tipped: boolean;
	kicked: boolean;
}

/** Laws 4.2, 4.3, 4.4, 9.4: what a ball that crosses the Window plane is worth. */
export const ruleShotValue = (ctx: RulingContext, s: ShotValueInput): ShotValueRuling => {
	if (s.stillShot) return { points: ctx.insidePoints, deflected: false, tipped: false, kicked: false };
	if (s.defenderPropelled) return { points: ctx.insidePoints, deflected: true, tipped: false, kicked: s.kicked };
	if (s.kicked) return { points: ctx.insidePoints, deflected: false, tipped: s.defenderTipped, kicked: true };
	const outside = s.releaseRadiusM > ctx.cinderRadiusM;
	return { points: outside ? ctx.outsidePoints : ctx.insidePoints, deflected: false, tipped: s.defenderTipped, kicked: false };
};

export interface OccupancyInput {
	/** Radii of this team's on-pitch players (feet). */
	radii: readonly number[];
	/** Whether the player under scrutiny is in possession or playing the ball. */
	playingBall: boolean;
	/** Whether the player is passing through without playing the ball (11.3 convention). */
	passingThrough: boolean;
	/** Whether the player is the band holder (law 5.2). */
	wearsBands: boolean;
	/** Radius of the player under scrutiny. */
	radiusM: number;
	/** Occupancy limits suspended for the restart window (laws 9.3, 9.4). */
	suspended: boolean;
	/** The player was pushed or fell in and is leaving by the shortest route (law 6.4). */
	forcedIn: boolean;
}

export type Crowding = { zone: "collar"; foulType: "plugging" } | { zone: "ring" | "cinder"; foulType: "crowding" };

/** Laws 5.1, 5.2, 6.1-6.5 and the 11.3 counting convention. */
export const ruleOccupancy = (ctx: RulingContext, o: OccupancyInput): Crowding | null => {
	if (o.radiusM <= ctx.collarRadiusM) return { zone: "collar", foulType: "plugging" };
	if (o.suspended || o.forcedIn) return null;
	const inRing = o.radiusM <= ctx.ringRadiusM;
	if (inRing) {
		if (!o.wearsBands) return { zone: "ring", foulType: "crowding" };
		const ringCount = o.radii.filter((r) => r > ctx.collarRadiusM && r <= ctx.ringRadiusM).length;
		if (ringCount > 1) return { zone: "ring", foulType: "crowding" };
	}
	if (o.radiusM <= ctx.cinderRadiusM) {
		const cinderCount = o.radii.filter((r) => r <= ctx.cinderRadiusM).length;
		if (cinderCount > ctx.cinderOccupancy) {
			// 11.3: a fourth player passing through, or arriving as one leaves, is left alone.
			if (o.passingThrough && !o.playingBall) return null;
			return { zone: "cinder", foulType: "crowding" };
		}
	}
	return null;
};

export interface FoulInput {
	type: FoulType;
	/** The fouled player was shooting or in the Cinder with the Window open on them (7.8 table). */
	victimShootingOrOpenInCinder: boolean;
	/** The foul directly prevented a shot (Crowding escalation). */
	preventedShot: boolean;
	/** Offender's major fouls before this one (law 8.1). */
	offenderPriorMajors: number;
	/** Offender's prior dissent/simulation fouls. */
	offenderPriorDissent: number;
	/** The victim's angular offset from the heading, deg. */
	victimOffsetDeg: number;
	/** Dismiss for high contact at the Arbiter's discretion. */
	highContactDismissal: boolean;
}

export interface FoulRuling {
	class: FoulClass;
	sanction: Sanction;
	inCone: boolean;
	exclusion: boolean;
	dismissal: boolean;
}

/** The section 7.8 table plus laws 8.1 and 8.2. */
export const classifyFoul = (ctx: RulingContext, f: FoulInput): FoulRuling => {
	const inCone = Math.abs(f.victimOffsetDeg) <= ctx.practicalHalfAngleDeg;
	let cls: FoulClass;
	switch (f.type) {
		case "steps":
		case "seconds":
		case "doubleRelease":
		case "footLift":
			cls = "minor";
			break;
		case "crowding":
			cls = f.preventedShot ? "major" : "minor";
			break;
		case "holding":
		case "pushing":
			cls = f.victimShootingOrOpenInCinder ? "major" : "minor";
			break;
		case "wardenContact":
		case "plugging":
		case "deadBallInterference":
		case "highContact":
			cls = "major";
			break;
		case "dissent":
		case "simulation":
			cls = f.offenderPriorDissent > 0 ? "major" : "minor";
			break;
	}
	if (cls === "minor") return { class: cls, sanction: "freePass", inCone, exclusion: false, dismissal: false };
	const dismissal = f.offenderPriorMajors >= 1 || (f.type === "highContact" && f.highContactDismissal);
	return {
		class: cls,
		sanction: dismissal ? "dismissal" : "stillShotExclusion",
		inCone,
		exclusion: true,
		dismissal,
	};
};

export interface StoppageInput {
	majorFoul: boolean;
	injury: boolean;
	ballOverCoping: boolean;
	apparatusFault: boolean;
}

/** Law 1.1: the clock stops only for these. */
export const ruleStoppage = (s: StoppageInput): ClockStopReason | null => {
	if (s.majorFoul) return "majorFoul";
	if (s.injury) return "injury";
	if (s.ballOverCoping) return "copingOut";
	if (s.apparatusFault) return "apparatus";
	return null;
};

export const ADVANTAGE_SECONDS = 4;

/** Law 8.2: advantage lapses after four seconds or when the ball changes hands. */
export const ruleAdvantageLapse = (sinceSec: number, ballChangedHands: boolean): boolean =>
	ballChangedHands || sinceSec >= ADVANTAGE_SECONDS;

/** Law 3.3: four seconds or four steps, whichever first. Returns the violation, if any. */
export const rulePossessionLimit = (
	heldSec: number,
	steps: number,
	limitSec: number,
	limitSteps: number,
): "seconds" | "steps" | null => {
	if (steps > limitSteps) return "steps";
	if (heldSec > limitSec) return "seconds";
	return null;
};
