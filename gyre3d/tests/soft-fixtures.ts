/** Snapshot literals for the soft-body tests. There are no recorded snapshots in the
 * rig suite; each test builds the two or three fields it is about and takes the rest
 * from here. */
import type { MatchSnapshot } from "../src/match";

type Player = MatchSnapshot["players"][number];
type Ball = MatchSnapshot["ball"];

export const player = (id: string, over: Partial<Player> = {}): Player => ({
	id, side: "home", pos: { x: 0, y: 0 }, vel: { x: 0, y: 0 }, onPitch: true, visible: true, isWarden: false,
	mode: "field" as Player["mode"], facing: 0, action: "idle", lift: 0, fatigue: 0, ...over,
});

export const ball = (over: Partial<Ball> = {}): Ball => ({
	kind: "dead", pos: null, height: 0, velocity: { x: 0, y: 0, z: 0 }, visible: false, carrier: null, gather: null, flight: null, ...over,
});

export const snapshot = (over: Partial<MatchSnapshot> = {}): MatchSnapshot => ({
	t: 10, elapsedSec: 10, phase: "play" as MatchSnapshot["phase"], turn: 1 as MatchSnapshot["turn"], clock: 10, heading: 0, direction: "cw",
	score: { home: 0, away: 0 }, ball: ball(), players: [], ...over,
});

export type Flight = NonNullable<Ball["flight"]>;
export const flight = (over: Partial<Flight> & Pick<Flight, "trajectory">): Flight => ({
	purpose: "pass", by: "thrower", intended: null, releaseT: over.trajectory![0]!.startT, arriveT: over.trajectory!.at(-1)!.endT, ...over,
});
