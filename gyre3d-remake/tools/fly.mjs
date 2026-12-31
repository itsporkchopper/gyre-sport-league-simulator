/**
 * The free camera from a terminal, so that whatever is at the keyboard need not be able to see one.
 *
 *   node tools/fly.mjs [--seed gyre] [--home 0] [--away 1] [--cosmic] [--size 1280x720] [--url http://localhost:5199] step...
 *
 * Steps run in order. One ending in .png takes the picture there, graphics included; anything else is JavaScript with
 * `free` (the same object as `G.free` in the page: `free.help()` lists it) and `G` in scope, awaited, and what it answers
 * is printed. For example:
 *
 *   node tools/fly.mjs --cosmic "free.events('score').slice(0, 3)" "free.at(251.4)" "free.orbit('ball', { r: 5 })" /tmp/a.png
 *
 * Needs the app served (npm run dev) and Chrome.
 */
import { resolve } from "node:path";
import { chromium } from "playwright-core";
const arg = { seed: "gyre", home: "0", away: "1", size: "1280x720", url: "http://localhost:5199", q: "high", cosmic: "0" }, steps = [];
for (let i = 2; i < process.argv.length; i++) { const a = process.argv[i], k = a.slice(2); if (a === "--cosmic") arg.cosmic = "1"; else if (a.startsWith("--") && k in arg) { arg[k] = process.argv[++i]; } else if (a.startsWith("--")) { console.error(`No such option: ${a}`); process.exit(2); } else steps.push(a); }
if (!steps.length) { console.error("Nothing to do. Give it a step, such as \"free.help()\"."); process.exit(2); }
const [width, height] = arg.size.split("x").map(Number), b = await chromium.launch({ channel: "chrome", headless: true, args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] }); let bad = 0;
try {
	const p = await b.newPage({ viewport: { width, height } }); p.on("pageerror", (e) => { bad = 1; console.error(e.message); });
	await p.goto(`${arg.url}/?${new URLSearchParams({ still: "", seed: arg.seed, home: arg.home, away: arg.away, q: arg.q, cosmic: arg.cosmic })}`); await p.waitForFunction("window.G?.night?.film.done", null, { timeout: 90000 }); await p.evaluate("G.free.at(20)");
	for (const s of steps) {
		if (s.endsWith(".png")) { await p.evaluate("G.free.set({})"); await p.waitForTimeout(120); await p.screenshot({ path: resolve(s) }); console.log(resolve(s)); continue; }
		try { const r = await p.evaluate(`(async () => { const free = G.free; return await (${s}); })()`); console.log(typeof r === "string" ? r : JSON.stringify(r)); } catch (e) { bad = 1; console.error(`${s}\n  ${e.message.split("\n")[0]}`); break; }
	}
} finally { await b.close(); }
process.exit(bad);
