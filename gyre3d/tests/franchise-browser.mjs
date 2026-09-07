import { chromium } from "playwright";
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
const out=new URL("../artifacts/franchise/",import.meta.url);await mkdir(out,{recursive:true});
const browser=await chromium.launch({headless:true});
const page=await browser.newPage({viewport:{width:1440,height:1050}});
const errors=[];page.on("pageerror",e=>errors.push(e.message));
const pass=message=>console.log(`PASS ${message}`);
const idle=async(timeout=120000)=>{await page.waitForFunction(()=>document.querySelector(".workspace") && !document.body.classList.contains("busy"),{},{timeout});};
try {
await page.goto(process.env.GYRE_TEST_URL ?? "http://127.0.0.1:5178/");
await page.getByRole("button",{name:"Create league"}).waitFor();
await page.screenshot({path:new URL("setup.png",out).pathname});
await page.getByRole("button",{name:"Create league"}).click();await idle();
assert.equal(await page.locator("h1").innerText(),"The front office");
await page.screenshot({path:new URL("overview.png",out).pathname,fullPage:true});pass("Create managed league and render opening-day dashboard");
await page.getByRole("button",{name:"My club",exact:true}).click();
await page.getByRole("button",{name:"Save game plan"}).waitFor();
await page.locator("#tactics-form select[name=tempo]").selectOption("fast");
await page.getByRole("button",{name:"Save game plan"}).click();await idle();
assert.equal(await page.locator("#tactics-form select[name=tempo]").inputValue(),"fast");
await page.getByRole("button",{name:"Save lineup",exact:true}).click();await idle();
assert.match(await page.locator("#content").innerText(),/Your selected lineup is active/);pass("Save lineup and tactics through controller");
await page.getByRole("button",{name:"Players & scouting",exact:true}).click();
await page.locator("#player-search").fill("zzzzzz");
await page.getByText("No matching players",{exact:true}).waitFor();
await page.locator("#player-search").fill("");
await page.locator("tbody .player-link").first().click();
await page.locator("#compare-player").selectOption({index:1});
await page.getByRole("heading",{name:"Player comparison"}).waitFor();
await page.getByRole("button",{name:"Close dialog"}).click();pass("Search and compare real league players");
await page.getByRole("button",{name:"Overview",exact:true}).click();
await page.getByRole("button",{name:"Watch game",exact:true}).click();
await page.locator("#watch").waitFor({state:"visible",timeout:30000});
await page.locator("#watch").click();
await page.waitForFunction(()=>Number(document.querySelector("#scrubber")?.value)>5,{},{timeout:30000});
await page.locator("#play").click();await page.waitForTimeout(450);
const paused=await page.locator("#clock").innerText();await page.waitForTimeout(350);
assert.equal(await page.locator("#clock").innerText(),paused);
await page.locator("#camera").selectOption("overhead");
await page.screenshot({path:new URL("watch.png",out).pathname});
// The worker streams every 0.1s snapshot of a 45-minute fixture, so playing
// one out to the whistle is minutes of wall clock, not seconds.
await page.locator("#watch-finish").click();await idle(900000);
await page.waitForFunction(()=>document.querySelector("#status")?.textContent==="Final",{},{timeout:30000});
const score=[await page.locator("#home-score").innerText(),await page.locator("#away-score").innerText()];
await page.locator("#watch-close").click();
await page.getByRole("button",{name:"Game center",exact:true}).click();
await page.locator("#fixture-day").selectOption("1");await page.locator("#fixture-team").selectOption("t01");
await page.getByRole("button",{name:"Box score"}).click();
assert.deepEqual(await page.locator(".box-scoreboard strong").allTextContents(),score);
await page.screenshot({path:new URL("box-score.png",out).pathname});
await page.getByRole("button",{name:"Close dialog"}).click();pass("Watched fixture pause/camera/skip and identical persisted final score");
await page.getByRole("button",{name:"League settings",exact:true}).click();
await page.locator("#control-form select").selectOption("");
await page.getByRole("button",{name:"Change control",exact:true}).click();await idle();
await page.getByRole("button",{name:"Overview",exact:true}).click();
await page.getByRole("heading",{name:"Around the league",exact:true}).waitFor();
await page.reload();await page.getByRole("button",{name:"Continue league"}).click();await idle();await page.getByRole("heading",{name:"Around the league",exact:true}).waitFor();pass("Observer switching and persisted reload");
await page.locator("#advance-mode").selectOption("season");await page.locator("#advance-button").click();await idle();
await page.getByRole("button",{name:"History & records",exact:true}).click();
await page.getByRole("heading",{name:"The history books",exact:true}).waitFor();
assert.match(await page.locator("#content").innerText(),/1 completed seasons/);
await page.screenshot({path:new URL("history.png",out).pathname,fullPage:true});pass("Observer completes season and offseason");
await page.getByRole("button",{name:"League settings",exact:true}).click();
await page.locator("#control-form select").selectOption("t01");
await page.getByRole("button",{name:"Change control",exact:true}).click();await idle();
await page.getByRole("button",{name:"Front office",exact:true}).click();
await page.getByRole("heading",{name:"The front office desk",exact:true}).waitFor();
if(await page.locator("[data-trade]").count()){
 await page.locator("[data-trade]").first().click();await page.locator("[data-confirm-trade]").waitFor();
 if(await page.locator("[data-confirm-trade]").isEnabled()){await page.locator("[data-confirm-trade]").click();await idle();pass("Accepted trade executes from a reviewed proposal");}else await page.getByRole("button",{name:"Close dialog"}).click();
}
await page.locator("#advance-mode").selectOption("toDecision");await page.locator("#advance-button").click();await idle();
let decisionCount=0, drafted=0, resigned=0;
while(decisionCount++<35){
 await page.getByRole("heading",{name:"The front office desk",exact:true}).waitFor();
 if(await page.locator("[data-draft]").count()){await page.locator("[data-draft]").first().click();await idle();drafted++;}
 else if(await page.locator("[data-resign][data-keep=true]").count()){await page.locator("[data-resign][data-keep=true]").click();await idle();resigned++;}
 else if(await page.locator("[data-simple=skipFreeAgency]").count()){await page.locator("[data-simple=skipFreeAgency]").click();await idle();}
 else if(await page.locator(".decision-banner").count()){
  await page.getByRole("button",{name:"League settings",exact:true}).click();await page.locator("#auto-mode").check();await idle();
  await page.locator("#advance-mode").selectOption("nextPhase");await page.locator("#advance-button").click();await idle();
  await page.getByRole("button",{name:"Front office",exact:true}).click();
 }else break;
}
assert.ok(drafted>0);assert.ok(resigned>0);pass(`Managed offseason: ${drafted} draft picks, ${resigned} contract decisions`);
await page.getByRole("button",{name:"League settings",exact:true}).click();
const downloadPromise=page.waitForEvent("download");await page.getByRole("button",{name:"Export league",exact:true}).click();
const file=await downloadPromise;const backupPath=new URL("verified-save.json",out).pathname;await file.saveAs(backupPath);
const {readFile}=await import("node:fs/promises");const backup=JSON.parse(await readFile(backupPath,"utf8"));
const malformed=structuredClone(backup);malformed.state.active.matchday=9999;
await page.locator("#import-file").setInputFiles({name:"invalid.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(malformed))});
await page.locator("#confirm-import").click();await page.locator("#toast.error").waitFor();await idle();
assert.match(await page.locator("#toast").innerText(),/Invalid league save/);pass("Malformed import is rejected without replacing current league");
await page.locator("#import-file").setInputFiles(backupPath);await page.locator("#confirm-import").click();await idle();pass("Exported league imports successfully");
await page.locator("#control-form select").selectOption("");await page.getByRole("button",{name:"Change control",exact:true}).click();await idle();
await page.getByRole("button",{name:"History & records",exact:true}).click();await page.getByRole("heading",{name:"The history books",exact:true}).waitFor();
await page.setViewportSize({width:390,height:844});
await page.screenshot({path:new URL("mobile-history.png",out).pathname,fullPage:true});
assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
await page.getByRole("button",{name:"Toggle navigation"}).click();
await page.getByRole("button",{name:"Overview",exact:true}).click();
await page.getByRole("heading",{name:"Around the league",exact:true}).waitFor();
await page.screenshot({path:new URL("mobile-overview.png",out).pathname,fullPage:true});
assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);pass("Mobile navigation and no page overflow");
assert.deepEqual(errors,[]);pass("No browser runtime exceptions");
await writeFile(new URL("results.json",out),JSON.stringify({passed:true,score,errors},null,2));
}finally{await browser.close();}
