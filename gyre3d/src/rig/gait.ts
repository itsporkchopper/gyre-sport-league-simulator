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
export function sampleFoot(phase: number, speed: number) {
 const { stride, duty, run, sprint } = gaitProfile(speed);
 const contact = phase < duty || speed < .01;
 const u = M.clamp((phase-duty)/(1-duty),0,1), stance = phase/duty;
 const travel = speed < .01 ? 0 : contact ? stride*(duty/2-phase) : hermite(-stride*duty/2,stride*duty/2,-stride*(1-duty),u);
 const recovery = Math.sin(Math.PI*u)**.75 * M.smoothstep(u,0,.08) * (1-M.smoothstep(u,.92,1));
 const lift = contact ? 0 : recovery * M.lerp(.17, M.lerp(.48,.58,sprint),run) * M.smoothstep(speed,0,1.2);
 // Positive pitch raises the toe. The render transform keeps the lowest sole corner on its target plane.
 const pitch = speed < .01 ? 0 : contact ? M.lerp(.20,.08,run)*(1-M.smoothstep(stance,0,.22)) - M.lerp(.35,.65,run)*M.smoothstep(stance,.65,1)
  : M.lerp(-M.lerp(.35,.65,run),M.lerp(.20,.08,run),M.smoothstep(u,.18,1));
 return { travel, lift, pitch: pitch * M.smoothstep(speed,0,.4), contact };
}
