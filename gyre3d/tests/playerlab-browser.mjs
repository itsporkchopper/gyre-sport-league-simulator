import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import assert from 'node:assert/strict';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','preview','--host','127.0.0.1','--port','4183','--strictPort'],{stdio:'pipe'});
let browser;const errors=[];
try{
 // Our own server's banner first, not any answer on the port: see browser.mjs.
 let serverLog='';server.stdout.on('data',c=>{serverLog+=c;});server.stderr.on('data',c=>{serverLog+=c;});
 for(let i=0;i<300;i++){if(server.exitCode!==null)throw new Error('vite preview did not start:\n'+serverLog);if(/127\.0\.0\.1:4183/.test(serverLog))break;await new Promise(r=>setTimeout(r,100));}
 for(let i=0;i<100;i++){try{if((await fetch('http://127.0.0.1:4183/')).ok)break;}catch{}await new Promise(r=>setTimeout(r,100));}
 browser=await chromium.launch({headless:true});
 const page=await browser.newPage({viewport:{width:1440,height:1000},acceptDownloads:true});page.on('pageerror',e=>errors.push(e.message));
 await page.goto('http://127.0.0.1:4183/playerlab.html?clip=steadyRun&time=2&paused=1');
 await page.waitForFunction(()=>window.__playerLab?.pose);
 assert.equal(await page.locator('#clip').inputValue(),'steadyRun');
 const at=await page.evaluate(()=>window.__playerLab.state.time);
 await page.getByRole('button',{name:'Next frame',exact:true}).click();
 await page.waitForFunction(t=>window.__playerLab.state.time>t,at);
 assert.ok(Math.abs((await page.evaluate(()=>window.__playerLab.state.time))-at-1/60)<1e-8);
 await page.getByRole('button',{name:'Previous frame',exact:true}).click();
 assert.ok(Math.abs((await page.evaluate(()=>window.__playerLab.state.time))-at)<1e-8);
 for(const camera of ['Front','Side','Rear','Feet','Overhead','Three-quarter'])await page.getByRole('button',{name:camera,exact:true}).click();
 await page.getByLabel('Skeleton & joints').check();await page.getByLabel('Wireframe',{exact:true}).check();await page.getByLabel('Foot paths',{exact:true}).check();
 await page.getByLabel('Animation',{exact:true}).selectOption('turnLeft');
 await page.getByRole('button',{name:'Cruise / exit',exact:true}).click();
 assert.equal(await page.evaluate(()=>window.__playerLab.state.time),4);
 const paused=await page.evaluate(()=>window.__playerLab.state.paused);
 await page.locator('#movement').focus();await page.keyboard.press('ArrowRight');
 assert.equal(await page.evaluate(()=>window.__playerLab.state.paused),paused);
 await page.getByLabel('Animation',{exact:true}).selectOption('startStop');
 await page.getByRole('button',{name:'Finish',exact:true}).click();
 await page.waitForFunction(()=>window.__playerLab.pose.contacts.every(Boolean));
 const share=page.url();await page.reload();await page.waitForFunction(()=>window.__playerLab?.pose);
 assert.equal(page.url(),share);assert.equal(await page.evaluate(()=>window.__playerLab.state.time),8);
 await page.getByLabel('Animation',{exact:true}).selectOption('lowGather');
 await page.getByRole('button',{name:'Contact',exact:true}).click();
 assert.equal(await page.evaluate(()=>window.__playerLab.state.time),0);
 await page.getByRole('button',{name:'Hold',exact:true}).click();assert.equal(await page.evaluate(()=>window.__playerLab.state.time),.25);
 const download=page.waitForEvent('download');await page.getByRole('button',{name:'Export pose',exact:true}).click();assert.match((await download).suggestedFilename(),/pose\.json$/);
 const picture=page.waitForEvent('download');await page.getByRole('button',{name:'Save image',exact:true}).click();assert.match((await picture).suggestedFilename(),/\.png$/);
 await page.getByRole('button',{name:'Audit all clips',exact:true}).click();await page.waitForFunction(()=>document.getElementById('notice').textContent.includes('poses checked'));
 const audit=await page.evaluate(()=>window.__playerLab.audit());assert.deepEqual(audit.failures,[]);
 console.log('PASS playback, frame steps, cameras, overlays, keyframes, keyboard focus, URL restore, exports and '+audit.clips+' clips');
 await mkdir('artifacts',{recursive:true});
 await page.goto('http://127.0.0.1:4183/playerlab.html?clip=steadyRun&time=2.15&paused=1&camera=quarter');await page.waitForFunction(()=>window.__playerLab?.pose);await page.screenshot({path:'artifacts/playerlab-desktop.png'});
 await page.goto('http://127.0.0.1:4183/playerlab.html?clip=carry&time=1.2&paused=1&camera=quarter&colliders=1&soft=1');await page.waitForFunction(()=>window.__playerLab?.pose);
 assert.equal(await page.locator('#colliders').isChecked(),true);assert.equal(await page.locator('#soft').isChecked(),true);
 await page.screenshot({path:'artifacts/playerlab-soft.png'});
 await page.getByLabel('Soft bodies').uncheck();await page.getByLabel('Body colliders').uncheck();
 assert.equal(await page.locator('#soft').isChecked(),false);
 console.log('PASS body colliders overlay and the soft pass are lab toggles, pinned from the URL');
 await page.goto('http://127.0.0.1:4183/playerlab.html?clip=steadyRun&time=2.15&paused=1&camera=quarter');await page.waitForFunction(()=>window.__playerLab?.pose);
 await page.setViewportSize({width:390,height:844});await page.screenshot({path:'artifacts/playerlab-mobile.png',fullPage:true});
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
 await page.getByRole('link',{name:'Watch broadcast',exact:true}).click();await page.getByRole('button',{name:'Watch the match'}).waitFor();await page.getByRole('button',{name:'Watch the match'}).click();
 await page.waitForFunction(()=>Number(document.getElementById('scrubber').value)>1);
 assert.deepEqual(errors,[]);console.log('PASS mobile layout and production broadcast with shared player rig');
}finally{await browser?.close();server.kill('SIGTERM');}
