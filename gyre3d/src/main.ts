import "./style.css";
import { Viewer } from "./viewer";
import type { CameraMode } from "./viewer";
import { CAMERA_GROUPS, CAMERA_LABELS, CAMERA_MODES, DIRECTOR_STYLES, DIRECTOR_STYLE_LABELS } from "./camera";
import type { DirectorStyle, ReplayRequest } from "./camera";
import { PlaybackClock, ReplayBuffer } from "./playback";
import { ArenaSound } from "./sound";
import type { MatchEvent, MatchResult, MatchSnapshot, MatchSpec, WorkerCommand, WorkerReply } from "./match";
import { foldContextOf, foldEvents } from "../../src/stats/fold";
import { renderPlayByPlay } from "../../src/pbp/render";

const mark = `<svg viewBox="0 0 40 40" fill="none" aria-hidden="true"><circle cx="20" cy="20" r="15" stroke="currentColor" stroke-width="3"/><path d="M20 5v10l8 5-8 5v10M5 20h10m10 0h10" stroke="currentColor" stroke-width="3"/></svg>`;
const playIcon = `<svg viewBox="0 0 20 20" width="15" height="15" aria-hidden="true" fill="currentColor"><path d="M6 3l11 7-11 7z"/></svg>`;
const pauseIcon = `<svg viewBox="0 0 20 20" width="15" height="15" aria-hidden="true" fill="currentColor"><path d="M5 3h3v14H5zm7 0h3v14h-3z"/></svg>`;
const cameraOptions = CAMERA_GROUPS.map(group => `<optgroup label="${group.title}">${group.modes.map(mode => `<option value="${mode}"${mode === "auto" ? " selected" : ""}>${CAMERA_LABELS[mode].split(" · ")[0]}</option>`).join("")}</optgroup>`).join("");
const styleOptions = DIRECTOR_STYLES.map(style => `<option value="${style}"${style === "broadcast" ? " selected" : ""}>${DIRECTOR_STYLE_LABELS[style]}</option>`).join("");
const app = document.querySelector<HTMLDivElement>("#app")!;
app.innerHTML = `
<main class="broadcast">
  <div id="arena"></div><div class="vignette"></div>
  <header class="broadcast-header">
    <div class="scorebug" aria-label="Match score">
      <div class="scorebug-brand">${mark}<span>GYRE</span></div>
      <div class="score-row home"><span class="team-code">HAR</span><strong id="home-score">0</strong><i id="home-possession" title="Harbour possession"></i></div>
      <div class="score-row away"><span class="team-code">NOR</span><strong id="away-score">0</strong><i id="away-possession" title="Northgate possession"></i></div>
      <div class="clock-cell"><span id="turn">Turn 1</span><strong id="clock">15:00</strong></div>
      <div class="match-state"><span id="status">Connecting</span><span id="phase">Opening Spin</span></div>
    </div>
    <div class="network"><span>GYRE<span class="network-sport">SPORT</span></span><span class="network-live">Live simulation</span></div>
  </header>
  <div class="venue-line"><span>The Foundry</span><span id="format-label">Regulation match</span></div>
  <div id="score-flash" class="score-flash" hidden><span id="score-flash-kind">Two-point score</span><strong id="score-flash-name"></strong></div>
  <div id="loading" class="center-message"><div class="spinner"></div><h1>Taking you courtside</h1><p>Preparing the match at The Foundry.</p></div>
  <div id="error" class="center-message error" role="alert" hidden><h1>The broadcast stopped</h1><p id="error-message"></p><button id="retry">Retry broadcast</button></div>
  <section id="intro" class="intro" hidden aria-label="Match introduction">
    <div class="intro-label">Gyre at The Foundry</div>
    <h1>Harbour Gyre<br><span class="intro-versus">versus</span><br>Northgate Keep</h1>
    <div class="match-billing"><span><i class="home-dot"></i>Harbour Gyre</span><span class="versus">vs</span><span><i class="away-dot"></i>Northgate Keep</span></div>
    <button id="watch">Watch the match <span aria-hidden="true">${playIcon}</span></button>
  </section>
  <div class="on-air-note" id="camera-note">Auto director</div>
  <aside id="match-center" class="match-center" hidden aria-label="Match center">
    <div class="panel-heading"><h2>Match center</h2><button id="close-center" aria-label="Close match center">×</button></div>
    <div class="tabs" role="tablist" aria-label="Match information"><button role="tab" aria-selected="true" id="tab-lineups" aria-controls="lineups">Lineups</button><button role="tab" aria-selected="false" id="tab-stats" aria-controls="stats">Statistics</button><button role="tab" aria-selected="false" id="tab-feed" aria-controls="feed">Commentary</button></div>
    <div id="lineups" role="tabpanel" aria-labelledby="tab-lineups"><p class="panel-hint">Select an athlete to follow their game. W marks the Warden.</p><div id="rosters"></div></div>
    <div id="stats" role="tabpanel" aria-labelledby="tab-stats" hidden><div id="stats-content"></div><p class="panel-hint">Statistics follow the replay position.</p></div>
    <div id="feed" role="tabpanel" aria-labelledby="tab-feed" hidden><ol id="feed-content"></ol></div>
  </aside>
  <div class="lower-third" id="player-card" hidden><span class="player-number" id="player-number"></span><div><span id="player-team"></span><strong id="player-name"></strong><span id="player-detail"></span></div><button id="follow-player" title="Follow this player with the camera">Follow</button></div>
  <section id="final-card" class="final-card" hidden><span>Final result</span><h2 id="winner"></h2><p id="result-detail"></p><button id="download">Export match</button><button id="play-again">New match</button></section>
  <footer class="broadcast-footer">
    <div class="ticker"><span class="ticker-label" id="ticker-label">The circular game</span><span id="ticker-text">Seven a side. One rotating goal. Play never turns its back.</span><span class="rotation" id="rotation">↻ 6°/s</span></div>
    <div class="transport">
      <div class="primary-controls"><button id="play" class="play-button" aria-label="Pause" title="Play / pause (Space)">Ⅱ</button><button id="rewind" title="Replay the last 10 seconds (Left arrow)">−10s</button><button id="skip" title="Advance 30 seconds">+30s</button><label class="sr-only" for="speed">Playback speed</label><select id="speed" title="Playback speed"><option value="0.5">½×</option><option value="1" selected>1×</option><option value="2">2×</option><option value="4">4×</option><option value="8">8×</option><option value="16">16×</option><option value="64">64×</option></select></div>
      <div class="timeline"><label for="scrubber" id="replay-label">Instant replay <span id="replay-time">00:00</span></label><input id="scrubber" type="range" min="0" max="1" value="0" step="0.05" aria-label="Replay position in the last two minutes"></div>
      <button id="live" title="Return to latest available play">Live edge</button>
      <div class="secondary-controls"><label class="sr-only" for="camera">Camera view</label><select id="camera" title="Camera view (C cycles, A toggles the director)">${cameraOptions}</select><button id="center-toggle" aria-expanded="false" aria-controls="match-center">Match center</button><button id="settings-toggle" title="Broadcast settings" aria-label="Broadcast settings"><svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M4 7h16M4 17h16"/><circle cx="9" cy="7" r="3" fill="#17313e"/><circle cx="15" cy="17" r="3" fill="#17313e"/></svg></button><button id="fullscreen" title="Fullscreen (F)" aria-label="Enter fullscreen">⛶</button></div>
    </div>
  </footer>
  <dialog id="settings"><form id="setup-form"><div class="panel-heading"><h2>Broadcast settings</h2><button type="button" id="close-settings" aria-label="Close settings">×</button></div><fieldset><legend>Presentation</legend><label class="check"><input id="numbers" type="checkbox"> Athlete numbers</label><label class="check"><input id="guide" type="checkbox"> Arena markings and shooting guide</label><label class="check"><input id="trail" type="checkbox" checked> Ball trail</label><button type="button" id="sound" aria-pressed="false">Enable arena sound</button></fieldset><fieldset><legend>Auto director</legend><label for="director-style">Directing style</label><select id="director-style">${styleOptions}</select><label class="check"><input id="director-replays" type="checkbox" checked> Slow-motion replay packages after scores</label><p>The director reads breaks, shot threats, pressure, spacing and the match story, and cuts between fifteen angles with television grammar: minimum holds, no jump cuts between close-ups, fresh angles first.</p></fieldset><fieldset><legend>Start a new match</legend><label for="seed">Match seed</label><input id="seed" value="foundry-01" maxlength="100" required><p>Use the same seed and format to replay the same match.</p><label for="duration">Format</label><select id="duration"><option value="900">Regulation · 3 × 15 minutes</option><option value="300">Exhibition · 3 × 5 minutes</option><option value="60">Quick exhibition · 3 × 1 minute</option></select><p>Five-minute intervals and overtime follow Gyre rules. Use +30s or faster playback to move ahead.</p><button type="submit" class="accent-button">Start new match</button></fieldset><p class="shortcuts">Space: play/pause · ←: replay 10s · F: fullscreen<br>C / Shift+C: next / previous camera · A: auto director on/off<br>The auto director cuts between fifteen angles from the match state and events. Free camera: drag to orbit, scroll to zoom.</p></form></dialog>
</main>`;

