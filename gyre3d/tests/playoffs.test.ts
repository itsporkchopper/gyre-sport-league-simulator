import { describe, expect, it } from "vitest";
import { GameController } from "../../src/league/control/controller";
import { quickEngine } from "../../src/engine/quick";
import { simulatePrepared } from "../../src/league/matchday";
import { leagueView } from "../src/franchise/model";
import { playoffHub, playoffGames, playoffClubStatus, playoffBracket } from "../src/franchise/playoffs";
const make=()=>{const c=GameController.newLeague({seed:"postseason-hub",config:{teams:4,playoffTeams:4,bestOf:[3,3]}},quickEngine);c.advance("toPlayoffs");return c;};
describe("playoff franchise experience",()=>{
 it("previews real playoff games with round, series and watch controls",async()=>{
  const c=make(),v=leagueView(c),games=playoffGames(v);expect(games).toHaveLength(2);
  const html=playoffHub(v);expect(html).toContain("Playoff bracket");expect(html).toContain("Best of 3");expect(html).toContain("Game 1");
  for(const game of games)expect(html).toContain(`data-watch="${game.id}"`);
  const played:string[]=[];await c.advanceAsync("matchday",async jobs=>jobs.map(job=>{played.push(job.fixtureId);return simulatePrepared(quickEngine,job);}));
  expect(games.map(g=>g.id).sort()).toEqual(played.sort());
 });
 it("shows eliminated club status and the champion without offering extra finals games",()=>{
  const c=make();while(!c.state().active!.bracket!.champion)c.advance("matchday");
  const b=c.state().active!.bracket!,v=leagueView(c);expect(playoffGames(v)).toEqual([]);
  expect(playoffClubStatus(v,b.champion!)).toContain("Champions");expect(playoffClubStatus(v,b.runnerUp!)).toContain("Eliminated");
  const html=playoffHub(v);expect(html).toContain(v.state.teams[b.champion!]!.name);expect(html).toContain("League champions");expect(html).not.toContain("data-watch=");expect(html).toContain("data-box=");
 });
 it("does not present unqualified clubs as eliminated playoff participants",()=>{
  const c=GameController.newLeague({seed:"bubble-club",config:{teams:4,playoffTeams:2,bestOf:[3]}},quickEngine);c.advance("toPlayoffs");const v=leagueView(c),outside=v.state.teamIds.find(id=>!v.state.active!.bracket!.seeds.includes(id))!;
  expect(playoffClubStatus(v,outside)).toContain("Did not qualify");
 });
 it("rejects incomplete archived series even if the same club remains champion",()=>{
  const c=make();while(c.state().phase.phase!=="offseason")c.advance("nextPhase");const v=leagueView(c);expect(playoffBracket(v)?.champion).toBe(v.state.history.seasons[0]!.champion);
  const boxes=Object.values(v.state.history.boxScores).filter(b=>b.stage==="playoff");delete v.state.history.boxScores[boxes[0]!.fixtureId];expect(playoffBracket(v)).toBeUndefined();
  expect(playoffHub(v)).toContain("The full bracket is no longer retained");
 });
 it("handles pre-playoff and archived championship states without stale watch actions",()=>{
  const c=GameController.newLeague({seed:"future-playoffs",config:{teams:4,playoffTeams:4,bestOf:[1,1]}},quickEngine);c.advance("nextPhase");expect(playoffHub(leagueView(c))).toContain("The postseason is ahead");
  c.advance("season");const v=leagueView(c);expect(v.state.history.seasons).toHaveLength(1);expect(playoffHub(v)).not.toContain("data-watch=");
 });
});
