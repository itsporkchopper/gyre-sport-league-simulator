/**
 * Every action's argument shape, in prose and by example.
 *
 * The observation ships the legal actions with these attached, so an agent
 * never has to guess a payload. The table is a `Record` over the action
 * union: adding an action without a hint is a compile error.
 */

import type { GameAction, GameActionType } from "./types";

export interface ActionHint {
	hint: string;
	example: GameAction;
}

export const HINTS: Record<GameActionType, ActionHint> = {
	setHumanTeam: { hint: "Manage club; null observes.", example: { type: "setHumanTeam", teamId: "t01" } },
	setLineup: {
		hint: "Pin your seven starters by slot and up to five on the bench { slots: {W,P1,P2,S1,S2,A,R}, bench?[] }; injured starters are replaced automatically on the day",
		example: { type: "setLineup", slots: { W: "t01-01", P1: "t01-02", P2: "t01-03", S1: "t01-04", S2: "t01-05", A: "t01-06", R: "t01-07" }, bench: ["t01-08", "t01-09", "t01-10", "t01-11", "t01-12"] },
	},
	clearLineup: { hint: "Return to the automatic depth chart", example: { type: "clearLineup" } },
	setTactics: {
		hint: "Set the coach { tactics: { tempo?: slow|balanced|fast, shots?: ones|balanced|twos, formation?: sweep|doubleShelf|highPivot|wideSweep, defence?: axis|shadeLead|press, spoutPress?: never|situational|always, bandSwitch?: never|loadOnly|eager, subs?: tight|balanced|deep, sixDrop?: S2|R, closingSeven?: id[7], stillShotOrder?: id[3], plan?: pins } }; {} clears",
		example: { type: "setTactics", tactics: { tempo: "fast", shots: "twos", defence: "shadeLead" } },
	},
	waive: { hint: "Release a rostered player { playerId }; half this season's amount stays on your cap", example: { type: "waive", playerId: "t01-14" } },
	signFreeAgent: { hint: "Sign an unsigned player at his ask { playerId, years? (1..4) }; needs cap space unless it is a minimum deal", example: { type: "signFreeAgent", playerId: "d2-0007", years: 2 } },
	resignDecision: { hint: "Answer the pending re-sign { playerId, keep }: keep him at the ask shown in pending, or let him walk", example: { type: "resignDecision", playerId: "t01-03", keep: true } },
	submitFaOffers: { hint: "Bid in this free-agency round { offers: [{ playerId, amount, years }] }; an empty list bids nothing and moves the round on", example: { type: "submitFaOffers", offers: [{ playerId: "d2-0003", amount: 6.5, years: 3 }] } },
	skipFreeAgency: { hint: "Sit out the remaining free-agency rounds", example: { type: "skipFreeAgency" } },
	draftPick: { hint: "Make your pick from pending.board { playerId }", example: { type: "draftPick", playerId: "d2-0001" } },
	evalTrade: { hint: "Price a trade { trade: { partnerTeamId, send, receive, sendPicks?, receivePicks? } }; the partner must gain +2 by its own window to accept", example: { type: "evalTrade", trade: { partnerTeamId: "t05", send: ["t01-09"], receive: ["t05-04"] } } },
	executeTrade: { hint: "Execute a trade the partner accepts { trade } (shape as evalTrade)", example: { type: "executeTrade", trade: { partnerTeamId: "t05", send: ["t01-09"], receive: ["t05-04"] } } },
	respondTradeOffer: { hint: "Answer a CPU club's open offer { offerId, accept }; see observe sections offers", example: { type: "respondTradeOffer", offerId: "o1-001", accept: true } },
	hireCoach: { hint: "Appoint a coach from the offseason pool { coachId }; see observe sections coaches", example: { type: "hireCoach", coachId: "c2-01" } },
	setAutoMode: { hint: "Let CPU policy answer your pending decisions so advance never stops { on }", example: { type: "setAutoMode", on: true } },
	setMatchPhysics: { hint: "Physics for every future fixture: gravity, m/s^2 (Earth 9.81, moon 1.62) and the Spout's ejection velocity -- exit elevation, deg (0 rolls the ball out) and exit speed, m/s (4.1 is 1.5). and how fast the Keep turns, rev/min (4.1 is 1). A number sets one, null clears it, an absent key leaves it alone { gravityMps2?, spoutElevationDeg?, spoutSpeedMps?, rotationRpm? }", example: { type: "setMatchPhysics", gravityMps2: 1.62 } },
};

export const actionHint = (type: GameActionType): ActionHint => HINTS[type];
