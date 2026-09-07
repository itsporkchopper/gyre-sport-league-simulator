/**
 * Picture review. The flow tests in `browser.mjs` pin the plain pipeline because
 * headless Chromium rasterises in software, so nothing in the suite ever looks at
 * the broadcast as a viewer with a GPU sees it. This boots the built broadcast at
 * an explicit tier and saves one frame per angle into `artifacts/look-*.png`, so a
 * change to the arena, the lighting or the grade can be judged rather than guessed.
 *
 * `node tests/look.mjs [tier]` -- tier defaults to cinematic.
 */
import { chromium } from "playwright";
import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";

const tier = process.argv[2] ?? "cinematic";
const output = new URL("../artifacts/", import.meta.url);
await mkdir(output, { recursive: true });
const server = spawn(process.execPath, ["node_modules/vite/bin/vite.js", "preview", "--host", "127.0.0.1", "--port", "4177", "--strictPort"], { stdio: "pipe" });
let log = "";
server.stdout.on("data", c => { log += c; }); server.stderr.on("data", c => { log += c; });
const until = async (predicate, timeout = 20000) => {
	const deadline = Date.now() + timeout;
	while (Date.now() < deadline) { if (await predicate()) return; await new Promise(r => setTimeout(r, 120)); }
	throw new Error("timeout");
};
let browser;
try {
	await until(async () => { if (server.exitCode !== null) throw new Error(log); try { return (await fetch("http://127.0.0.1:4177/")).ok; } catch { return false; } });
	browser = await chromium.launch({ headless: true });
	const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
	const errors = [];
	page.on("pageerror", e => errors.push(e.message));
	page.on("console", m => { if (m.type() === "error") errors.push(m.text()); });
	await page.goto(`http://127.0.0.1:4177/broadcast.html?render=${tier}`);
	await page.getByRole("button", { name: "Watch the match" }).waitFor({ timeout: 180000 });
	await page.screenshot({ path: new URL("look-intro.png", output).pathname });
	await page.getByRole("button", { name: "Watch the match" }).click({ timeout: 300000 });
	await page.getByLabel("Playback speed", { exact: true }).selectOption("8", { timeout: 300000 });
	await until(async () => Number(await page.locator("#scrubber").inputValue()) > 25, 180000);
	for (const [name, view] of [["broadcast", "broadcast"], ["courtside", "courtside"], ["telephoto", "telephoto"], ["skycam", "skycam"], ["overhead", "overhead"]]) {
		await page.getByLabel("Camera view").selectOption(view, { timeout: 300000 });
		await page.waitForTimeout(4000);
		await page.screenshot({ path: new URL(`look-${name}.png`, output).pathname });
	}
	console.log(errors.length ? `ERRORS:\n${errors.join("\n")}` : `${tier}: no console errors; frames in artifacts/look-*.png`);
} finally {
	await browser?.close();
	server.kill();
}