const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const text = (id: string, value: string | number) => { el(id).textContent = String(value); };
const show = (id: string, visible: boolean) => { el(id).hidden = !visible; };
const formatTime = (seconds: number) => `${Math.floor(Math.max(0, seconds) / 60).toString().padStart(2, "0")}:${Math.floor(Math.max(0, seconds) % 60).toString().padStart(2, "0")}`;
const sound = new ArenaSound();
let viewer: Viewer | null = null, worker: Worker | null = null, spec: MatchSpec | null = null;
let buffer = new ReplayBuffer(), playback = new PlaybackClock(), events: MatchEvent[] = [], result: MatchResult | null = null;
let pending = false, replay = false, skipUntil = 0, failed = false, introDismissed = false;
/** A director replay package in progress: buffered frames play slowed from a fresh angle while the live clock holds. */
let packageReplay: (ReplayRequest & { at: number; lastNow: number }) | null = null, replayPackages = true;
const canPackageReplay = () => replayPackages && introDismissed && !replay && !skipUntil && !result && playback.speed <= 2 && !packageReplay && document.visibilityState === "visible";
let lastHud = 0, lastEventCount = -1, lastSnapshot: MatchSnapshot | null = null, previousScore = 0;
let currentSeed = "foundry-01", currentDuration = 900;

