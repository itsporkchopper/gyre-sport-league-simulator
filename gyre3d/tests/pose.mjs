/**
 * Pose review. `browser.mjs` proves the lab runs and `look.mjs` photographs the
 * broadcast, but neither of them ever looks at the athlete: a rig change that puts a
 * knee through a shin or opens a seam at the waist passes every flow test in the suite,
 * because no assertion in it can see geometry.
 *
 * This drives the built Player Lab -- which is entirely URL-driven, so a frame is a
 * query string -- and saves one PNG per (clip, camera, time) into `artifacts/pose/`.
 * The defaults are a contact sheet of the poses a rig gets wrong: the stride at three
 * speeds, the two ends of a throw, a carry, a slide, a block and the top of a leap,
 * each from the angle that shows what it does.
 *
 *   node tests/pose.mjs                  the sheet
 *   node tests/pose.mjs steadyRun quarter 1.4 2.0 2.6    one clip, one camera, times
 *
 * `SPEED`, `SIDE` and `NUMBER` override the pace and the kit for a named shot. Without
 * SPEED a named shot runs at the clip's own speed, because a walk clip photographed at
 * a run's pace is a picture of neither.
 *
 * Run `npx vite build` first; this photographs `dist/`, not the sources.
 */
import { chromium } from "playwright";
import { spawn } from "node:child_process";
import { mkdir, rm } from "node:fs/promises";

/** [clip, camera, time, speed] -- the poses worth looking at after any rig change. */
const SHEET = [
	["steadyWalk", "quarter", 1.10, 1.4], ["steadyWalk", "side", 1.35, 1.4],
	["steadyRun", "quarter", 1.20, 4], ["steadyRun", "side", 1.34, 4], ["steadyRun", "front", 1.20, 4],
	["steadySprint", "quarter", 1.16, 7], ["steadySprint", "side", 1.30, 7], ["steadySprint", "rear", 1.22, 7],
	["carry", "quarter", 1.40, 5], ["carry", "front", 1.60, 5], ["carryTurn", "quarter", 3.40, 4],
	["pass", "quarter", 0.06, 0], ["pass", "quarter", 0.20, 0], ["pass", "side", 0.16, 0],
	["shot", "quarter", 0.18, 0], ["block", "front", 0.04, 0],
	["strafeRight", "front", 1.50, 3], ["backpedal", "quarter", 1.50, 2.4],
	["leap", "side", 3.30, 4], ["standingLeap", "quarter", 3.34, 0],
	["contest", "front", 0.44, 0], ["contest", "quarter", 0.50, 0], ["contestRun", "quarter", 0.48, 4],
	["mark", "quarter", 2.00, 0], ["close", "front", 2.00, 0], ["press", "quarter", 2.00, 0],
	["guard", "front", 2.00, 0], ["guard", "side", 2.00, 0], ["strip", "quarter", 0.12, 0],
	["shield", "quarter", 2.00, 0], ["shield", "front", 2.00, 0], ["set", "quarter", 2.00, 0], ["set", "side", 2.00, 0],
	["show", "front", 2.00, 0], ["show", "quarter", 2.00, 0], ["cut", "quarter", 1.20, 4],
	["jab", "quarter", 0.18, 0], ["lob", "side", 0.20, 0], ["releaseRecover", "side", 0.20, 0],
	["mark", "quarter", 0.45, 0], ["setShot", "side", 1.0, 0], ["setShot", "side", 1.24, 0], ["setShot", "quarter", 1.36, 0],
	["bobble", "quarter", 0.78, 0], ["bobble", "side", 0.78, 0], ["blindCatch", "quarter", 0.46, 4], ["blindCatch", "side", 0.62, 4],
	["oneHandCatch", "front", 0.50, 0], ["oneHandCatch", "quarter", 0.66, 0], ["snatch", "quarter", 0.46, 0], ["drop", "quarter", 0.68, 0],
	["idle", "quarter", 2.00, 0], ["idle", "front", 5.00, 0],
	["turnLeft", "quarter", 3.20, 4], ["brake", "side", 3.10, 5],
];

const [clip, camera, ...times] = process.argv.slice(2);
// A named shot takes the clip's own speed unless SPEED says otherwise; the lab picks
// that up from the absent parameter. Defaulting it to a number here is how a walk clip
// gets photographed at a run's pace, which is a picture of neither.
const shots = clip
	? times.map(t => [clip, camera ?? "quarter", Number(t), process.env.SPEED])
	: SHEET;
const output = new URL("../artifacts/pose/", import.meta.url);
// The whole sheet replaces the whole sheet; a named shot is a second look at one pose
// and must not take the frames it is being compared against with it.
if (!clip) await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });
const server = spawn(process.execPath, ["node_modules/vite/bin/vite.js", "preview", "--host", "127.0.0.1", "--port", "4178", "--strictPort"], { stdio: "pipe" });
let log = "";
server.stdout.on("data", c => { log += c; }); server.stderr.on("data", c => { log += c; });
const until = async (predicate, timeout = 20000) => {
	const deadline = Date.now() + timeout;
	while (Date.now() < deadline) { if (await predicate()) return; await new Promise(r => setTimeout(r, 100)); }
	throw new Error("timeout");
};
let browser;
const errors = [];
try {
	await until(async () => { if (server.exitCode !== null) throw new Error(log); try { return (await fetch("http://127.0.0.1:4178/")).ok; } catch { return false; } });
	browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
	const page = await browser.newPage({ viewport: { width: 1180, height: 1060 }, deviceScaleFactor: 2 });
	page.on("pageerror", e => errors.push(e.message));
	page.on("console", m => { if (m.type() === "error") errors.push(m.text()); });
	for (const [name, view, time, speed] of shots) {
		const query = new URLSearchParams({ clip: name, camera: view, time: String(time), paused: "1", contacts: "0", treadmill: "0",
			side: process.env.SIDE ?? "home", number: process.env.NUMBER ?? "7" });
		// `FATIGUE` poses the athlete as tired as the engine ever reports one: the carriage
		// only shows in the last minutes of a Turn, and a sheet that cannot photograph it
		// cannot review it. See `labFatigue` in `src/playerlab/scenarios.ts`.
		if (process.env.FATIGUE) query.set("fatigue", process.env.FATIGUE);
		if (speed !== undefined) query.set("speed", String(speed));
		await page.goto(`http://127.0.0.1:4178/playerlab.html?${query}`);
		// The lab paints once the first pose is solved; the readout is the signal.
		await page.locator("#timecode").waitFor({ timeout: 60000 });
		await page.waitForTimeout(900);
		const file = `${name}-${view}-${String(time).replace(".", "_")}.png`;
		await page.locator("#stage canvas").screenshot({ path: new URL(file, output).pathname });
		process.stdout.write(`${file}\n`);
	}
} finally {
	await browser?.close();
	server.kill();
}
console.log(errors.length ? `ERRORS:\n${[...new Set(errors)].join("\n")}` : `${shots.length} frames in artifacts/pose/`);
