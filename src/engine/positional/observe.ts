/**
 * Telemetry observation: called once per tick after every draw. Reads state,
 * writes telemetry, draws nothing.
 */

import { offsetFromHeading, signedDelta } from "../../geometry/angles";
import { zoneOf } from "../../geometry/zones";
import type { MatchTelemetry, PossessionTrace } from "../telemetry";
import { onPitchPlayers, player, polarOf, radiusOf, wardenOf, type MatchState } from "./state";

export const observeTick = (tel: MatchTelemetry | undefined, state: MatchState, dt: number): void => {
	if (!tel) return;
	tel.ticks += 1;
	tel.dtSumSec += dt;
	if (dt > tel.maxDtSec) tel.maxDtSec = dt;
	tel.runningSec += dt;
	for (const side of ["home", "away"] as const) {
		const st = tel[side];
		let ring = 0;
		let cinder = 0;
		for (const p of onPitchPlayers(state, side)) {
			const r = radiusOf(p.pos);
			st.zoneSec[zoneOf(r, state.rs.zones)] += dt;
			if (r <= state.rs.ringRadiusM) ring += 1;
			if (r <= state.rs.cinderRadiusM) cinder += 1;
		}
		if (ring > 0) st.ringOccupancySec += dt;
		if (cinder > state.rs.cinderOccupancy) st.cinderOverOccupancySec += dt;
		const w = wardenOf(state, side);
		if (w && Math.abs(signedDelta(polarOf(w.pos).bearing, state.heading)) <= 15) st.wardenOnAxisSec += dt;
		if (state.possession.side === side) st.possessionSec += dt;
	}
	if (state.ball.kind === "held") {
		const c = player(state, state.ball.by);
		const off = offsetFromHeading(polarOf(c.pos).bearing, state.heading, state.dir);
		if (Math.abs(off) <= state.rs.practicalHalfAngleDeg) tel[c.side].coneOpenSec += dt;
	}
};

export const observePossessionEnd = (
	tel: MatchTelemetry | undefined,
	state: MatchState,
	endedBy: PossessionTrace["endedBy"],
): void => {
	if (!tel || !state.possession.side) return;
	const p = state.possession;
	const dtSec = state.t - p.startT;
	tel.possessions.push({
		side: p.side!,
		startT: p.startT,
		endT: state.t,
		turn: state.turn,
		startHeading: p.startHeading,
		revolutions: (dtSec * state.rs.rotationDegPerSec) / 360,
		endedBy,
		shots: p.shots,
		passes: p.passes,
		carrierOpenSec: p.openSec,
	});
};

export const observeTurnEnd = (tel: MatchTelemetry | undefined, state: MatchState): void => {
	if (!tel) return;
	for (const side of ["home", "away"] as const) {
		let deg = 0;
		for (const p of onPitchPlayers(state, side)) deg += p.line.wardenOrbitDeg;
		for (const id of state.teams[side].roster) {
			const p = player(state, id);
			if (!p.onPitch) deg += p.line.wardenOrbitDeg;
		}
		tel[side].wardenOrbitDegByTurn[state.turn - 1] = deg;
	}
};
