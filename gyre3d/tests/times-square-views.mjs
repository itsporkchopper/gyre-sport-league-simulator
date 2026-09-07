/** Check the authored city through the actual standalone match renderer. */
import { chromium } from "playwright";
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";

const output = new URL("../artifacts/arenas/times-square/views/", import.meta.url);
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
const errors = [];
page.on("pageerror", error => errors.push(error.message));
page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
try {
	await page.goto(`${process.env.GYRE_TEST_ORIGIN ?? "http://127.0.0.1:4181"}/broadcast.html?arena=times-square&render=clean`);
	await page.locator('[data-arena="times-square"][data-arena-status="ready"]').waitFor({ timeout: 90000 });
	assert.equal(await page.locator("#venue-label").innerText(), "Times Square");
	await page.locator("#watch").click();
	await page.waitForFunction(() => Number(document.querySelector("#scrubber")?.value) > 3, {}, { timeout: 60000 });
	await page.locator("#play").click();
	for (const camera of ["broadcast", "reverse", "drone", "courtside"]) {
		await page.locator("#camera").selectOption(camera);
		await page.waitForTimeout(1800);
		await page.screenshot({ path: new URL(`${camera}.png`, output).pathname });
		console.log(`PASS ${camera} view renders with Times Square loaded`);
	}
	await page.setViewportSize({ width: 430, height: 932 });
	await page.locator("#camera").selectOption("broadcast");
	await page.waitForTimeout(1800);
	await page.screenshot({ path: new URL("portrait.png", output).pathname });
	assert.deepEqual(errors, []);
	await writeFile(new URL("results.json", output), JSON.stringify({ errors, cameras: ["broadcast", "reverse", "drone", "courtside", "portrait"] }, null, 2));
	console.log("PASS standalone arena selection, camera changes and portrait resize without runtime errors");
} finally { await browser.close(); }