function fail(message: string) { failed = true; pending = false; worker?.terminate(); playback.paused = true; show("loading", false); show("intro", false); show("error", true); text("error-message", message); }
function send(command: WorkerCommand) { worker?.postMessage(command); }
function requestMore() {
	if (failed || pending || result || !worker || (playback.paused && !skipUntil && buffer.end >= 0.5)) return;
	const horizon = skipUntil || playback.time + Math.max(2, playback.speed * 1.5);
	if (buffer.end >= horizon - 0.1) return;
	pending = true; send({ kind: "advance", until: Math.min(buffer.end + 4, horizon) });
}
function nameOf(id: string) { return [...(spec?.request.home.roster ?? []), ...(spec?.request.away.roster ?? [])].find(p => p.playerId === id)?.name ?? id; }
function setCamera(mode: CameraMode) {
	if ((mode === "player" || mode === "chase") && !viewer?.selected && lastSnapshot) selectPlayer(lastSnapshot.ball.carrier ?? lastSnapshot.players.find(p => p.visible)?.id ?? "");
	viewer?.setCamera(mode); el<HTMLSelectElement>("camera").value = mode;
	text("camera-note", viewer?.shotLabel ?? CAMERA_LABELS[mode]);
}
function cycleCamera(step: number) {
	const current = (el<HTMLSelectElement>("camera").value || "auto") as CameraMode;
	const index = CAMERA_MODES.indexOf(current);
	setCamera(CAMERA_MODES[(index + step + CAMERA_MODES.length) % CAMERA_MODES.length]!);
}
function selectPlayer(id: string) { if (viewer) viewer.selected = id; lastHud = 0; }
function setCenter(open: boolean) { show("match-center", open); el("center-toggle").setAttribute("aria-expanded", String(open)); }
function start(seed: string, turnSeconds: number) {
	worker?.terminate(); currentSeed = seed; currentDuration = turnSeconds;
	buffer = new ReplayBuffer(); playback = new PlaybackClock(); events = []; result = null; spec = null;
	pending = true; replay = false; skipUntil = 0; failed = false; lastEventCount = -1; previousScore = 0; packageReplay = null;
	playback.paused = !introDismissed; lastSnapshot = null;
	for (const id of ["error", "final-card", "score-flash", "player-card"]) show(id, false);
	show("loading", true); text("status", "Connecting"); el<HTMLSelectElement>("speed").value = "1";
	worker = new Worker(new URL("./simulation.worker.ts", import.meta.url), { type: "module" });
	worker.onmessage = ({ data }: MessageEvent<WorkerReply>) => {
		if (data.kind === "error") return fail(data.message);
		if (data.kind === "ready") {
			spec = data.spec; viewer?.setMatch(spec); renderRosters();
			text("format-label", turnSeconds === 900 ? "Regulation match" : `Exhibition · ${turnSeconds / 60}-minute Turns`);
		} else {
			pending = false; buffer.append(data.frames, playback.time); events.push(...data.events); result = data.result ?? result;
			if (skipUntil) { playback.seek(Math.min(skipUntil, buffer.end), buffer.start, buffer.end); if (buffer.end >= skipUntil || result) skipUntil = 0; }
			show("loading", false); show("intro", !introDismissed);
			requestMore();
		}
	};
	worker.onerror = () => fail("The match worker could not run. Retry the broadcast; if it persists, reload this page.");
	send({ kind: "start", seed, turnSeconds });
}
function renderRosters() {
	if (!spec) return;
	el("rosters").replaceChildren();
	for (const side of ["home", "away"] as const) {
		const heading = document.createElement("h3"); heading.textContent = spec.request[side].name; heading.className = side; el("rosters").append(heading);
		for (const p of spec.request[side].roster) {
			const button = document.createElement("button"); button.className = `roster-player ${side}`; button.dataset.player = p.playerId;
			const number = document.createElement("span"); number.textContent = String(p.number); number.className = "roster-number";
			const name = document.createElement("span"); name.textContent = p.name;
			const state = document.createElement("small"); state.textContent = "Bench";
			button.append(number, name, state); button.onclick = () => selectPlayer(p.playerId); el("rosters").append(button);
		}
	}
}
function renderStats(visibleEvents: MatchEvent[]) {
	if (!spec) return;
	const stats = foldEvents(visibleEvents, foldContextOf(spec.request));
	el("stats-content").replaceChildren();
	const heading = document.createElement("div"); heading.className = "stat-row stat-head"; heading.innerHTML = "<strong>HAR</strong><span>Match totals</span><strong>NOR</strong>"; el("stats-content").append(heading);
	for (const [title, key] of [["Points", "points"], ["Scores", "scores"], ["Shots", "shots"], ["Passes completed", "passesComplete"], ["Turnovers", "turnovers"], ["Blocks", "blocks"], ["Fouls", "fouls"], ["Spouts collected", "spoutsCollected"]] as const) {
		const row = document.createElement("div"); row.className = "stat-row"; row.innerHTML = `<strong>${stats.home[key]}</strong><span>${title}</span><strong>${stats.away[key]}</strong>`; el("stats-content").append(row);
	}
	const lines = renderPlayByPlay(visibleEvents, { homeName: spec.request.home.name, awayName: spec.request.away.name, nameOf, showClockPosition: false });
	if (lines.length) text("ticker-text", lines.at(-1)!);
	el("feed-content").replaceChildren();
	for (const line of lines.slice(-35).reverse()) { const li = document.createElement("li"); li.textContent = line; el("feed-content").append(li); }
}
function hud(s: MatchSnapshot) {
	const complete = s.phase === "finished";
	text("home-score", s.score.home); text("away-score", s.score.away); text("clock", formatTime(s.clock));
	text("turn", s.turn === 4 ? "Sudden Turn" : s.turn === 5 ? "Shootout" : `Turn ${s.turn}`);
	text("status", failed ? "Offline" : complete ? "Final" : skipUntil ? "Advancing" : packageReplay ? "Replay" : playback.paused ? "Paused" : replay ? "Replay" : pending && playback.time >= buffer.end - 0.01 ? "Buffering" : "Live");
	text("phase", { play: "In play", restart: "Restart", interval: "Interval", shootout: "Still Shots", finished: "Full time" }[s.phase]);
	text("rotation", `${s.direction === "cw" ? "↻" : "↺"} ${Math.round(s.heading)}°`);
	el("play").innerHTML = playback.paused ? playIcon : pauseIcon; el("play").setAttribute("aria-label", playback.paused ? "Play" : "Pause");
	text("ticker-label", replay || packageReplay ? "Instant replay" : complete ? "Full time" : "Match commentary");
	el("ticker-label").classList.toggle("replay", replay || !!packageReplay);
	if (viewer) text("camera-note", viewer.shotLabel);
	const scrubber = el<HTMLInputElement>("scrubber"); scrubber.min = String(buffer.start); scrubber.max = String(Math.max(buffer.end, 0.05)); scrubber.value = String(playback.time);
	text("replay-time", `${formatTime(playback.time)} / ${formatTime(buffer.end)}`);
	el<HTMLButtonElement>("live").disabled = !replay;
	const carrier = s.players.find(p => p.id === s.ball.carrier);
	for (const side of ["home", "away"] as const) el(`${side}-possession`).classList.toggle("has-ball", carrier?.side === side);
	const visibleEvents = buffer.eventsAt(events, playback.time, complete);
	if (visibleEvents.length !== lastEventCount) { renderStats(visibleEvents); lastEventCount = visibleEvents.length; }
	const athlete = s.players.find(p => p.id === viewer?.selected) ?? carrier;
	show("player-card", !!athlete && introDismissed && !complete);
	if (athlete && spec) {
		const player = spec.request[athlete.side].roster.find(p => p.playerId === athlete.id)!;
		text("player-number", player.number!); text("player-name", player.name); text("player-team", spec.request[athlete.side].name);
		text("player-detail", `${athlete.isWarden ? "Warden" : athlete.onPitch ? "On court" : "Off court"} / ${athlete.action === "off" ? "Bench" : athlete.action.replace(/([A-Z])/g, " $1").toLowerCase()}`);
		el("player-card").classList.toggle("away-player", athlete.side === "away"); el("follow-player").dataset.player = athlete.id;
	}
	for (const button of el("rosters").querySelectorAll<HTMLButtonElement>("[data-player]")) {
		const p = s.players.find(p => p.id === button.dataset.player); if (!p) continue;
		button.classList.toggle("on-court", p.onPitch); button.classList.toggle("selected", p.id === viewer?.selected); button.setAttribute("aria-pressed", String(p.id === viewer?.selected));
		button.querySelector("small")!.textContent = p.isWarden && p.onPitch ? "W" : p.onPitch ? "On court" : "Bench";
	}
	const lastScore = visibleEvents.findLast(e => e.kind === "score");
	const flash = lastScore?.kind === "score" && playback.time - (lastScore.elapsedSec ?? 0) < 3 && introDismissed;
	show("score-flash", !!flash);
	if (flash && lastScore?.kind === "score") { text("score-flash-kind", `${lastScore.points === 2 ? "Two" : "One"}-point score`); text("score-flash-name", nameOf(lastScore.player)); }
	const total = s.score.home + s.score.away;
	if (total > previousScore && !replay && !skipUntil) sound.score(); previousScore = total;
	show("final-card", complete && !!result);
	if (complete && result && spec) { text("winner", `${spec.request[result.winner].name} win`); text("result-detail", `${result.score.home} – ${result.score.away} / ${result.method === "suddenTurn" ? "Sudden Turn" : result.method === "shootout" ? "Still Shot shootout" : "Regulation"}`); }
}

