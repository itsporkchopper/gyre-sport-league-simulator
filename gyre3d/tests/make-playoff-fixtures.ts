import {mkdirSync,writeFileSync} from "node:fs";
import {GameController} from "../../src/league/control/controller";
import {quickEngine} from "../../src/engine/quick";
const dir=new URL("../artifacts/playoffs/",import.meta.url);mkdirSync(dir,{recursive:true});
const c=GameController.newLeague({seed:"playoff-browser",config:{teams:8,playoffTeams:4,bestOf:[3,3]}},quickEngine);c.advance("toPlayoffs");c.act({type:"setHumanTeam",teamId:c.state().active!.bracket!.seeds[0]!});writeFileSync(new URL("opening.json",dir),c.save());
c.act({type:"setHumanTeam",teamId:null});while(!c.state().active!.bracket!.champion)c.advance("matchday");writeFileSync(new URL("champion.json",dir),c.save());
c.act({type:"setHumanTeam",teamId:c.state().active!.bracket!.runnerUp!});writeFileSync(new URL("eliminated.json",dir),c.save());
c.act({type:"setHumanTeam",teamId:null});while(c.state().phase.phase!=="offseason")c.advance("nextPhase");writeFileSync(new URL("archive.json",dir),c.save());
