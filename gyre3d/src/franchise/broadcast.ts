/** League broadcasts render the worker's authoritative live fixture with a bounded replay buffer. */
import { Viewer } from "../viewer";
import type { CameraMode } from "../viewer";
import { CAMERA_GROUPS, CAMERA_LABELS } from "../camera";
import { PlaybackClock, ReplayBuffer } from "../playback";
import type { MatchRequest, MatchEvent, MatchSnapshot } from "../match";
import { renderPlayByPlay } from "../../../src/pbp/render";
import { foldContextOf, foldEvents } from "../../../src/stats/fold";
import { esc } from "./model";
export function startBroadcast(host: HTMLElement, request: MatchRequest, send: (until: number)=>void) {
	const roster=[...request.home.roster,...request.away.roster];
	host.innerHTML=`<div class="watch-heading"><div><span class="on-air"><i></i>Gyre League broadcast</span><h2>${esc(request.home.name)} <span>vs</span> ${esc(request.away.name)}</h2></div><button class="button secondary" id="watch-close">Leave broadcast</button></div><div class="watch-stage"><div id="league-arena"></div><div class="watch-score"><b>${esc(request.home.abbrev)} <span id="watch-home">0</span></b><div><small id="watch-turn">Turn 1</small><strong id="watch-clock">15:00</strong></div><b><span id="watch-away">0</span> ${esc(request.away.abbrev)}</b></div><p class="watch-state" id="watch-state">Preparing the opening spin</p></div><div class="watch-controls"><button class="button" id="watch-pause">Pause</button><button class="button secondary" id="watch-rewind">−10 seconds</button><label>Speed<select id="watch-speed"><option value="1">1×</option><option value="4">4×</option><option value="16" selected>16×</option><option value="64">64×</option></select></label><label>Camera<select id="watch-camera">${CAMERA_GROUPS.map(g=>`<optgroup label="${g.title}">${g.modes.map(m=>`<option value="${m}"${m==="auto" ? " selected" : ""}>${CAMERA_LABELS[m].split(" · ")[0]}</option>`).join("")}</optgroup>`).join("")}</select></label><button class="button secondary" id="watch-finish">Sim to final</button></div><label class="replay-label">Instant replay · last two minutes<input id="watch-scrub" type="range" min="0" max="1" step=".1" value="0"></label><div class="watch-analysis"><div><h3>Match totals</h3><div id="watch-totals"></div></div><div><h3>Live commentary</h3><ol id="watch-feed"></ol></div></div>`;
	const el=<T extends HTMLElement=HTMLElement>(id:string)=>host.querySelector<T>(`#${id}`)!;
	let viewer: Viewer | null = null;
	try { viewer=new Viewer(el("league-arena")); viewer.setMatch({seed:"league",matchSeed:"league",request}); }
	catch { el("league-arena").innerHTML=`<div class="arena-fallback"><p>3D rendering isn’t available in this browser.</p><p>The live score, statistics and commentary still follow your game.</p></div>`; }
	const buffer=new ReplayBuffer(), clock=new PlaybackClock(); clock.speed=16;
	let events:MatchEvent[]=[], pending=false, finished=false, disposed=false, skip=false, rewound=false, lastHud=0, raf=0;
	const more=()=>{if(disposed || finished || pending || clock.paused && !skip) return; if(!skip && buffer.end>clock.time+Math.max(3,clock.speed)) return; pending=true;send(buffer.end+12);};
	el("watch-pause").onclick=()=>{clock.paused=!clock.paused;el("watch-pause").textContent=clock.paused ? "Play" : "Pause";more();};
	el("watch-rewind").onclick=()=>{clock.seek(clock.time-10,buffer.start,buffer.end);rewound=true;};
	el<HTMLSelectElement>("watch-speed").onchange=e=>{clock.speed=Number((e.target as HTMLSelectElement).value);};
	el<HTMLSelectElement>("watch-camera").onchange=e=>viewer?.setCamera((e.target as HTMLSelectElement).value as CameraMode);
	el("watch-finish").onclick=()=>{skip=true;rewound=false;clock.paused=false;el("watch-pause").textContent="Pause";more();};
	el<HTMLInputElement>("watch-scrub").oninput=e=>{clock.seek(Number((e.target as HTMLInputElement).value),buffer.start,buffer.end);rewound=true;};
	function hud(s: MatchSnapshot) {
		el("watch-home").textContent=String(s.score.home); el("watch-away").textContent=String(s.score.away);
		el("watch-turn").textContent=s.turn===4 ? "Sudden Turn" : s.turn===5 ? "Shootout" : `Turn ${s.turn}`;
		el("watch-clock").textContent=`${Math.floor(s.clock/60).toString().padStart(2,"0")}:${Math.floor(s.clock%60).toString().padStart(2,"0")}`;
		const state=s.phase==="finished" ? "Final · recorded in your league" : skip ? "Simulating to the final whistle…" : clock.paused ? "Paused" : rewound ? "Instant replay" : s.phase==="interval" ? "Interval" : "In play";
		el("watch-state").textContent=viewer ? `${state} · ${viewer.shotLabel}` : state;
		const scrub=el<HTMLInputElement>("watch-scrub");scrub.min=String(buffer.start);scrub.max=String(buffer.end);scrub.value=String(clock.time);
		const visible=buffer.eventsAt(events,s.elapsedSec,s.phase==="finished");
		const lines=renderPlayByPlay(visible,{homeName:request.home.name,awayName:request.away.name,nameOf:id=>roster.find(p=>p.playerId===id)?.name ?? id,mode:"highlights"});
		el("watch-feed").innerHTML=lines.slice(-8).reverse().map(l=>`<li>${esc(l)}</li>`).join("");
		const stats=foldEvents(visible,foldContextOf(request));
		el("watch-totals").innerHTML=([["Shots","shots"],["Passes","passesComplete"],["Turnovers","turnovers"],["Blocks","blocks"],["Fouls","fouls"]] as const).map(([label,key])=>`<div class="stat-pair"><b>${stats.home[key]}</b><span>${label}</span><b>${stats.away[key]}</b></div>`).join("");
	}
	function tick(now:number) { if(disposed)return; clock.tick(now,buffer.end); if(rewound && clock.time>=buffer.end-0.1) rewound=false; const s=buffer.sample(clock.time);if(s){viewer?.render(s,now,{events,replay:rewound});if(now-lastHud>300){hud(s);lastHud=now;}}more();raf=requestAnimationFrame(tick); }
	raf=requestAnimationFrame(tick);more();
	return {
		append(data:{frames:MatchSnapshot[];events:MatchEvent[];finished:boolean}) {pending=false;buffer.append(data.frames,clock.time);events.push(...data.events);finished=data.finished;if(skip){clock.time=buffer.end;}more();},
		dispose(){disposed=true;cancelAnimationFrame(raf);viewer?.dispose();},
		get finished(){return finished;},
	};
}