el("watch").onclick = () => { introDismissed = true; show("intro", false); playback.paused = false; };
el("play").onclick = () => { introDismissed = true; show("intro", false); playback.paused = !playback.paused; lastHud = 0; };
el("rewind").onclick = () => { packageReplay = null; playback.seek(playback.time - 10, buffer.start, buffer.end); replay = true; lastHud = 0; };
el("skip").onclick = () => { introDismissed = true; show("intro", false); packageReplay = null; skipUntil = playback.time + 30; replay = false; if (result) { playback.seek(skipUntil, buffer.start, buffer.end); skipUntil = 0; } };
el("live").onclick = () => { packageReplay = null; playback.seek(buffer.end, buffer.start, buffer.end); replay = false; lastHud = 0; };
el<HTMLInputElement>("scrubber").oninput = e => { packageReplay = null; playback.seek(Number((e.target as HTMLInputElement).value), buffer.start, buffer.end); replay = true; lastHud = 0; };
el<HTMLSelectElement>("speed").onchange = e => { playback.speed = Number((e.target as HTMLSelectElement).value); };
el<HTMLSelectElement>("camera").onchange = e => setCamera((e.target as HTMLSelectElement).value as CameraMode);
el("follow-player").onclick = () => { selectPlayer(el("follow-player").dataset.player!); setCamera("player"); };
el("center-toggle").onclick = () => setCenter(el("match-center").hidden);
el("close-center").onclick = () => { setCenter(false); el("center-toggle").focus(); };
for (const id of ["lineups", "stats", "feed"]) el(`tab-${id}`).onclick = () => {
	for (const other of ["lineups", "stats", "feed"]) { show(other, id === other); el(`tab-${other}`).setAttribute("aria-selected", String(id === other)); }
};
const settings = el<HTMLDialogElement>("settings");
el("settings-toggle").onclick = () => settings.showModal(); el("close-settings").onclick = () => settings.close();
el("play-again").onclick = () => settings.showModal();
el<HTMLSelectElement>("director-style").onchange = e => { if (viewer) viewer.directorStyle = (e.target as HTMLSelectElement).value as DirectorStyle; };
el<HTMLInputElement>("director-replays").onchange = e => { replayPackages = (e.target as HTMLInputElement).checked; if (!replayPackages) packageReplay = null; };
for (const id of ["numbers", "guide", "trail"]) el<HTMLInputElement>(id).onchange = () => {
	if (!viewer) return; const checked = el<HTMLInputElement>(id).checked;
	if (id === "numbers") viewer.numbers = checked; else if (id === "guide") viewer.guide = checked; else viewer.showTrail = checked;
};
el("sound").onclick = async () => { try { await sound.toggle(); text("sound", sound.enabled ? "Mute arena sound" : "Enable arena sound"); el("sound").setAttribute("aria-pressed", String(sound.enabled)); } catch { text("sound", "Sound unavailable in this browser"); } };
el<HTMLFormElement>("setup-form").onsubmit = e => { e.preventDefault(); settings.close(); introDismissed = true; start(el<HTMLInputElement>("seed").value.trim(), Number(el<HTMLSelectElement>("duration").value)); };
el("retry").onclick = () => { if (!viewer) location.reload(); else start(currentSeed, currentDuration); };
async function fullscreen() {
	try { if (document.fullscreenElement) await document.exitFullscreen(); else await app.requestFullscreen(); }
	catch { text("camera-note", "Fullscreen is unavailable in this browser"); }
}
el("fullscreen").onclick = fullscreen;
document.addEventListener("fullscreenchange", () => el("fullscreen").setAttribute("aria-label", document.fullscreenElement ? "Exit fullscreen" : "Enter fullscreen"));
el("download").onclick = () => {
	if (!result || !spec) return;
	const url = URL.createObjectURL(new Blob([JSON.stringify({ ...spec, runtime: { userAgent: navigator.userAgent }, result }, null, 2)], { type: "application/json" }));
	const link = document.createElement("a"); link.href = url; link.download = "gyre-match.json"; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
};
document.addEventListener("keydown", e => {
	if (settings.open || (e.target instanceof HTMLElement && ["INPUT", "SELECT", "TEXTAREA", "BUTTON"].includes(e.target.tagName))) return;
	if (e.code === "Space") { e.preventDefault(); el("play").click(); }
	if (e.code === "ArrowLeft") { e.preventDefault(); el("rewind").click(); }
	if (e.code === "KeyF") { e.preventDefault(); void fullscreen(); }
	if (e.code === "KeyC") { e.preventDefault(); cycleCamera(e.shiftKey ? -1 : 1); }
	if (e.code === "KeyA") { e.preventDefault(); setCamera(el<HTMLSelectElement>("camera").value === "auto" ? "broadcast" : "auto"); }
});
document.addEventListener("visibilitychange", () => { if (document.hidden) { playback.paused = true; lastHud = 0; } });
try { viewer = new Viewer(el("arena")); viewer.onSelect = selectPlayer; viewer.onReplay = request => { if (canPackageReplay() && buffer.start <= request.from + 0.05) packageReplay = { ...request, at: request.from, lastNow: 0 }; }; viewer.onContextLost = () => { viewer?.dispose(); viewer = null; fail("The graphics connection was lost. Retry to reload the arena."); }; start(currentSeed, currentDuration); }
catch { fail("This broadcast needs WebGL 2. Enable hardware acceleration in your browser, then retry."); }

