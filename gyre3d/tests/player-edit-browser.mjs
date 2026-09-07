/**
 * The commissioner edit, end to end in a real browser: the toggle that reveals
 * it, the form that submits it, and the reload that proves the league kept it.
 *
 * Run against a dev server: `npm run dev -- --port 5178` then
 * `node tests/player-edit-browser.mjs` (or set GYRE_TEST_URL).
 */
import { chromium } from "playwright";
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";

const out = new URL("../artifacts/franchise/", import.meta.url);
await mkdir(out, { recursive: true });
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 1050 } });
const errors = [];
page.on("pageerror", e => errors.push(e.message));
const pass = message => console.log(`PASS ${message}`);
const idle = (timeout = 120000) => page.waitForFunction(() => document.querySelector(".workspace") && !document.body.classList.contains("busy"), {}, { timeout });

try {
	await page.goto(process.env.GYRE_TEST_URL ?? "http://127.0.0.1:5178/");
	await page.getByRole("button", { name: "Create league" }).waitFor();
	await page.getByRole("button", { name: "Create league" }).click();
	await idle();

	// The editor is hidden until the commissioner asks for it.
	await page.getByRole("button", { name: "Players & scouting", exact: true }).click();
	await page.locator("tbody .player-link").first().click();
	await page.locator(".player-profile").waitFor();
	assert.equal(await page.locator("#edit-player-form").count(), 0);
	await page.getByRole("button", { name: "Close dialog" }).click();
	pass("Player profile is read-only until commissioner tools are on");

	await page.getByRole("button", { name: "League settings", exact: true }).click();
	await page.locator("#commissioner-mode").check();
	await page.getByRole("button", { name: "Players & scouting", exact: true }).click();
	const original = await page.locator("tbody .player-link").first().innerText();
	await page.locator("tbody .player-link").first().click();
	await page.locator("#edit-player-form").waitFor();
	await page.screenshot({ path: new URL("player-edit.png", out).pathname });

	await page.locator("#edit-player-form input[name=name]").fill("Marisol Enkvist");
	await page.locator("#edit-player-form input[name='raw.vision']").fill("97");
	await page.locator("#edit-player-form input[name=age]").fill("24");
	await page.getByRole("button", { name: "Save changes", exact: true }).click();
	await idle();
	pass(`Edited ${original} through the commissioner form`);

	await page.locator("#player-search").fill("Marisol");
	await page.locator("tbody .player-link").first().waitFor();
	assert.equal(await page.locator("tbody .player-link").first().innerText(), "Marisol Enkvist");

	await page.reload();
	await page.getByRole("button", { name: "Continue league" }).click();
	await idle();
	await page.getByRole("button", { name: "Players & scouting", exact: true }).click();
	await page.locator("#player-search").fill("Marisol");
	await page.locator("tbody .player-link").first().click();
	await page.locator(".player-profile").waitFor();
	const profile = await page.locator(".player-profile").innerText();
	assert.match(profile, /Marisol Enkvist/);
	assert.match(profile, /24 years/);
	assert.equal(await page.locator("#edit-player-form input[name='raw.vision']").inputValue(), "97");
	pass("Edit survives the reload and reaches the persisted save");

	// A blank name reads as "leave it alone", so the form submits nothing at all.
	await page.locator("#edit-player-form").evaluate(form => { form.noValidate = true; });
	await page.locator("#edit-player-form input[name=name]").fill("   ");
	await page.getByRole("button", { name: "Save changes", exact: true }).click();
	await page.locator("#toast").waitFor();
	assert.match(await page.locator("#toast").innerText(), /Nothing changed/);
	assert.equal(await page.locator("#edit-player-form").count(), 1, "a no-op submit leaves the profile open");
	await page.getByRole("button", { name: "Close dialog" }).click();
	pass("A submit that moves nothing is reported, not sent");

	await page.getByRole("button", { name: "League settings", exact: true }).click();
	assert.equal(await page.locator("#commissioner-mode").isChecked(), true);
	await page.locator("#commissioner-mode").uncheck();
	await page.getByRole("button", { name: "Players & scouting", exact: true }).click();
	await page.locator("tbody .player-link").first().click();
	await page.locator(".player-profile").waitFor();
	assert.equal(await page.locator("#edit-player-form").count(), 0);
	await page.getByRole("button", { name: "Close dialog" }).click();
	pass("Commissioner mode is remembered across the reload and switches back off");

	assert.deepEqual(errors, []);
	pass("No browser runtime exceptions");
} finally {
	await browser.close();
}
