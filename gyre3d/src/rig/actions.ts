import { Quaternion, Vector3 } from "three";
import type { MatchSnapshot } from "../match";
import type { RecordedStance, StanceLayer } from "./stance";

type Point = [number, number, number];
export type ReleaseAction = "pass" | "wallPass" | "shot" | "releaseRecover";
export const isRelease = (action?: string): action is ReleaseAction =>
 ["pass", "wallPass", "shot", "releaseRecover"].includes(action ?? "");
interface TimedAction { startedAt: number }
interface RecordedRelease extends TimedAction {
 action: ReleaseAction; releaseT?: number; timeBase?: "elapsed";
 origin?: Point; direction?: Point; range?: number; set?: number;
 stances?: RecordedStance[];
}
interface RecordedContact extends TimedAction { at?: Point }
export interface RecordedActions {
 release?: RecordedRelease;
 block?: RecordedContact;
 strip?: RecordedContact;
}
export interface ActionLayers {
 release?: { action: ReleaseAction; age: number; origin?: Vector3; direction?: Vector3;
  range?: number; set?: number; stances?: StanceLayer<Vector3>[] };
 block?: { age: number; at?: Vector3 };
 strip?: { age: number; at?: Vector3 };
}
interface Actor {
 id: string; action?: string; visible: boolean;
 engage?: { at: { x: number; y: number }; weight: number } | null;
}
type Context = Pick<MatchSnapshot, "ball" | "t" | "elapsedSec">;
const alive = <T extends TimedAction>(action: T | undefined, time: number, duration: number): T | undefined =>
 action && time >= action.startedAt && time < action.startedAt + duration ? action : undefined;

/** Sample lifetimes on the film clock, never on render history. */
export function sampleActions(actions: RecordedActions | undefined, time: number): RecordedActions {
 return { release: alive(actions?.release, time, .35), block: alive(actions?.block, time, .25), strip: alive(actions?.strip, time, .35) };
}

/** Capture event context before the ball or action changes. Independent overlays
 * may finish together; a new event replaces only its own kind of overlay. */
export function recordActions(previous: RecordedActions | undefined, actor: Actor, previousAction: string | undefined,
 time: number, stances: RecordedStance[] | undefined, context?: Context): RecordedActions {
 if (!actor.visible || actor.action === "off" || actor.action === "procedure") return {};
 const actions = sampleActions(previous, time), flight = context?.ball.flight;
 const flightTime = flight?.timeBase === "elapsed" ? context!.elapsedSec : context?.t;
 if (isRelease(actor.action)) {
  const own = flight?.by === actor.id ? flight : undefined;
  const same = own ? previous?.release?.releaseT === own.releaseT && previous.release.timeBase === own.timeBase
   : previousAction === actor.action;
  if (!same) {
   const leg = own?.trajectory?.[0];
   actions.release = { action: actor.action, startedAt: own ? time - (flightTime! - own.releaseT) : time,
    releaseT: own?.releaseT, timeBase: own?.timeBase,
    origin: leg ? [leg.from.x, leg.startHeight, -leg.from.y] : undefined,
    direction: leg ? [leg.to.x - leg.from.x, leg.endHeight - leg.startHeight, -(leg.to.y - leg.from.y)] : undefined,
    range: leg ? Math.hypot(leg.to.x - leg.from.x, leg.to.y - leg.from.y) : undefined,
    set: own?.releasePlay?.set, stances: stances?.map(s => ({ ...s, at: [...s.at] })),
   };
  }
 }
 if (actor.action === "block") {
  const touch = flight?.touch?.by === actor.id && flight.touch.resolved ? flight.touch : undefined;
  const startedAt = touch ? time - (flightTime! - touch.atT) : time;
  if (touch ? !previous?.block || Math.abs(previous.block.startedAt - startedAt) > 1e-6 : previousAction !== "block") {
   const ball = context?.ball;
   actions.block = { startedAt, at: ball?.pos ? [ball.pos.x, ball.height, -ball.pos.y] : undefined };
  }
 }
 if (actor.action === "strip" && actor.engage) {
  const startedAt = time - (1 - actor.engage.weight) * .35;
  if (!previous?.strip || Math.abs(previous.strip.startedAt - startedAt) > 1e-6) {
   actions.strip = { startedAt, at: [actor.engage.at.x, 0, -actor.engage.at.y] };
  }
 }
 return sampleActions(actions, time);
}

/** World targets follow the moving athlete's frame; release stance targets were
 * already frozen locally at launch to preserve the carrying hand. */
export function localActions(recorded: RecordedActions, time: number, position: Vector3, inverse: Quaternion): ActionLayers {
 const { release, block, strip } = sampleActions(recorded, time);
 const local = (at?: Point) => at ? new Vector3(...at).sub(position).applyQuaternion(inverse) : undefined;
 return {
  release: release ? { action: release.action, age: time - release.startedAt,
   origin: local(release.origin), direction: release.direction ? new Vector3(...release.direction).applyQuaternion(inverse).normalize() : undefined,
   range: release.range, set: release.set,
   stances: release.stances?.map(s => ({ action: s.action, weight: s.weight, at: new Vector3(...s.at) })),
  } : undefined,
  block: block ? { age: time - block.startedAt, at: local(block.at) } : undefined,
  strip: strip ? { age: time - strip.startedAt, at: local(strip.at) } : undefined,
 };
}
