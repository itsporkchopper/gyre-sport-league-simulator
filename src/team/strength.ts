/**
 * Roster strength for the calibration harness: weighted mean role fit of the
 * starting seven. Wardens and shelf shooters carry a little more weight
 * because the Ring and the shelf are where the TDD says matches are decided.
 */

import { roleFit } from "./roles";
import { SLOT_IDS, SLOT_ROLE, type Team } from "./types";

const SLOT_WEIGHT = { W: 1.2, P1: 1, P2: 1, S1: 1.1, S2: 1.1, A: 1, R: 1 } as const;

export const teamStrength = (team: Team): number => {
	let sum = 0;
	let wsum = 0;
	for (const s of SLOT_IDS) {
		const id = team.depthChart.starters.slots[s];
		const a = team.attrs[id];
		if (!a) continue;
		sum += roleFit(a, SLOT_ROLE[s]) * SLOT_WEIGHT[s];
		wsum += SLOT_WEIGHT[s];
	}
	return wsum === 0 ? 0 : sum / wsum;
};
