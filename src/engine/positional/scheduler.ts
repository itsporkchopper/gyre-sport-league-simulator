/**
 * Write authority: which module owns each mutable field of MatchState.
 *
 * Time advances only in loop.ts; every other module reads `t` and never adds
 * to it. This table is documentation enforced by review, as in mma-sim's
 * scheduler.ts, and the reason a Turn ends at exactly its length.
 */

export const WRITE_AUTHORITY = {
	"t/clock/heading/omega": "loop.ts (clock integrator)",
	"players.pos/vel/line.distance/zoneSec/orbit": "movement.ts (integrator)",
	"players.fatigue/orbitLoad": "movement.ts via tactics/fatigue.ts",
	"players.target/mode": "movement.ts (formation), roster.ts (gate), select.ts (carry)",
	ball: "loop.ts arrivals, actions/*.ts resolvers, restarts.ts",
	"score/possession": "loop.ts resolvers",
	"fouls/exclusions/dismissals": "fouls.ts",
	"stoppage/keepStopped": "restarts.ts",
	"teams.slots/bandHolder/onPitch/bench": "roster.ts",
	"teams.attackCall/defenceCall/currentPlay": "loop.ts possession start via tactics",
	"teams.runs/runNextT": "runs.ts, called by movement.ts; cleared at possession start by loop.ts",
	attrs: "frozen at createMatchState",
	telemetry: "observe.ts only",
} as const;
