import { chromium } from "playwright";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
const dir=new URL("../artifacts/playoffs/",import.meta.url);const browser=await chromium.launch({headless:true});const page=await browser.newPage({viewport:{width:1440,height:1050},reducedMotion:"reduce"});const errors=[];page.on("pageerror",e=>errors.push(e.message));
page.on("console",message=>{if(message.text().startsWith("PLAYOFF CHECK"))console.log(message.text());});
await page.addInitScript(()=>{const Native=Worker;globalThis.Worker=class extends Native{constructor(...args){super(...args);this.addEventListener("message",({data})=>{if(data.kind!=="frames")console.log("PLAYOFF CHECK received",data.kind,data.message??"");});}postMessage(data,...args){if(data.kind!=="frames")console.log("PLAYOFF CHECK sent",data.kind,data.mode??"",data.engine??"");super.postMessage(data,...args);}};});
const idle=()=>page.waitForFunction(()=>!!document.querySelector(".workspace")&&!document.body.classList.contains("busy"),{},{timeout:120000});
const go=async name=>{const button=page.getByRole("button",{name,exact:true});const route=await button.getAttribute("data-route");await button.click();if(route)await page.waitForFunction(r=>document.querySelector(".sidebar .nav-item.active")?.getAttribute("data-route")===r,route);};
const load=async(file,confirm=true)=>{await page.locator("#import-file").setInputFiles(new URL(file,dir).pathname);if(confirm)await page.locator("#confirm-import").click();await idle();};
try{
 await page.goto(process.env.GYRE_TEST_URL??"http://127.0.0.1:4178/");await page.getByRole("button",{name:"Create league"}).waitFor();await load("opening.json",false);
 await page.getByRole("heading",{name:"This is playoff time",exact:true}).waitFor();assert.equal(await page.locator(".playoff-series").count(),2);assert.equal(await page.locator(".playoff-placeholder").count(),1);
 await go("Playoffs");await page.getByRole("heading",{name:"Playoffs",exact:true}).waitFor();await page.screenshot({path:new URL("hub.png",dir).pathname,fullPage:true});
 const opening=JSON.parse(await readFile(new URL("opening.json",dir),"utf8")).state;const own=opening.config.humanTeamId,rival=opening.active.bracket.seeds.find(id=>id!==own);
 await page.locator(`.playoff-contender [data-team="${rival}"]`).first().click();await page.getByRole("heading",{name:opening.teams[rival].name,exact:true}).waitFor();await go("Playoffs");await go("Manage your club");await page.getByRole("heading",{name:opening.teams[own].name,exact:true}).waitFor();await go("Playoffs");
 for(let attempt=0;attempt<3;attempt++){await page.locator(".playoff-next [data-watch]").first().click();await page.locator("#watch").waitFor({state:"visible",timeout:120000});await page.locator("#watch-close").click();await go("Cancel matchday");await idle();}
 assert.equal(await page.locator(".playoff-game-log").count(),0);
 await go("Sim next playoff matchday");await idle();assert.equal(await page.locator(".playoff-game-log").count(),2);
 await page.locator(".playoff-game-log summary").first().click();await page.locator(".playoff-game-result").first().click();await page.locator("#detail").waitFor();await go("Close dialog");
 await go("Playoff player stats");await page.getByRole("heading",{name:"Player stats",exact:true}).waitFor();assert.equal(await page.locator("#stats-stage").inputValue(),"playoffs");assert.equal(await page.locator("#stats-season").inputValue(),"1");assert.ok(await page.locator(".stats-table tbody tr").count()>0);
 await go("Playoffs");await go("Playoff team stats");await page.getByRole("heading",{name:"Team stats",exact:true}).waitFor();assert.equal(await page.locator("#stats-stage").inputValue(),"playoffs");assert.equal(await page.locator(".stats-table tbody tr").count(),4);
 await go("Playoffs");await go("Playoff leaders");await page.getByRole("heading",{name:"League leaders",exact:true}).waitFor();assert.equal(await page.locator("#stats-stage").inputValue(),"playoffs");
 await go("Playoffs");await page.setViewportSize({width:390,height:844});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);await page.screenshot({path:new URL("mobile.png",dir).pathname,fullPage:true});
 console.log("PASS Playoff overview/hub, fixture watch launch and cancellation, next-matchday simulation, series box scores, all stat shortcuts and mobile layout");
 await page.setViewportSize({width:1440,height:1050});await load("champion.json");await page.getByRole("heading",{name:"The champions are crowned",exact:true}).waitFor();assert.equal(await page.locator("[data-watch]").count(),0);assert.equal(await page.locator(".playoff-placeholder").count(),0);
 const champion=JSON.parse(await readFile(new URL("champion.json",dir),"utf8")).state;const id=champion.active.bracket.champion;assert.ok((await page.locator(".playoff-champion").innerText()).includes(champion.teams[id].name));await page.screenshot({path:new URL("champion.png",dir).pathname,fullPage:true});
 await go("Continue to awards");await idle();assert.equal(await page.getByRole("button",{name:"Continue to awards",exact:true}).count(),0);
 await load("eliminated.json");assert.match(await page.locator(".playoff-club-status").innerText(),/Eliminated in the final/);
 await load("archive.json");await page.getByRole("heading",{name:"The champions are crowned",exact:true}).waitFor();assert.ok(await page.locator(".playoff-series").count()>0);assert.equal(await page.locator("[data-watch]").count(),0);await page.screenshot({path:new URL("archive.png",dir).pathname,fullPage:true});
 assert.deepEqual(errors,[]);console.log("PASS Championship celebration, awards transition, eliminated manager, archive state and no runtime errors");
}catch(error){console.error(error);console.error(await page.locator("#progress,#toast").allTextContents());await page.screenshot({path:new URL("failure.png",dir).pathname});throw error;}finally{await browser.close();}
