/** Runs the built broadcast in Chromium and checks the visible spectator flows. */
import { chromium } from "playwright";
import { spawn } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import assert from "node:assert/strict";

const output = new URL("../artifacts/", import.meta.url);
// Headless Chromium rasterises in software, where the composited look renders at
// about one frame per second and every actionability check then takes tens of
// seconds. These tests verify spectator flows, not the picture, so they pin the
// plain pipeline; `look` screenshots are taken separately at the real tier.
const BROADCAST = "http://127.0.0.1:4173/broadcast.html?render=plain";
await mkdir(output, { recursive: true });
const server = spawn(process.execPath, ["node_modules/vite/bin/vite.js", "preview", "--host", "127.0.0.1", "--port", "4173", "--strictPort"], { stdio: "pipe" });
let serverLog = "";
server.stdout.on("data", chunk => { serverLog += chunk; });
server.stderr.on("data", chunk => { serverLog += chunk; });
let browser;
const checks = [];
const errors = [];
const record = message => { checks.push(message); console.log(`PASS ${message}`); };
const until = async (predicate, timeout = 15000, what = "browser state") => {
	const deadline = Date.now() + timeout;
	while (Date.now() < deadline) { if (await predicate()) return; await new Promise(resolve => setTimeout(resolve, 100)); }
	throw new Error(`Timed out waiting for ${typeof what === "function" ? await what() : what}`);
};
/** What the scorebug reads right now, so a timeout names the state it gave up in. */
const hudState = page => page.evaluate(() => ["turn", "clock", "phase", "status", "home-score", "away-score"].map(id => `${id}=${document.querySelector(`#${id}`)?.textContent}`).join(" ") + ` scrub=${document.querySelector("#scrubber")?.value}/${document.querySelector("#scrubber")?.max}`);
try {
	// Our own server, and no other. With `--strictPort` a taken port makes vite exit,
	// but a poll of the URL answers first if something else is already listening there
	// -- a preview left behind by an earlier run -- and the whole suite then tests a
	// stranger's build. Wait for this process's own banner before touching the port.
	await until(async () => { if (server.exitCode !== null) throw new Error(`vite preview did not start:\n${serverLog}`); return /127\.0\.0\.1:4173/.test(serverLog); }, 30000, "the preview server's own banner");
	await until(async () => { try { return (await fetch("http://127.0.0.1:4173/")).ok; } catch { return false; } });
	browser = await chromium.launch({ headless: true });
	const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
	page.on("pageerror", error => errors.push(error.message));
	page.on("console", msg => { if (msg.type() === "error") errors.push(msg.text()); });
	await page.goto(BROADCAST);
	// The worker boots the whole engine; on a loaded machine the first frames can take a while.
	await page.getByRole("button", { name: "Watch the match" }).waitFor({ timeout: 120000 });
	await page.screenshot({ path: new URL("intro.png", output).pathname });
	assert.equal(await page.locator("canvas").count(), 1);
	record("Production worker initializes and the 3D broadcast renders");
	await page.getByRole("button", { name: "Watch the match" }).click();
	await page.getByLabel("Playback speed", { exact: true }).selectOption("8");
	await until(async () => Number(await page.locator("#scrubber").inputValue()) > 20);
	await page.getByRole("button", { name: "Pause", exact: true }).click();
	await page.getByText("Paused", { exact: true }).waitFor();
	const pausedClock = await page.locator("#clock").innerText();
	await page.waitForTimeout(300);
	assert.equal(await page.locator("#clock").innerText(), pausedClock);
	record("Play, speed and pause control the real match clock");
	await page.screenshot({ path: new URL("broadcast.png", output).pathname });
	const before = Number(await page.locator("#scrubber").inputValue());
	await page.locator("#rewind").click();
	await until(async () => Number(await page.locator("#scrubber").inputValue()) <= before - 9.8);
	assert.equal(await page.locator("#final-card").isVisible(), false);
	await page.locator("#live").click();
	await until(async () => Number(await page.locator("#scrubber").inputValue()) >= before);
	record("Instant replay rewinds and live edge restores current state");
	await page.getByLabel("Camera view").selectOption("overhead");
	await page.waitForTimeout(900);
	await page.screenshot({ path: new URL("overhead.png", output).pathname });
	await page.getByRole("button", { name: "Match center", exact: true }).click();
	const athlete = page.locator(".roster-player.on-court").first();
	const athleteName = await athlete.locator("span").nth(1).innerText();
	await athlete.click();
	await until(async () => await page.locator("#player-name").innerText() === athleteName);
	await page.getByRole("button", { name: "Follow", exact: true }).click();
	assert.equal(await page.getByLabel("Camera view").inputValue(), "player");
	await page.getByRole("button", { name: "Close match center" }).click();
	await page.waitForTimeout(1200);
	await page.screenshot({ path: new URL("player-camera.png", output).pathname });
	await page.getByLabel("Camera view").selectOption("orbit");
	await page.mouse.move(720, 400); await page.mouse.down(); await page.mouse.move(840, 450, { steps: 8 }); await page.mouse.up();
	record("Overhead, selected-player and interactive free cameras work");
	for (const [mode, label] of [["window", "Window cam"], ["courtside", "Courtside camera"], ["chase", "Chase camera"], ["telephoto", "Long lens"], ["drone", "Drone"]]) {
		await page.getByLabel("Camera view").selectOption(mode);
		await until(async () => (await page.locator("#camera-note").innerText()) === label);
		await page.waitForTimeout(250);
		await page.screenshot({ path: new URL(`camera-${mode}.png`, output).pathname });
	}
	await page.getByLabel("Camera view").selectOption("auto");
	await until(async () => (await page.locator("#camera-note").innerText()).startsWith("Auto director"));
	await page.getByRole("button", { name: "Play", exact: true }).click();
	const directed = new Set();
	await until(async () => { directed.add(await page.locator("#camera-note").innerText()); return directed.size >= 2; }, 60000);
	await page.getByRole("button", { name: "Pause", exact: true }).click();
	await page.evaluate(() => (document.activeElement instanceof HTMLElement ? document.activeElement.blur() : undefined));
	await page.keyboard.press("c");
	await until(async () => (await page.getByLabel("Camera view").inputValue()) === "broadcast");
	await page.keyboard.press("a");
	await until(async () => (await page.getByLabel("Camera view").inputValue()) === "auto");
	await page.screenshot({ path: new URL("camera-auto.png", output).pathname });
	record(`Arena-mounted cameras frame the play and the auto director cuts between angles (${[...directed].join(" / ")})`);
	// The instant replay is a window over a live feed, not a cut away from it: the
	// package runs in the corner while the match carries on underneath at the live edge.
	//
	// At 2x, not at the 8x the packages themselves allow. Headless Chromium rasterises
	// in software and holds about three frames a second, so at 8x a frame advances two
	// and a half seconds of match time -- past the director's resync gap, which makes it
	// rebuild from the visible events and drop its queue, so no event play ever runs and
	// there is nothing to replay. That is the software rasteriser, not the speed: on a
	// machine drawing sixty frames a second 8x is a seventh of that gap.
	await page.getByLabel("Playback speed", { exact: true }).selectOption("2");
	await page.getByRole("button", { name: "Play", exact: true }).click();
	await until(() => page.locator("#pip").isVisible(), 240000);
	const arenaBox = await page.locator("#arena").boundingBox();
	const pipBox = await page.locator("#pip-screen").boundingBox();
	assert(pipBox.width > 60 && pipBox.height > 30, "The replay window must have a picture to draw into");
	assert(pipBox.x >= arenaBox.x && pipBox.y >= arenaBox.y && pipBox.x + pipBox.width <= arenaBox.x + arenaBox.width && pipBox.y + pipBox.height <= arenaBox.y + arenaBox.height, "The replay window must sit inside the arena canvas");
	assert.match(await page.locator("#pip-label").innerText(), /\S/);
	const duringReplay = await page.locator("#status").innerText();
	const replayClock = await page.locator("#scrubber").inputValue();
	await until(async () => Number(await page.locator("#scrubber").inputValue()) > Number(replayClock) + 1);
	assert.equal(duringReplay, "Live");
	await page.screenshot({ path: new URL("instant-replay.png", output).pathname });
	// And it hands back on its own; nothing but the package's own clock closes it.
	await until(async () => !await page.locator("#pip").isVisible(), 30000);
	await page.getByRole("button", { name: "Pause", exact: true }).click();
	record("The instant replay plays as a picture-in-picture window while the live feed stays live");
	await page.getByRole("button", { name: "Broadcast settings", exact: true }).click();
	await page.getByLabel("Directing style").selectOption("action");
	await page.getByLabel("Slow-motion replay packages after scores").uncheck();
	await page.getByLabel("Slow-motion replay packages after scores").check();
	await page.getByLabel("Athlete numbers").check();
	await page.getByLabel("Arena markings and shooting guide").check();
	await page.getByLabel("Soft bodies").uncheck();
	await page.getByLabel("Soft bodies").check();
	await page.getByRole("button", { name: "Enable arena sound" }).click();
	await page.getByRole("button", { name: "Mute arena sound" }).waitFor();
	await page.getByRole("button", { name: "Mute arena sound" }).click();
	await page.getByLabel("Match seed", { exact: true }).fill("broadcast-check");
	await page.getByLabel("Format", { exact: true }).selectOption("60");
	await page.getByRole("button", { name: "Start new match" }).click();
	await until(async () => (await page.locator("#clock").innerText()).startsWith("00:") && (await page.locator("#format-label").innerText()).includes("1-minute"));
	await page.getByLabel("Camera view").selectOption("broadcast");
	await page.getByLabel("Playback speed", { exact: true }).selectOption("64");
	const phases = new Set();
	await until(async () => { phases.add(await page.locator("#phase").innerText()); return page.locator("#final-card").isVisible(); }, 150000);
	assert(phases.has("Interval"), "The match should visibly pass through intervals");
	const score = [Number(await page.locator("#home-score").innerText()), Number(await page.locator("#away-score").innerText())];
	const downloadEvent = page.waitForEvent("download");
	await page.getByRole("button", { name: "Export match" }).click();
	const download = await downloadEvent;
	let json = "";
	for await (const chunk of await download.createReadStream()) json += chunk;
	const exported = JSON.parse(json);
	await writeFile(new URL("match-export.json", output), json);
	assert.deepEqual(score, [exported.result.score.home, exported.result.score.away]);
	assert.equal(exported.seed, "broadcast-check"); assert.equal(exported.request.ruleset.turnSeconds, 60);
	assert(exported.result.events.some(event => event.kind === "matchEnd"));
	await page.screenshot({ path: new URL("final.png", output).pathname });
	record("New seeded exhibition runs through intervals to full time; export matches displayed result");
	await page.getByRole("button", { name: "Match center", exact: true }).click();
	await page.getByRole("tab", { name: "Statistics" }).click();
	const points = page.locator(".stat-row").filter({ has: page.getByText("Points", { exact: true }) });
	assert.deepEqual(await points.locator("strong").allTextContents(), score.map(String));
	await page.getByRole("tab", { name: "Commentary" }).click();
	assert(await page.locator("#feed-content li").count() > 0);
	record("Match center statistics and commentary agree with completed match");
	await page.getByRole("button", { name: "Close match center" }).click();
	await page.getByRole("button", { name: "New match", exact: true }).click();
	await page.getByRole("button", { name: "Start new match" }).click();
	await until(async () => !await page.locator("#final-card").isVisible() && !(await page.locator("#loading").isVisible()));
	await page.getByLabel("Playback speed", { exact: true }).selectOption("64");
	await until(() => page.locator("#final-card").isVisible(), 150000);
	const repeatEvent = page.waitForEvent("download");
	await page.getByRole("button", { name: "Export match" }).click();
	let repeated = "";
	for await (const chunk of await (await repeatEvent).createReadStream()) repeated += chunk;
	assert.deepEqual(JSON.parse(repeated), exported);
	record("Restarting the same seed and format reproduces the complete browser result");
	// The interval between Turns is five minutes of match time the engine simulates in
	// full (law 1.3). Played straight it is five minutes of an empty court -- at 8x,
	// thirty-seven seconds of one -- and the broadcast reads as hung. The show holds the
	// interval for a beat and rejoins at the restart, so the next Turn has to arrive in
	// far less than the interval's own length.
	await page.getByRole("button", { name: "New match", exact: true }).click();
	await page.getByRole("button", { name: "Start new match" }).click();
	await until(async () => !await page.locator("#final-card").isVisible() && !(await page.locator("#loading").isVisible()));
	await page.getByLabel("Playback speed", { exact: true }).selectOption("8");
	// The Turn the interval interrupted is read in the same sample as the phase: the
	// broadcast holds an interval for a beat of match time, which at 8x is well under a
	// second of wall clock, so a poll that read the two separately could straddle the
	// rejoin and then sit waiting for a Turn that had already been and gone.
	let heldTurn = null;
	await until(async () => {
		const state = await page.evaluate(() => ({ phase: document.querySelector("#phase").textContent, turn: document.querySelector("#turn").textContent }));
		if (state.phase !== "Interval") return false;
		heldTurn = state.turn; return true;
	}, 60000, "a Turn to end");
	const enteredInterval = Date.now();
	await until(async () => (await page.locator("#turn").innerText()) !== heldTurn, 60000, async () => `play to resume after the interval (${await hudState(page)})`);
	const rejoinSeconds = (Date.now() - enteredInterval) / 1000;
	assert(rejoinSeconds < 20, `Play resumed ${rejoinSeconds.toFixed(1)}s after the interval began; the broadcast should rejoin at the restart`);
	await until(async () => (await page.locator("#phase").innerText()) !== "Interval", 20000, "the interval to leave the scorebug");
	// Live or buffering, but not still advancing: the playhead is the viewer's again.
	assert(["Live", "Buffering"].includes(await page.locator("#status").innerText()), `The feed should be playing after the rejoin (${await hudState(page)})`);
	record(`Broadcast rejoins at the restart rather than playing out the five-minute interval (${heldTurn} + ${rejoinSeconds.toFixed(1)}s)`);
	const mobile = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, deviceScaleFactor: 1 });
	mobile.on("pageerror", error => errors.push(error.message));
	await mobile.goto(BROADCAST);
	await mobile.getByRole("button", { name: "Watch the match" }).click();
	await mobile.waitForTimeout(800);
	await mobile.screenshot({ path: new URL("mobile.png", output).pathname });
	assert(await mobile.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
	for (const id of ["play", "camera", "center-toggle", "settings-toggle"]) {
		const bounds = await mobile.locator(`#${id}`).boundingBox();
		assert(bounds && bounds.x >= 0 && bounds.x + bounds.width <= 390 && bounds.y + bounds.height <= 844, `${id} must fit the phone viewport`);
	}
	await mobile.getByRole("button", { name: "Match center", exact: true }).click();
	await mobile.getByRole("tab", { name: "Statistics" }).click();
	assert(await mobile.locator("#stats").isVisible());
	record("Phone broadcast has no horizontal overflow and its controls and match center remain usable");
	await mobile.close();
	const recovery = await browser.newPage({ viewport: { width: 1100, height: 760 } });
	await recovery.route("**/assets/simulation.worker-*.js", route => route.abort());
	await recovery.goto(BROADCAST);
	await recovery.locator("#error").waitFor();
	assert.match(await recovery.locator("#error-message").innerText(), /worker could not run/);
	await recovery.unroute("**/assets/simulation.worker-*.js");
	await recovery.getByRole("button", { name: "Retry broadcast" }).click();
	await recovery.getByRole("button", { name: "Watch the match" }).waitFor();
	record("Worker startup failure displays recovery instructions and retry restores the broadcast");
	await recovery.close();
	const noGraphics = await browser.newPage();
	await noGraphics.addInitScript(() => {
		const getContext = HTMLCanvasElement.prototype.getContext;
		HTMLCanvasElement.prototype.getContext = function(kind, ...args) {
			return kind === "webgl2" ? null : getContext.call(this, kind, ...args);
		};
	});
	await noGraphics.goto(BROADCAST);
	await noGraphics.locator("#error").waitFor();
	assert.match(await noGraphics.locator("#error-message").innerText(), /WebGL 2/);
	record("Unavailable WebGL shows an actionable error instead of an empty screen");
	await noGraphics.close();
	const rigid = await browser.newPage();
	rigid.on("pageerror", error => errors.push(error.message));
	await rigid.goto(`${BROADCAST}&soft=0`);
	await rigid.getByRole("button", { name: "Watch the match" }).waitFor();
	assert.equal(await rigid.locator("#soft").isChecked(), false, "?soft=0 must pin the soft pass off and say so in the settings");
	await rigid.close();
	record("The soft pass is a setting, and ?soft=0 pins it off for a harness");
	assert.deepEqual(errors, []);
	record("No browser exceptions or console errors");
	await writeFile(new URL("verification.json", output), JSON.stringify({ checks, score, phases: [...phases], errors }, null, 2));
} finally { await browser?.close(); server.kill("SIGTERM"); }
