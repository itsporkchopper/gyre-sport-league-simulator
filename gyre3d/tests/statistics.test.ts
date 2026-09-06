import { describe, expect, it } from "vitest";
import { GameController } from "../../src/league/control/controller";
import { quickEngine } from "../../src/engine/quick";
import { playerStatRows, teamStatRows, statValue, sortedStats } from "../src/franchise/stats-data";
const make=()=>{const c=GameController.newLeague({seed:"stats-pages",config:{teams:4,bestOf:[1,1]}},quickEngine);c.advance("nextPhase");return c;};
describe("franchise statistics",()=>{
 it("uses exact player totals, separates playoff games, and sorts calculated per-game values",()=>{
  const c=make();c.advance("matchday");const s=c.state();const rows=playerStatRows(s,1,"regular");
  expect(rows.length).toBeGreaterThan(0);
  expect(rows.every(r=>["W","P","S","A","R"].includes(r.role))).toBe(true);
  for(const row of rows){const raw=s.active!.playerTotals[row.id]!;expect(row.values.points).toBe(raw.points);expect(statValue(row,"minutes","perGame")).toBe(raw.secondsPlayed/60/raw.gp);}
  expect(playerStatRows(s,1,"playoffs")).toEqual([]);
  const sorted=sortedStats(rows,"points","perGame","desc");expect(sorted.map(r=>statValue(r,"points","perGame"))).toEqual(rows.map(r=>statValue(r,"points","perGame")).sort((a,b)=>b!-a!));
 });
 it("keeps team points and opponents balanced and does not mix postseason totals",()=>{
  const c=make();c.advance("toPlayoffs");const regular=teamStatRows(c.state(),1,"regular");c.advance("matchday");
  expect(teamStatRows(c.state(),1,"regular")).toEqual(regular);
  for(const stage of ["regular","playoffs"] as const){const rows=teamStatRows(c.state(),1,stage);expect(rows.reduce((n,r)=>n+r.values.points!,0)).toBe(rows.reduce((n,r)=>n+r.values.allowed!,0));}
  expect(teamStatRows(c.state(),1,"playoffs").some(r=>r.values.gp!>0)).toBe(true);
 });
 it("uses selected-competition clubs for a player with other regular season affiliations",()=>{
  const c=make();c.advance("toPlayoffs");c.advance("matchday");const st=structuredClone(c.state());const row=playerStatRows(st,1,"playoffs")[0]!;
  const other=st.teamIds.find(id=>!row.teamIds.includes(id))!;st.active!.playerTeams[row.id]!.unshift(other);
  expect(playerStatRows(st,1,"playoffs").find(r=>r.id===row.id)!.teamIds).toEqual(row.teamIds);
 });
 it("preserves archived player stats and team basic records beyond box retention",()=>{
  const c=make();c.advance("toPlayoffs");const before=playerStatRows(c.state(),1,"regular");c.advance("season");
  expect(playerStatRows(c.state(),1,"regular").map(({role,...r})=>r)).toEqual(before.map(({role,...r})=>r));
  const st=structuredClone(c.state());st.history.boxScores={};
  const rows=teamStatRows(st,1,"regular");expect(rows).toHaveLength(4);
  for(const row of rows){const standing=st.history.seasons.find(s=>s.season===1)!.table.find(t=>t.teamId===row.id)!;expect(row.values.points).toBe(standing.pointsFor);expect(row.values.shots).toBeNull();}
 });
});
