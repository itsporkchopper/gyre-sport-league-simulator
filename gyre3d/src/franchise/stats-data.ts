import type { LeagueState, PlayerTotals } from "../../../src/league/types";

import { attrsOfPlayer } from "../../../src/team/generate";
import { bestRole } from "../../../src/league/value";

export type StatsStage = "regular" | "playoffs";
export type StatsMode = "perGame" | "totals";
export interface StatRow { id:string; name:string; teamIds:string[]; role:string; seasonAffiliation?:boolean; values:Record<string,number|null>; }
const counts = ["points","scores","scores1","scores2","shots","shots1","shots2","assists","passes","passesComplete","turnovers","blocks","intercepts","strips","fouls","spoutsCollected","stillShotMade","wardenOnAxisBlocks","wardenOnAxisShotsFaced"] as const;
const ratio=(a:number,b:number)=>b>0 ? a/b*100 : null;
function percentages(v:Record<string,number|null>){
 v.shotPct=ratio(v.scores!,v.shots!);v.onePct=ratio(v.scores1!,v.shots1!);v.twoPct=ratio(v.scores2!,v.shots2!);v.passPct=ratio(v.passesComplete!,v.passes!);v.wardenPct=ratio(v.wardenOnAxisBlocks!,v.wardenOnAxisShotsFaced!);
}
export const statsSeasons=(s:Readonly<LeagueState>)=>[...new Set([s.season,...s.history.seasons.map(x=>x.season),...Object.values(s.careers).flatMap(c=>c.seasons.map(x=>x.season))])].sort((a,b)=>b-a);
export function playerStatRows(s:Readonly<LeagueState>,season:number,stage:StatsStage):StatRow[]{
 const active=s.active?.season===season ? s.active : undefined;
 const stageBoxes=Object.values(active?.boxScores??s.history.boxScores).filter(b=>b.season===season&&b.stage===(stage==="regular"?"regular":"playoff"));
 const appearances=new Map<string,Set<string>>();
 for(const box of stageBoxes)for(const line of box.players){const clubs=appearances.get(line.playerId)??new Set<string>();clubs.add(line.side==="home"?box.home:box.away);appearances.set(line.playerId,clubs);}
 return Object.entries(s.careers).flatMap(([id,career])=>{
  const archived=career.seasons.find(x=>x.season===season);
  const line:PlayerTotals|undefined=active ? (stage==="regular" ? active.playerTotals : active.playerPlayoffTotals)[id] : (stage==="regular" ? archived?.regular : archived?.playoffs);
  if(!line?.gp)return [];
  const values:Record<string,number|null>={gp:line.gp,starts:line.gs,minutes:line.secondsPlayed/60,plusMinus:line.plusMinus};
  for(const key of counts)values[key]=line[key];percentages(values);
  return [{id,name:s.players[id]?.name??id,role:s.players[id]?bestRole(attrsOfPlayer(s.players[id]!)):"",teamIds:[...(appearances.get(id)??active?.playerTeams[id]??archived?.teamIds??[])],...(!appearances.has(id)&&stage==="playoffs"?{seasonAffiliation:true}:{}),values}];
 });
}
export function teamStatRows(s:Readonly<LeagueState>,season:number,stage:StatsStage):StatRow[]{
 const active=s.active?.season===season ? s.active : undefined;
 const archive=s.history.seasons.find(x=>x.season===season);
 const boxes=Object.values(active?.boxScores??s.history.boxScores).filter(b=>b.season===season&&b.stage===(stage==="regular"?"regular":"playoff"));
 const expected=active ? (stage==="regular"?active.results.length:active.playoffResults.length) : stage==="regular"&&archive ? archive.table.reduce((n,t)=>n+t.played,0)/2 : undefined;
 const complete=expected===undefined ? boxes.length>0 : boxes.length===expected;
 if(!active&&!archive)return [];
 if(stage==="playoffs"&&!boxes.length)return [];
 const ids=stage==="regular" ? s.teamIds : [...new Set(boxes.flatMap(b=>[b.home,b.away]))];
 return ids.map(id=>{
  const values:Record<string,number|null>={gp:0,wins:0,losses:0,points:0,allowed:0,margin:0};
  for(const key of counts)values[key]=complete?0:null;
  if(complete){for(const box of boxes){if(box.home!==id&&box.away!==id)continue;const side=box.home===id?"home":"away";const line=side==="home"?box.homeLine:box.awayLine;
   values.gp!++;values[box.winner===side?"wins":"losses"]!++;values.allowed!+=box.score[side==="home"?"away":"home"];
   for(const key of counts)values[key]!+=line[key];
  }percentages(values);}else{
   const record=archive?.table.find(t=>t.teamId===id);
   if(record){values.gp=record.played;values.wins=record.wins;values.losses=record.losses;values.points=record.pointsFor;values.allowed=record.pointsAgainst;}
   else if(active&&stage==="regular"){const total=active.teamTotals[id];if(total){for(const key of counts)values[key]=total[key];values.gp=total.gp;values.wins=total.wins;values.losses=total.losses;percentages(values);}values.allowed=active.results.reduce((n,r)=>n+(r.home===id?r.awayPts:r.away===id?r.homePts:0),0);}
  }
  values.margin=values.points===null?null:values.points!-values.allowed!;values.winPct=ratio(values.wins!,values.gp!);
  return {id,name:s.teams[id]?.name??id,teamIds:[id],role:"",values};
 });
}
const fixed=new Set(["gp","wins","losses","starts","shotPct","onePct","twoPct","passPct","wardenPct","winPct"]);
export function statValue(row:StatRow,key:string,mode:StatsMode):number|null{
 const value=row.values[key];if(value==null)return null;
 return mode==="perGame"&&!fixed.has(key) ? row.values.gp ? value/row.values.gp : null : value;
}
export function sortedStats(rows:StatRow[],key:string,mode:StatsMode,direction:"asc"|"desc"):StatRow[]{
 return [...rows].sort((a,b)=>{if(key==="name")return a.name.localeCompare(b.name)*(direction==="asc"?1:-1);const x=statValue(a,key,mode),y=statValue(b,key,mode);return x===null?(y===null?a.name.localeCompare(b.name):1):y===null?-1:(x-y)*(direction==="asc"?1:-1)||a.name.localeCompare(b.name);});
}
