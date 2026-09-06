import { MathUtils as M } from "three";

export const phaseOffset = (id: string) => {
 let hash = 2166136261;
 for (const char of id) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
 return (hash >>> 0) / 4294967296;
};
/** Full strides, not steps. Values are authoring choices guided by locomotion references. */
export function gaitProfile(speed: number) {
 const run = M.smoothstep(speed, 1.8, 2.8);
 const sprint = M.smoothstep(speed, 4, 8);
 const stride = speed < 1.4 ? Math.max(.12, speed / 1.4 * 1.45) : speed < 4 ? M.lerp(1.45, 2.5, (speed - 1.4) / 2.6) : M.lerp(2.5, 3.6, M.clamp((speed - 4) / 4, 0, 1));
 return { stride, run, sprint, duty: M.lerp(.62, M.lerp(.34, .24, sprint), run), cadence: speed > .01 ? 120 * speed / stride : 0 };
}
// Cubic Hermite preserves backward contact velocity into and out of swing.
const hermite = (a: number, b: number, tangent: number, u: number) => (2*u**3-3*u*u+1)*a + (u**3-2*u*u+u)*tangent + (-2*u**3+3*u*u)*b + (u**3-u*u)*tangent;
/** How much of the stance lies ahead of the hips at contact. Splitting it evenly
 * plants a running foot forty centimetres out in front on a nearly straight leg,
 * which is an overstride: a walker does reach the heel out, but a runner lands much
 * closer to underneath and spends the rest of the stance pushing behind. The stance
 * travel itself is unchanged, so the planted foot still holds still in the world. */
export const footLead = (run: number) => M.lerp(.50, .36, run);
export function sampleFoot(phase: number, speed: number) {
 const { stride, duty, run, sprint } = gaitProfile(speed);
 const contact = phase < duty || speed < .01;
 const u = M.clamp((phase-duty)/(1-duty),0,1), stance = phase/duty;
 const lead = footLead(run), ahead = stride*duty*lead, behind = stride*duty*(1-lead);
 const travel = speed < .01 ? 0 : contact ? stride*(duty*lead-phase) : hermite(-behind,ahead,-stride*(1-duty),u);
 // A swing foot leaves the ground behind the hip, peaks early while the knee is
 // still folded under the body, and is back down before it reaches the landing
 // point. A symmetric arch instead holds the foot near its highest point while the
 // leg is already reaching forward, which is the silhouette of a marching step.
 // The peak moves earlier and the arch narrows with speed, as the swing shortens.
 const skew = u ** (1/M.lerp(1.18, M.lerp(1.62, 1.92, sprint), run));
 const recovery = Math.sin(Math.PI*skew)**.9 * M.smoothstep(u,0,.06) * (1-M.smoothstep(u,.78,.97));
 const lift = contact ? 0 : recovery * M.lerp(.14, M.lerp(.30,.39,sprint),run) * M.smoothstep(speed,0,1.2);
 // Positive pitch raises the toe. The render transform keeps the lowest sole corner on its target plane.
 const pitch = speed < .01 ? 0 : contact ? M.lerp(.20,.08,run)*(1-M.smoothstep(stance,0,.22)) - M.lerp(.35,.65,run)*M.smoothstep(stance,.65,1)
  : M.lerp(-M.lerp(.35,.65,run),M.lerp(.20,.08,run),M.smoothstep(u,.18,1));
 return { travel, lift, pitch: pitch * M.smoothstep(speed,0,.4), contact };
}
