import "./style.css";
import { CLIPS, sampleClip, clipDuration, loops, keyframes } from "./clips";
import { LabStage, CAMERAS } from "./stage";
import type { CameraName } from "./stage";
import { kitFor } from "../kit";
import { gaitProfile } from "../rig/gait";
import { solvePose } from "../rig/pose";
import { Vector3 } from "three";
import type { Pose } from "../rig/pose";

const params = new URLSearchParams(location.search);
const finite = (key: string, fallback: number, min: number, max: number) => {
 const raw = params.get(key), value = raw === null ? fallback : Number(raw);
 return Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : fallback;
};
const initialClip = params.get("clip") ?? "steadyRun";
const state = {
 clip: initialClip in CLIPS ? initialClip : "steadyRun",
 camera: (params.get("camera") ?? "quarter") as CameraName,
 time: 0, speed: 4, rate: finite("rate", 1, .1, 2),
 paused: params.get("paused") === "1" || matchMedia("(prefers-reduced-motion: reduce)").matches,
 side: params.get("side") === "away" ? "away" as const : "home" as const,
 number: Math.round(finite("number", 7, 1, 14)),
 skeleton: params.get("skeleton") === "1", contacts: params.get("contacts") !== "0",
 wireframe: params.get("wireframe") === "1", treadmill: params.get("treadmill") !== "0",
 trails: params.get("trails") === "1", warden: params.get("warden") === "1",
 colliders: params.get("colliders") === "1", soft: params.get("soft") !== "0",
};
if (!(state.camera in CAMERAS)) state.camera = "quarter";
// The two clubs the standalone broadcast fields. The lab dresses its specimen in
// their real kits rather than in a pair of colors of its own, so a shirt inspected
// here is the shirt that goes on the floor.
const LAB_CLUBS = { home: { id: "harbour", name: "Harbour Gyre" }, away: { id: "northgate", name: "Northgate Keep" } } as const;
const kitOf = () => kitFor(LAB_CLUBS[state.side], state.side);
state.speed = finite("speed", CLIPS[state.clip]!.speed, 0, 8);
state.time = finite("time", 0, 0, clipDuration(state.clip,state.speed));
const app = document.querySelector<HTMLDivElement>("#app")!;
app.innerHTML = `
<header class="lab-header"><a class="brand" href="./index.html">GYRE<span>Player Lab</span></a><nav aria-label="Back to game"><a href="./index.html">Franchise</a><a href="./broadcast.html">Watch broadcast</a></nav></header>
<main class="lab-layout">
 <section class="studio" aria-label="Player inspection studio"><div id="stage"></div>
  <div class="shot-info"><h1 id="clip-title">Run</h1><p id="specimen">Harbour Gyre / No. 07</p></div>
  <div class="camera-info"><span id="camera-label">Three-quarter</span><small>Drag to orbit · Scroll to zoom</small></div>
  <div class="contact-readout"><div><i id="left-dot"></i><span>Left foot</span><strong id="left-contact"></strong></div><div><i id="right-dot"></i><span>Right foot</span><strong id="right-contact"></strong></div><small>Surface stripes are 1 m apart</small></div>
  <div class="transport"><div class="timeline-heading"><span id="play-state">Playing</span><output id="timecode">0.00 / 4.00 s</output></div><label class="sr-only" for="timeline">Animation position</label><input id="timeline" type="range" min="0" max="4" step="0.0166666667" value="0"><div class="transport-buttons"><button id="back" title="Previous frame (Left arrow)" aria-label="Previous frame">−1 frame</button><button id="play" class="primary" title="Play / pause (Space)">Pause</button><button id="next" title="Next frame (Right arrow)" aria-label="Next frame">+1 frame</button><label for="rate">Playback</label><select id="rate"><option value="0.1">0.1×</option><option value="0.25">0.25×</option><option value="0.5">0.5×</option><option value="1">1×</option><option value="2">2×</option></select></div></div>
 </section>
 <aside class="inspector" aria-label="Player Lab controls">
  <section><h2>Animation</h2><label class="sr-only" for="clip">Animation</label><select id="clip">${Object.entries(CLIPS).map(([id, c]) => `<option value="${id}">${c.label}</option>`).join("")}</select><p id="description" class="help"></p><div id="keys" class="key-buttons" aria-label="Animation keyframes"></div><div class="field-line"><label for="movement">Movement speed</label><output id="movement-label"></output></div><input id="movement" type="range" min="0" max="8" step="0.1"><p class="help compact">Change pace without changing playback time.</p></section>
  <section><h2>Player</h2><div class="player-fields"><label>Kit<select id="team"><option value="home">Harbour Gyre</option><option value="away">Northgate Keep</option></select></label><label>Number<select id="number">${Array.from({ length: 14 }, (_, i) => `<option value="${i + 1}">${String(i + 1).padStart(2, "0")}</option>`).join("")}</select></label></div><label class="toggle"><input id="warden" type="checkbox">Warden armbands</label></section>
  <section><h2>Camera</h2><div class="camera-buttons">${Object.entries(CAMERAS).map(([id, label]) => `<button data-camera="${id}" aria-pressed="false">${label}</button>`).join("")}</div></section>
  <section><h2>Inspection overlays</h2><div class="toggles">${[["skeleton", "Skeleton & joints"], ["wireframe", "Wireframe"], ["contacts", "Foot contacts"], ["trails", "Foot paths"], ["treadmill", "Moving surface"], ["colliders", "Body colliders"], ["soft", "Soft bodies"]].map(([id, label]) => `<label class="toggle"><input id="${id}" type="checkbox">${label}</label>`).join("")}</div><div class="measurements"><div><span>Target cadence</span><output id="cadence"></output></div><div><span>Full stride</span><output id="stride"></output></div><div><span>Stride phase</span><output id="phase"></output></div><div><span>Left sole height</span><output id="left-height"></output></div><div><span>Right sole height</span><output id="right-height"></output></div><div><span>Leg reach adjustment</span><output id="reach-adjustment"></output></div><div><span>Hand target error</span><output id="hand-gap"></output></div><div><span>Head / ball clearance</span><output id="head-gap"></output></div></div></section>
  <section><h2>Capture & verify</h2><div class="utility-buttons"><button id="capture">Save image</button><button id="export">Export pose</button><button id="share">Copy view link</button><button id="audit">Audit all clips</button></div><p id="notice" role="status" aria-live="polite">Uses the same player model and poses as the broadcast.</p><button id="reset" class="reset">Reset lab</button><p class="help compact">Space to pause. Arrow keys step at 60 fps.</p></section>
 </aside>
</main>`;
const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
/** The ball where the viewer sees it: the engine's point, shifted into the hands. */
const drawn = (ball: Vector3 | undefined, pose: Pose) => ball && (pose.ballShift ? ball.clone().add(pose.ballShift) : ball);
const text = (id: string, value: string) => { el(id).textContent = value; };
let stage: LabStage;
let currentPose: Pose;
let currentInput: ReturnType<typeof sampleClip>;
let poseHistory: Pose[] = [], historyKey = "";
const playerId = () => `${state.side}-${state.number}`;
const notice = (message: string) => text("notice", message);
function link() {
 const url = new URL(location.href); url.search = "";
 for (const [key, value] of Object.entries({ ...state, paused: true })) url.searchParams.set(key, typeof value === "boolean" ? value ? "1" : "0" : typeof value === "number" ? value.toFixed(4) : value);
 return url;
}
function remember() { globalThis.history.replaceState(null, "", link()); }
function syncControls() {
 const clip = CLIPS[state.clip]!;
 el<HTMLSelectElement>("clip").value = state.clip;
 text("clip-title", clip.label); text("description", clip.description);
 el("keys").replaceChildren(...keyframes(state.clip,state.speed,playerId()).map(key=>{const b=document.createElement("button");b.textContent=key.label;b.title=`Inspect key at ${key.time.toFixed(3)} s`;b.onclick=()=>{state.time=key.time;state.paused=true;remember();};return b;}));
 el<HTMLInputElement>("timeline").max = String(clipDuration(state.clip,state.speed));
 el<HTMLInputElement>("movement").value = String(state.speed); text("movement-label", `${state.speed.toFixed(1)} m/s`);
 el<HTMLSelectElement>("rate").value = String(state.rate);
 el<HTMLSelectElement>("team").value = state.side; el<HTMLSelectElement>("number").value = String(state.number);
 for (const id of ["skeleton", "contacts", "wireframe", "treadmill", "trails", "warden", "colliders", "soft"] as const) el<HTMLInputElement>(id).checked = state[id];
 document.querySelectorAll<HTMLButtonElement>("[data-camera]").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.camera === state.camera)));
 text("camera-label", CAMERAS[state.camera]); text("specimen", `${LAB_CLUBS[state.side].name} / No. ${String(state.number).padStart(2, "0")}`);
}
function render() {
 currentInput = sampleClip(state.clip, state.time, state.speed, playerId());
 const key = `${state.clip}:${state.speed}:${playerId()}`;
 if (state.trails && key !== historyKey) {
  poseHistory = Array.from({ length: 121 }, (_, i) => solvePose(sampleClip(state.clip, i / 120 * clipDuration(state.clip,state.speed), state.speed, playerId()).input)); historyKey = key;
 }
 stage.setMotion(currentInput.position,currentInput.heading);
 currentPose = stage.update(currentInput.input, currentInput.ball, state, poseHistory);
 el<HTMLInputElement>("timeline").value = String(state.time);
 text("timecode", `${state.time.toFixed(2)} / ${clipDuration(state.clip,state.speed).toFixed(2)} s`);
 text("play", state.paused ? "Play" : "Pause"); text("play-state", state.paused ? "Paused" : "Playing");
 text("cadence", `${gaitProfile(currentInput.input.speed).cadence.toFixed(0)} steps/min`); text("stride", `${gaitProfile(currentInput.input.speed).stride.toFixed(2)} m`);
 text("phase", `${(currentPose.phase * 100).toFixed(1)}%`);
 for (let i = 0; i < 2; i++) {
  const side = i ? "right" : "left", grounded = currentPose.contacts[i];
  text(`${side}-height`, `${(currentPose.feet[i]!.y * 100).toFixed(1)} cm`);
  text(`${side}-contact`, grounded ? "Contact" : "Swing"); el(`${side}-dot`).classList.toggle("swing", !grounded);
 }
 const correction=Math.max(0,...(currentInput.input.footTargets??[]).map((f,i)=>f.point.distanceTo(currentPose.feet[i]!)));text("reach-adjustment",`${(correction*100).toFixed(1)} cm`);
 const error = Math.max(...currentPose.hands.map((hand, i) => hand.distanceTo(currentPose.handTargets[i]!)));
 text("hand-gap", currentInput.held ? `${(error * 100).toFixed(1)} cm` : "No held ball");
 // Measured against the ball as drawn, which is where the rig holds it; the engine's
 // possession point is inside the athlete's head and clearing it is not the test.
 const shown = drawn(currentInput.ball, currentPose);
 text("head-gap", shown ? `${((currentPose.head.distanceTo(shown) - .235) * 100).toFixed(1)} cm` : "No ball");
}
function step(amount: number) { state.paused = true; state.time = Math.max(0, Math.min(clipDuration(state.clip,state.speed), state.time + amount / 60)); remember(); }
function save(href: string, filename: string) { const a = document.createElement("a"); a.href = href; a.download = filename; a.click(); }
function json(data: unknown, filename: string) { const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" })); save(url, filename); setTimeout(() => URL.revokeObjectURL(url), 1000); }
export function auditClips() {
 const failures: string[] = []; let samples = 0, maxHandError = 0, minClearance = Infinity, maxFootCorrection=0;
 for (const [id, clip] of Object.entries(CLIPS)) for (let frame = 0; frame <= 120; frame++) {
  const sample = sampleClip(id, frame / 120 * clipDuration(id,clip.speed), clip.speed, playerId()), p = solvePose(sample.input); samples++;
  maxFootCorrection=Math.max(maxFootCorrection,...(sample.input.footTargets??[]).map((f,i)=>f.point.distanceTo(p.feet[i]!)));
  if (p.feet.some(f => f.y < -1e-7)) failures.push(`${id}: below-floor sole`);
  if (sample.held && sample.ball) {
   // The clearance the athlete has to keep is from the ball the viewer can see.
   const shown = drawn(sample.ball, p)!;
   const error = Math.max(...p.hands.map((h, i) => h.distanceTo(p.handTargets[i]!)));
   maxHandError = Math.max(maxHandError, error); minClearance = Math.min(minClearance, p.head.distanceTo(shown) - .235);
   if (error > .015) failures.push(`${id} ${sample.input.time.toFixed(2)}s: hand reach ${(error * 100).toFixed(1)} cm`);
   if (p.head.distanceTo(shown) < .235) failures.push(`${id} ${sample.input.time.toFixed(2)}s: head / ball overlap`);
   // The ball has to stay in a hand: one of them at pace, both in the cradle.
   const held = Math.min(...p.hands.map(h => h.distanceTo(shown)));
   if (held > .16) failures.push(`${id} ${sample.input.time.toFixed(2)}s: ball ${(held * 100).toFixed(1)} cm from the nearest hand`);
  }
 }
 return { samples, clips: Object.keys(CLIPS).length, maxHandError, minClearance, maxFootCorrection, failures };
}
try {
 stage = new LabStage(el("stage")); stage.setPlayer(kitOf(), state.number); stage.setCamera(state.camera); syncControls();
 el("clip").onchange = () => { state.clip = el<HTMLSelectElement>("clip").value; state.time = 0; state.speed = CLIPS[state.clip]!.speed; syncControls(); remember(); };
 el("movement").oninput = () => { state.speed = Number(el<HTMLInputElement>("movement").value); state.time=Math.min(state.time,clipDuration(state.clip,state.speed)); syncControls(); remember(); };
 el("timeline").oninput = () => { state.time = Number(el<HTMLInputElement>("timeline").value); state.paused = true; remember(); };
 el("play").onclick = () => { if (state.time >= clipDuration(state.clip,state.speed)) state.time = 0; state.paused = !state.paused; remember(); };
 el("back").onclick = () => step(-1); el("next").onclick = () => step(1);
 el("rate").onchange = () => { state.rate = Number(el<HTMLSelectElement>("rate").value); remember(); };
 for (const id of ["skeleton", "contacts", "wireframe", "treadmill", "trails", "warden", "colliders", "soft"] as const) el(id).onchange = () => { state[id] = el<HTMLInputElement>(id).checked; remember(); };
 for (const id of ["team", "number"]) el(id).onchange = () => { state.side = el<HTMLSelectElement>("team").value as "home" | "away"; state.number = Number(el<HTMLSelectElement>("number").value); stage.setPlayer(kitOf(), state.number); syncControls(); remember(); };
 document.querySelectorAll<HTMLButtonElement>("[data-camera]").forEach(b => b.onclick = () => { state.camera = b.dataset.camera as CameraName; stage.setCamera(state.camera); syncControls(); remember(); });
 el("capture").onclick = () => { render(); save(stage.screenshot(), `gyre-${state.clip}-${state.time.toFixed(2)}.png`); notice("Studio image saved."); };
 el("export").onclick = () => { render(); json({ version: 1, view: link().href, settings: { ...state }, input: currentInput, pose: currentPose }, `gyre-${state.clip}-pose.json`); notice("Pose coordinates and view settings exported."); };
 el("share").onclick = async () => { try { await navigator.clipboard.writeText(link().href); notice("View link copied. Opens paused at this frame."); } catch { remember(); notice("Copy the page address to share this paused view."); } };
 el("audit").onclick = () => { const result = auditClips(); notice(result.failures.length ? `${result.failures.length} contact failures. First: ${result.failures[0]}` : `${result.clips} clips / ${result.samples} poses checked. Hand error ${(result.maxHandError * 100).toFixed(1)} cm; maximum leg adjustment ${(result.maxFootCorrection*100).toFixed(1)} cm.`); };
 el("reset").onclick = () => { location.href = location.pathname; };
 document.addEventListener("keydown", e => {
  if ((e.target as HTMLElement).closest("input, select, textarea, button, a, [contenteditable=true]")) return;
  if (e.code === "Space") { e.preventDefault(); state.paused = !state.paused; remember(); }
  if (e.code === "ArrowLeft" || e.code === "ArrowRight") { e.preventDefault(); step(e.code === "ArrowRight" ? 1 : -1); }
 });
 let last = performance.now();
 function frame(now: number) {
  const dt = Math.min(.1, (now - last) / 1000); last = now;
  if (!state.paused && !document.hidden) {
   state.time += dt * state.rate;
   if(state.time>=clipDuration(state.clip,state.speed)) {
    if(loops(state.clip)) state.time %= clipDuration(state.clip,state.speed);
    else {state.time=clipDuration(state.clip,state.speed);state.paused=true;}
   }
  }
  render(); requestAnimationFrame(frame);
 }
 // Read-only hook for reproducible browser checks and exported pose comparisons.
 Object.defineProperty(window, "__playerLab", { value: { get state() { return { ...state }; }, get pose() { return currentPose; }, audit: auditClips } });
 requestAnimationFrame(frame);
 window.addEventListener("pagehide", () => stage.dispose(), { once: true });
} catch (error) {
 el("stage").innerHTML = `<div class="stage-error"><h2>Player Lab could not start</h2><p>Enable WebGL in your browser, then reload this page.</p><button onclick="location.reload()">Reload lab</button></div>`;
 notice(error instanceof Error ? error.message : "The 3D renderer is unavailable.");
}
