/**
 * The two gates on a cosmic night. They were padding with the word on it, the one flat yellow thing left in the room, and in
 * a colour that means the Window to everybody watching.
 *
 * Now they are airlocks, in the same lamps as the boards either side. Lights chase in to the doors, and the doors open for
 * whoever is coming over the wall, on a shaft in that side's colour that goes back into the stand. The shaft is worked out
 * from the lens, so it is as deep from the gantry as it is from the walkway.
 */
import type { Tracks } from "../film/tracks";
import { clamp, smooth } from "../film/film";
import { GATE, LANES } from "../led/layout";

export interface GateState { /** 0 shut, 1 wide open. */ open: number; /** Whose they are: 0 home, 1 away, -1 nobody's. */ side: number }
/** How long before and after somebody is on the wall the doors take, in film seconds. */
const LEAD = 0.9;
/** Twelve o'clock and six o'clock, from where everybody is and is about to be. */
export const gatesAt = (tracks: Tracks, sides: readonly number[], t: number): [GateState, GateState] => {
	const out: [GateState, GateState] = [{ open: 0, side: -1 }, { open: 0, side: -1 }];
	sides.forEach((side, r) => {
		const k = tracks.all[r];
		for (let j = -4; j <= 4; j++) {
			const u = Math.max(0, t + (j / 4) * LEAD); if (k.over(u) <= 0.01) continue; const x = k.px(u), z = k.pz(u); if (Math.abs(x) > 3.2) continue;
			const g = out[z < 0 ? 0 : 1], open = clamp(smooth(0, 0.75, 1 - Math.abs(j) / 4.5)); if (open > g.open) { g.open = open; g.side = side; }
		}
	});
	return out;
};

const f = (x: number): string => x.toFixed(4), HALF = GATE * LANES.coping.r, LAMPS = LANES.coping.dots / LANES.coping.h;
/** `on` comes back as how much of this is gate. `paint` is the padding's own colour, which has the word in it. */
export const CZ_GATE = /* glsl */`uniform vec4 uGate; uniform vec3 uStandC[4];
vec3 czGate(vec3 w,vec3 paint,out float on){
 float b=atan(w.x,-w.z), s=w.z<0.?0.:1.; vec2 q=vec2((s<.5?b:czWrap(b-3.14159265))*18.,w.y-.45), raw=q*${f(LAMPS)}; on=step(abs(q.x),${f(HALF)}); if(on<.5) return vec3(0.);
 vec2 lamp=fract(raw)-.5; float fw=fwidth(raw.y); q=(floor(raw)+.5)/${f(LAMPS)}; float t=uCos.w, open=s<.5?uGate.x:uGate.z, who=s<.5?uGate.y:uGate.w; vec3 C=who<-.5?vec3(.45,.10,1.55):who<.5?uStandC[0]*1.5+.05:uStandC[1]*1.5+.05, aqua=vec3(.04,1.10,1.45), pink=vec3(1.5,.09,.80), grape=vec3(.45,.10,1.55), c=vec3(.006,.003,.024);
 // The shaft behind the doors, seen from where the lens is.
 vec3 rd=normalize(w-cameraPosition), n=vec3(sin(b),0.,-cos(b)); vec2 lean=clamp(vec2(rd.x*cos(b)+rd.z*sin(b),rd.y)/max(dot(rd,n),.15),-2.5,2.5); float wide=1.32*open;
 if(open>.01){ vec3 in_=vec3(.004,.002,.02); for(int i=0;i<9;i++){ float z=fract(float(i)/9.-t*.35)*6.; vec2 p=q+lean*z; float d=max(abs(p.x)-1.32,abs(p.y)-.40), fog=exp(-z*.42); in_+=mix(C,vec3(1.3,1.3,1.6),.25*fog)*exp(-abs(d)*(60.-6.*z))*fog*1.5; } vec2 far=q+lean*6.; in_+=(C+.4)*exp(-length(far*vec2(.5,1.))*1.4)*.55; for(int i=0;i<3;i++){ float z=1.5+float(i)*1.5; vec2 g=(q+lean*z)*(4.-float(i)*.7)+vec2(0.,t*.3), h=floor(g), e=fract(g)-.5-(vec2(czh(h),czh(h+4.))-.5)*.6; in_+=vec3(.8,.9,1.6)*exp(-dot(e,e)*90.)*step(.6,czh(h+9.)); } c=in_; }
 // The doors: teeth down the seam, and lights that run in to it.
 float tooth=.075*(abs(fract(q.y*4.6)-.5)*4.-1.)*sign(q.x+.0001), d=abs(q.x-tooth*step(abs(q.x),1.7))-wide; if(d>0.||open<=.01){ vec2 a=abs(q); float fr=max(a.x-1.56,a.y-.34), run=fract(a.x*1.35+a.y*.9+t), v=exp(-abs(fract(a.x*1.35+a.y*1.1+t)-.5)*13.); vec3 dr=vec3(.016,.007,.055)+grape*.05*czn(q*vec2(3.,16.)); dr+=mix(aqua,pink,.5+.5*sin(a.x*3.-t*.8))*v*step(1.62,a.x)*1.35; dr+=mix(grape,C,open)*(exp(-abs(fr)*70.)*1.5+exp(-abs(fr)*14.)*.22); dr+=mix(aqua,C*1.2,open)*exp(-abs(d)*80.)*(open>.01?1.5:.55)*step(a.x,1.56);
  float word=(1.-smoothstep(.16,.46,paint.r))*step(a.x,1.5)*step(a.y,.36)*(1.-smoothstep(0.,.25,open)); dr=mix(dr,vec3(1.25,1.4,1.7)*(.80+.30*exp(-fract(t*2.)*4.)),word); dr+=aqua*.10*step(a.x,1.56)*step(a.y,.34)*exp(-abs(a.y)*3.); c=dr; }
 float dots=mix(smoothstep(.62,.30,length(lamp))*1.35,1.,smoothstep(.25,.8,fw)); return min(c,vec3(3.))*dots; }`;
