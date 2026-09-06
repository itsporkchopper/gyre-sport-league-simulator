import { chromium } from "playwright";
import { spawn } from "node:child_process";
const server = spawn(process.execPath, ["node_modules/vite/bin/vite.js", "preview", "--host", "127.0.0.1", "--port", "4174", "--strictPort"], { stdio: "ignore" });
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
page.setDefaultTimeout(240000);
page.on("pageerror", e => console.log("PAGEERROR", e.message));
for (let i = 0; i < 60; i++) { try { if ((await fetch("http://127.0.0.1:4174/")).ok) break; } catch {} await new Promise(r => setTimeout(r, 500)); }
await page.goto("http://127.0.0.1:4174/broadcast.html");
await page.getByRole("button", { name: "Watch the match" }).waitFor({ timeout: 120000 });
await page.getByRole("button", { name: "Watch the match" }).click();
await page.getByRole("button", { name: "Broadcast settings", exact: true }).click();
await page.getByLabel("Match seed", { exact: true }).fill("probe-final");
await page.getByLabel("Format", { exact: true }).selectOption("60");
await page.getByRole("button", { name: "Start new match" }).click();
await page.getByLabel("Playback speed", { exact: true }).selectOption("64");
const t0 = Date.now();
for (let i = 0; i < 300; i++) {
	await page.waitForTimeout(3000);
	const s = await page.evaluate(() => ({
		clock: document.querySelector("#clock")?.textContent, turn: document.querySelector("#turn")?.textContent,
		phase: document.querySelector("#phase")?.textContent, status: document.querySelector("#status")?.textContent,
		final: !document.querySelector("#final-card")?.hidden,
	}));
	console.log(`${((Date.now() - t0) / 1000).toFixed(0)}s`, JSON.stringify(s));
	if (s.final) break;
}
const card = await page.evaluate(() => ({
	label: document.querySelector("#final-label")?.textContent,
	winner: document.querySelector("#winner")?.textContent,
	detail: document.querySelector("#result-detail")?.textContent,
	buttons: [...document.querySelectorAll("#final-card button")].map(b => b.textContent),
	status: document.querySelector("#status")?.textContent,
}));
console.log("FINAL CARD", JSON.stringify(card));
const dl = page.waitForEvent("download");
await page.getByRole("button", { name: "Export match" }).click();
const file = await dl;
console.log("EXPORT", file.suggestedFilename());
await browser.close(); server.kill("SIGTERM");
