import { describe, expect, it } from "vitest";
import { GameController } from "../../src/league/control/controller";
import { quickEngine } from "../../src/engine/quick";
import { gyreEngine } from "../../src/engine/engine";
import { simulatePrepared } from "../../src/league/matchday";
import { leagueView } from "../src/franchise/model";
import { dashboard, fixtures } from "../src/franchise/views";
import { validateLeagueImport } from "../src/franchise/validate-save";
const make=()=>{const c=GameController.newLeague({seed:"web-audit",humanTeamId:"t01",config:{teams:4,bestOf:[1,1]}},quickEngine);c.advance("nextPhase");return c;};
describe("franchise integration",()=>{
	it("dashboard remains scoped to managed club after inspecting a rival",()=>{
		const v=leagueView(make());const html=dashboard(v,{team:"t02",search:"",role:"",sort:"value",day:1,fixtureTeam:"",news:""});
		expect(html).toContain("Harbour Gyre. Your club.");
		expect(html).not.toContain("Northgate Keep. Your club.");
	});
	it("rejects broken imported cursors and ownership without mutating healthy state",()=>{
		const c=make(),before=c.save();const st=JSON.parse(before).state;st.active.matchday=9999;
		expect(()=>validateLeagueImport(st)).toThrow(/matchday/i);
		const duplicate=JSON.parse(before).state;duplicate.teams.t02.roster.push(duplicate.teams.t01.roster[0]);
		expect(()=>validateLeagueImport(duplicate)).toThrow();
		expect(c.save()).toBe(before);
	});
	it("accepts legitimate states throughout a multi-season decision lifecycle",()=>{
		const c=make();for(let i=0;i<100&&c.state().season<3;i++){
			validateLeagueImport(c.state());const pending=c.observe().pending;
			if(pending?.kind==="draftPick")c.act({type:"draftPick",playerId:pending.board[0]!.id});
			else if(pending?.kind==="resign")c.act({type:"resignDecision",playerId:pending.playerId,keep:true});
			else if(pending?.kind==="freeAgency")c.act({type:"skipFreeAgency"});
			else if(pending?.kind==="rosterLimit") {c.act({type:"setAutoMode",on:true});c.advance("nextPhase");c.act({type:"setAutoMode",on:false});}
			else c.advance("nextPhase");
		}
		expect(c.state().season).toBe(3);validateLeagueImport(c.state());
	});
	it("previews the exact playoff fixture ids the conductor will play",async()=>{
		const c=make();c.advance("toPlayoffs");const preview=fixtures(leagueView(c)).filter(f=>!c.state().active!.boxScores[f.id]).map(f=>f.id);
		const played:string[]=[];await c.advanceAsync("matchday",async jobs=>{played.push(...jobs.map(j=>j.fixtureId));return jobs.map(j=>simulatePrepared(quickEngine,j));});
		expect(played.sort()).toEqual(preview.sort());
	});
	it("retains explicitly watched observer events",async()=>{
		const c=make();c.act({type:"setHumanTeam",teamId:null});
		let watched="";await c.advanceAsync("matchday",async jobs=>jobs.map((job,i)=>{
			if(i)return simulatePrepared(quickEngine,job);
			watched=job.fixtureId;job.retainEvents=true;job.request.options={events:true};job.request.ruleset={turnSeconds:10};
			return simulatePrepared(gyreEngine,job);
		}));
		expect(c.state().active!.boxScores[watched]!.events!.length).toBeGreaterThan(0);
		expect(c.playByPlay(watched)?.lines.length).toBeGreaterThan(0);
	});
});
