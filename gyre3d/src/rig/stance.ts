import { MathUtils as M, Quaternion, Vector3 } from "three";

export const STANCES = ["mark", "close", "press", "guard", "shield", "set", "show"] as const;
export type Stance = typeof STANCES[number];
export interface StanceLayer<T> { action: Stance; weight: number; at: T }
export interface RecordedStance extends StanceLayer<[number, number, number]> {
 /** The leading filter carries momentum when a transition is interrupted. */
 drive: number;
}
interface Intent {
 action?: string; pos: { x: number; y: number };
 engage?: { at: { x: number; y: number }; weight: number } | null;
}
const TAU = .14;
/** Words the engine says that are this rig's stance under another name. A cut is a show
 * made on the move and a turned marker is a mark he is losing: the engine separates them
 * because the broadcast needs to say which, and the body is the same either way, so the
 * pair must arrive here as one layer or the crossfade would blend a stance with itself.
 * The table is exported because `pose.ts` resolves the same aliases on the direct path. */
const ALIAS: Record<string, Stance> = { cut: "show", turned: "mark" };
export const stanceOf = (action?: string): string | undefined => action ? ALIAS[action] ?? action : action;

/** Two cascaded exponential filters give a critically damped arrival without
 * overshoot. Exact integration keeps the response independent of capture rate.
 * Targets belong to each duty: a fading shield still knows where its presser is. */
export function advanceStances(previous: RecordedStance[] | undefined, intent: Intent, dt: number): RecordedStance[] {
 const active = stanceOf(intent.action);
 return STANCES.flatMap(action => {
  // Asking for a pass has time to unfold and recover; urgent defensive duties keep
  // their quicker response. Both stages retain momentum when the intent changes.
  const tau = action === "show" ? .24 : TAU, decay = Math.exp(-dt / tau);
  const old = previous?.find(s => s.action === action);
  const target = action === active ? intent.engage : undefined;
  const goal = M.clamp(target?.weight ?? 0, 0, 1);
  if (!old && !goal) return [];
  const drive = previous ? goal + ((old?.drive ?? 0) - goal) * decay : goal;
  const weight = previous ? goal + ((old?.weight ?? 0) - goal + ((old?.drive ?? 0) - goal) * dt / tau) * decay : goal;
  if (weight < 1e-7 && drive < 1e-7) return [];
  let at: [number, number, number] = old ? [...old.at] : [target!.at.x, 0, -target!.at.y];
  if (old && target && (old.at[0] !== target.at.x || old.at[2] !== -target.at.y)) {
   // Turn around the athlete, not through them: a target changing sides must not
   // collapse to a zero direction and flip the hands in a single frame.
   const x = old.at[0] - intent.pos.x, z = old.at[2] + intent.pos.y;
   const tx = target.at.x - intent.pos.x, tz = -target.at.y + intent.pos.y;
   const angle = Math.atan2(z, x), next = Math.atan2(tz, tx);
   const delta = Math.atan2(Math.sin(next - angle), Math.cos(next - angle));
   const turn = angle + M.clamp(delta * (1 - Math.exp(-dt / .10)), -Math.PI * 2 * dt, Math.PI * 2 * dt);
   const radius = M.lerp(Math.hypot(x, z), Math.hypot(tx, tz), 1 - Math.exp(-dt / .10));
   at = [intent.pos.x + Math.cos(turn) * radius, 0, -intent.pos.y + Math.sin(turn) * radius];
  }
  return [{ action, weight, drive, at }];
 });
}

export function interpolateStances(a: RecordedStance[], b: RecordedStance[], alpha: number): RecordedStance[] {
 return STANCES.flatMap(action => {
  const x = a.find(s => s.action === action), y = b.find(s => s.action === action);
  if (!x && !y) return [];
  return [{ action, weight: M.lerp(x?.weight ?? 0, y?.weight ?? 0, alpha),
   drive: M.lerp(x?.drive ?? 0, y?.drive ?? 0, alpha),
   at: new Vector3(...(x ?? y)!.at).lerp(new Vector3(...(y ?? x)!.at), alpha).toArray() }];
 });
}

export const localStances = (layers: RecordedStance[], position: Vector3, inverse: Quaternion): StanceLayer<Vector3>[] =>
 layers.map(s => ({ action: s.action, weight: s.weight, at: new Vector3(...s.at).sub(position).applyQuaternion(inverse) }));
