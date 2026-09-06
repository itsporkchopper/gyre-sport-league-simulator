import { chromium } from "playwright";
import assert from "node:assert/strict";
import { readFile, mkdir } from "node:fs/promises";
const artifacts=new URL("../artifacts/franchise/",import.meta.url);await mkdir(artifacts,{recursive:true});
const browser=await chromium.launch({headless:true});const page=await browser.newPage({viewport:{width:1440,height:1000},reducedMotion:"reduce"});const errors=[];page.on("pageerror",e=>errors.push(e.message));
const idle=()=>page.waitForFunction(()=>!!document.querySelector(".workspace")&&!document.body.classList.contains("busy"),{},{timeout:120000});
const go=async(name)=>{const button=page.getByRole("button",{name,exact:true});const route=await button.getAttribute("data-route");await button.click();if(route)await page.waitForFunction(r=>document.querySelector(".sidebar .nav-item.active")?.getAttribute("data-route")===r,route);};
const exported=async()=>{await go("League settings");const dl=page.waitForEvent("download");await go("Export league");return JSON.parse(await readFile(await (await dl).path(),"utf8"));};
try{
 await page.goto(process.env.GYRE_TEST_URL??"http://127.0.0.1:4178/");await page.getByRole("button",{name:"Create league"}).waitFor();
 await page.locator("#import-file").setInputFiles(new URL("opening.json",artifacts).pathname);await idle();
 await go("League Leaders");await page.getByRole("heading",{name:"League leaders",exact:true}).waitFor();assert.equal(await page.locator(".stats-no-leader").count(),10);
 await page.locator("#advance-button").click();await idle();await page.locator("#advance-button").click();await idle();
 const saved=await exported(),s=saved.state;
 await go("Team Stats");await page.getByRole("heading",{name:"Team stats",exact:true}).waitFor();
 assert.equal(await page.locator(".stats-table tbody tr").count(),4);
 for(const row of await page.locator(".stats-table tbody tr").all()){const id=await row.locator("[data-team]").getAttribute("data-team");assert.equal(await row.locator('[data-stat="points"]').innerText(),(s.active.teamTotals[id].points/s.active.teamTotals[id].gp).toFixed(1));}
 await page.locator("#stats-mode").selectOption("totals");await page.getByRole("button",{name:"Sort by points scored",exact:true}).click();
 const points=await page.locator('[data-stat="points"]').allTextContents();assert.deepEqual(points.map(Number),points.map(Number).sort((a,b)=>a-b));
 await go("Shooting");await page.getByRole("button",{name:"Sort by scores divided by shot attempts",exact:true}).click();
 await page.screenshot({path:new URL("team-stats.png",artifacts).pathname,fullPage:true});
 await go("Player Stats");await page.getByRole("heading",{name:"Player stats",exact:true}).waitFor();
 // Use category control, since the sidebar also has an Overview button.
 await page.locator('[data-stat-group="overview"]').click();
 const all=await page.locator(".stats-table tbody tr").count();assert.equal(all,Object.values(s.active.playerTotals).filter(p=>p.gp>0).length);
 await page.locator("#stats-mode").selectOption("perGame");await page.locator("#stats-role").selectOption("W");
 assert.ok(await page.locator(".stats-table tbody tr").count()>0);for(const row of await page.locator(".stats-table tbody tr").all())assert.equal(await row.locator("td").nth(3).innerText(),"Warden");
 await page.locator("#stats-role").selectOption("");const name=await page.locator(".stats-table [data-player]").first().innerText();await page.locator("#stats-search").fill(name);assert.equal(await page.locator(".stats-table tbody tr").count(),1);await page.locator(".stats-table [data-player]").click();await page.getByRole("dialog").first().waitFor();await go("Close dialog");await page.locator("#stats-search").fill("");
 await page.screenshot({path:new URL("player-stats.png",artifacts).pathname,fullPage:true});
 await go("League Leaders");const scoring=page.locator(".stats-leaders .panel").first();const max=Math.max(...Object.values(s.active.playerTotals).map(p=>p.points/p.gp));assert.equal(await scoring.locator("li strong").first().innerText(),max.toFixed(1));
 await page.screenshot({path:new URL("league-leaders.png",artifacts).pathname,fullPage:true});await scoring.getByRole("button",{name:"Full rankings"}).click();await page.getByRole("heading",{name:"Player stats",exact:true}).waitFor();
 await go("League Leaders");const shooting=page.locator(".stats-leaders .panel").filter({has:page.getByRole("heading",{name:"Shot conversion",exact:true})});await shooting.getByRole("button",{name:"Full rankings"}).click();await page.getByRole("heading",{name:"Player stats",exact:true}).waitFor();
 for(const row of await page.locator(".stats-table tbody tr").all()){const id=await row.locator("[data-player]").getAttribute("data-player");assert.ok(s.active.playerTotals[id].shots>=10);}
 await go("Show all players");
 await page.locator("#stats-stage").selectOption("playoffs");await page.getByRole("heading",{name:"No matching player statistics"}).waitFor();
 console.log("PASS All three routes, exact recorded values, sorting, role/search filters, profiles, leaders and competition splits");
 await go("League settings");await page.locator("#import-file").setInputFiles(new URL("verified-save.json",artifacts).pathname);await page.locator("#confirm-import").click();await idle();
 await go("Player Stats");await page.locator("#stats-season").selectOption("1");await page.locator("#stats-stage").selectOption("regular");assert.ok(await page.locator(".stats-table tbody tr").count()>0);
 await go("Team Stats");await page.getByRole("heading",{name:"Team stats",exact:true}).waitFor();assert.equal(await page.locator("#stats-season").inputValue(),"1");assert.equal(await page.locator(".stats-table tbody tr").count(),16);
 await page.setViewportSize({width:390,height:844});await page.getByRole("button",{name:"Toggle navigation"}).click();await go("League Leaders");
 await page.screenshot({path:new URL("leaders-mobile.png",artifacts).pathname,fullPage:true});
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
 await page.getByRole("button",{name:"Toggle navigation"}).click();await go("Team Stats");assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);await page.screenshot({path:new URL("team-stats-mobile.png",artifacts).pathname});
 assert.deepEqual(errors,[]);console.log("PASS Archived season statistics, shared season filter, mobile navigation and no page overflow or runtime errors");
}finally{await browser.close();}
