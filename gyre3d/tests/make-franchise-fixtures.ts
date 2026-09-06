import { writeFileSync, mkdirSync } from "node:fs";
import { GameController } from "../../src/league/control/controller";
import { quickEngine } from "../../src/engine/quick";
const dir=new URL("../artifacts/franchise/",import.meta.url);mkdirSync(dir,{recursive:true});
const create=()=>GameController.newLeague({seed:"franchise-edge",humanTeamId:"t01",config:{teams:4,bestOf:[1,1]}},quickEngine);
const opening=create();opening.advance("nextPhase");writeFileSync(new URL("opening.json",dir),opening.save());
const rebuild=create();for(const id of rebuild.state().teams.t01!.roster)rebuild.state().careers[id]!.contract!.endSeason=1;
rebuild.advance("toDecision");
for(let i=0;i<30;i++){const p=rebuild.observe().pending;if(p?.kind==="draftPick")rebuild.act({type:"draftPick",playerId:p.board[0]!.id});else if(p?.kind==="resign")rebuild.act({type:"resignDecision",playerId:p.playerId,keep:false});else break;}
if(rebuild.observe().pending?.kind!=="freeAgency")throw new Error("Fixture did not reach free agency");
writeFileSync(new URL("rebuild.json",dir),rebuild.save());
