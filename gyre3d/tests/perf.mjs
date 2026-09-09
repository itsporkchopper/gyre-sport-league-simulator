// Perf harness: headed chromium (real GPU), measures startup and steady-state frame stats,
// and takes a CPU profile of the steady state, printing self time by function.
// node tests/perf.mjs [url] [seconds]
import { chromium } from "playwright";
const url = process.argv[2] ?? "http://127.0.0.1:5211/broadcast.html";
const seconds = Number(process.argv[3] ?? 10);
const browser = await chromium.launch({ headless: false, args: ["--window-position=0,0"] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
await page.addInitScript(() => {
  const p = window.__probe = { frames: 0, cpu: 0, maxCpu: 0, start: performance.now(), intervals: [], cpus: [], draws: 0, longTasks: [], firstRaf: 0 };
  try { new PerformanceObserver(list => { for (const e of list.getEntries()) p.longTasks.push([Math.round(e.startTime), Math.round(e.duration)]); }).observe({ type: "longtask", buffered: true }); } catch {}
  let frameDraws = 0;
  const proto = WebGL2RenderingContext.prototype; for (const name of ["drawElements", "drawArrays", "drawElementsInstanced", "drawArraysInstanced"]) { const o = proto[name]; proto[name] = function(...a) { frameDraws++; return o.apply(this, a); }; }
  // Other per-frame GL traffic worth knowing about: shader links (a compile mid-match is a
  // hitch), buffer and texture uploads, and program switches.
  p.gl = { linkProgram: 0, bufferSubData: 0, bufferData: 0, texImage2D: 0, texSubImage2D: 0, useProgram: 0 }; p.linkFrames = [];
  for (const name of Object.keys(p.gl)) { const o = proto[name]; proto[name] = function(...a) { p.gl[name]++; if (name === "linkProgram") p.linkFrames.push(p.frames); return o.apply(this, a); }; }
  const origRaf = window.requestAnimationFrame.bind(window);
  let lastT = 0;
  window.requestAnimationFrame = cb => origRaf(t => {
    frameDraws = 0; const s = performance.now(); cb(t); const d = performance.now() - s;
    if (!p.firstRaf) p.firstRaf = s;
    p.frames++; p.cpu += d; p.cpus.push(d); p.maxCpu = Math.max(p.maxCpu, d); if (lastT) p.intervals.push(t - lastT); lastT = t; p.draws = frameDraws;
  });
  p.reset = () => { p.frames = 0; p.cpu = 0; p.maxCpu = 0; p.start = performance.now(); p.intervals = []; p.cpus = []; for (const k of Object.keys(p.gl)) p.gl[k] = 0; p.linkFrames = []; };
  p.report = () => { const el = (performance.now() - p.start) / 1000; const iv = p.intervals.slice().sort((a, b) => a - b); const cp = p.cpus.slice().sort((a, b) => a - b); const q = (a, f) => a[Math.floor(a.length * f)]?.toFixed(1); return { seconds: +el.toFixed(1), frames: p.frames, fps: +(p.frames / el).toFixed(1), avgCpuMs: +(p.cpu / p.frames).toFixed(2), cpuP50: q(cp, .5), cpuP90: q(cp, .9), cpuP99: q(cp, .99), maxCpuMs: +p.maxCpu.toFixed(1), frameP50: q(iv, .5), frameP95: q(iv, .95), draws: p.draws, glPerFrame: Object.fromEntries(Object.entries(p.gl).map(([k, v]) => [k, +(v / p.frames).toFixed(1)])), linkFrames: p.linkFrames.slice(0, 20), canvas: [...document.querySelectorAll("canvas")].map(c => c.width + "x" + c.height) }; };
});
const errors = [];
page.on("pageerror", e => errors.push(e.message));
page.on("console", m => { if (m.type() === "error") errors.push(m.text()); });
const t0 = Date.now();
await page.goto(url);
await page.getByRole("button", { name: "Watch the match" }).waitFor({ timeout: 300000 });
const startupMs = Date.now() - t0;
console.log(JSON.stringify({ startupMs, longTasksOver100ms: await page.evaluate(() => window.__probe.longTasks.filter(t => t[1] > 100)) }));
await page.getByRole("button", { name: "Watch the match" }).click();
await page.waitForTimeout(2500);
const cdp = await page.context().newCDPSession(page);
await cdp.send("Profiler.enable"); await cdp.send("Profiler.setSamplingInterval", { interval: 200 }); await cdp.send("Profiler.start");
await page.evaluate(() => window.__probe.reset());
await page.waitForTimeout(seconds * 1000);
const report = await page.evaluate(() => ({ ...window.__probe.report(), status: document.getElementById("status")?.textContent, clock: document.getElementById("clock")?.textContent, longTasks: window.__probe.longTasks.filter(t => t[1] > 100) }));
const { profile } = await cdp.send("Profiler.stop");
console.log(JSON.stringify(report));
// A census of what is drawn: the scene is caught off its own matrix update.
const census = await page.evaluate(async () => {
  const names = performance.getEntriesByType("resource").map(r => r.name);
  const threeUrl = names.find(n => /deps\/three\.js/.test(n)) ?? names.find(n => /three/.test(n));
  let THREE = await import(threeUrl);
  if (!THREE.Object3D) THREE = Object.values(THREE).find(v => v && v.Object3D) ?? THREE;
  if (!THREE.Object3D) return "no three at " + threeUrl;
  const orig = THREE.Object3D.prototype.updateMatrixWorld;
  THREE.Object3D.prototype.updateMatrixWorld = function (f) { if (this.isScene) window.__scene = this; return orig.call(this, f); };
  await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
  THREE.Object3D.prototype.updateMatrixWorld = orig;
  const scene = window.__scene; if (!scene) return "no scene";
  const rows = new Map(); let objects = 0, drawn = 0, shadowDrawn = 0, triangles = 0;
  const athleteRoots = []; scene.traverse(o => { if (o.userData?.playerId) athleteRoots.push(o); });
  const visibleChain = o => { for (let n = o; n; n = n.parent) if (!n.visible) return false; return true; };
  const under = o => { for (let n = o; n; n = n.parent) if (n.userData?.playerId) return n.visible ? "athlete(visible)" : "athlete(hidden)"; return "arena"; };
  scene.traverse(o => {
    objects++;
    if (!(o.isMesh || o.isLine || o.isSprite || o.isPoints)) return;
    const vis = visibleChain(o); if (!vis) return;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    const key = `${under(o)} ${o.type} ${mats.map(m => m.type).join("+")}${o.isInstancedMesh ? " x" + o.count : ""} shadow=${o.castShadow ? 1 : 0}`;
    rows.set(key, (rows.get(key) ?? 0) + 1);
    drawn++; if (o.castShadow) shadowDrawn++;
    const g = o.geometry; if (g) { const n = g.index ? g.index.count / 3 : g.attributes.position.count / 3; triangles += n * (o.isInstancedMesh ? o.count : 1); }
  });
  return { objects, drawn, shadowDrawn, triangles: Math.round(triangles), athletes: athleteRoots.length, visibleAthletes: athleteRoots.filter(a => a.visible).length, rows: [...rows.entries()].sort((a, b) => b[1] - a[1]).slice(0, 30) };
});
console.log("-- census --\n" + JSON.stringify(census, null, 0).replace(/\],\[/g, "],\n["));
// Aggregate self time per function and per file.
const byId = new Map(profile.nodes.map(n => [n.id, n]));
const self = new Map(), file = new Map();
const dts = profile.timeDeltas; let total = 0;
for (let i = 0; i < profile.samples.length; i++) {
  const n = byId.get(profile.samples[i]); const dt = dts[i] ?? 0; total += dt;
  const f = n.callFrame; const short = f.url.replace(/^.*?\/(src|node_modules)\//, "$1/").split("?")[0];
  const key = `${f.functionName || "(anon)"} ${short}:${f.lineNumber + 1}`;
  self.set(key, (self.get(key) ?? 0) + dt); file.set(short || f.functionName, (file.get(short || f.functionName) ?? 0) + dt);
}
const top = (m, n) => [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => `${(v / total * 100).toFixed(1).padStart(5)}%  ${k}`);
console.log("-- self time by file --\n" + top(file, 25).join("\n"));
console.log("-- self time by function --\n" + top(self, 40).join("\n"));
await page.screenshot({ path: new URL("../artifacts/perf.png", import.meta.url).pathname });
if (errors.length) console.log("ERRORS", errors.slice(0, 5));
await browser.close();