function animate(now: number) {
	requestAnimationFrame(animate);
	if (failed || !viewer || !buffer.frames.length) return;
	if (packageReplay) {
		// The live clock holds while the package plays; nothing live is missed, it is merely delayed.
		playback.tick(now, playback.time);
		const dt = packageReplay.lastNow ? Math.min(0.1, (now - packageReplay.lastNow) / 1000) : 0;
		packageReplay.lastNow = now; packageReplay.at += dt * packageReplay.speed;
		if (packageReplay.at >= packageReplay.to || playback.paused) packageReplay = null;
		else {
			const frame = buffer.sample(packageReplay.at);
			if (frame) { viewer.render(frame, now, { events, replay: true, forcedShot: packageReplay.shot, forcedLabel: packageReplay.label }); if (now - lastHud > 120) { hud(frame); lastHud = now; } }
			requestMore(); return;
		}
	}
	if (!skipUntil) playback.tick(now, buffer.end); else playback.tick(now, playback.time);
	if (!replay && playback.time < buffer.start) playback.time = buffer.start;
	if (replay && playback.time >= buffer.end - 0.1) replay = false;
	const snapshot = buffer.sample(playback.time);
	if (snapshot) { viewer.render(snapshot, now, { events, replay, allowReplay: canPackageReplay() }); lastSnapshot = snapshot; if (now - lastHud > 120) { hud(snapshot); lastHud = now; } }
	requestMore();
}
requestAnimationFrame(animate);
window.addEventListener("pagehide", event => { if (!event.persisted) { worker?.terminate(); viewer?.dispose(); } });
