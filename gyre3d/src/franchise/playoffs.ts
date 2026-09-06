import { createBracket, nextGames, recordSeriesResult, roundName, seedOf, type Bracket, type SeriesState } from "../../../src/league/playoffs";
import type { LeagueView } from "./model";
import { esc, num } from "./model";
import { arenaArt, badge, chip, empty, icon, link, metric, panel, playerLink, teamLink } from "./ui";
import { playerStatRows, sortedStats, statValue } from "./stats-data";
const name=(v:LeagueView,id:string)=>v.state.teams[id]?.name??id;
const code=(v:LeagueView,id:string)=>v.state.teams[id]?.abbrev??id;
/** Replay only a complete retained championship; never invent missing rounds. */
export function playoffBracket(v:LeagueView):Bracket|undefined{
 const s=v.state;if(s.active?.bracket)return s.active.bracket;
 const record=s.history.seasons.find(x=>x.season===s.season);if(!record)return;
 const boxes=Object.values(s.history.boxScores).filter(b=>b.season===s.season&&b.stage==="playoff").sort((a,b)=>a.matchday-b.matchday||a.fixtureId.localeCompare(b.fixtureId));
 if(!boxes.length)return;
 try{const b=createBracket({season:record.season,seeds:record.table.slice(0,s.config.playoffTeams).map(t=>t.teamId),bestOf:s.config.bestOf});
  for(const box of boxes){const seriesId=box.fixtureId.split(":g")[0]!,expected=nextGames(b).find(g=>g.seriesId===seriesId);
   if(!expected||box.fixtureId!==`${seriesId}:g${expected.gameNumber}:${expected.home}-${expected.away}`||box.home!==expected.home||box.away!==expected.away)return;
   recordSeriesResult(b,seriesId,box.fixtureId,box.winner==="home"?box.home:box.away);
  }
  if(b.champion===record.champion&&b.runnerUp===record.runnerUp)return b;
 }catch{/* The championship recap remains available without complete bracket data. */}
}
export function playoffGames(v:LeagueView){const b=v.state.active?.bracket;if(v.state.phase.phase!=="playoffs"||!b)return [];return nextGames(b).map(g=>({...g,id:`s${b.season}:po:r${g.round}:${g.seriesId.split(":").pop()}:g${g.gameNumber}:${g.home}-${g.away}`,season:b.season,matchday:v.state.active!.matchday}));}
export function playoffClubStatus(v:LeagueView,id:string,b=playoffBracket(v)):string{
 if(!b)return "Awaiting qualification";
 if(b.champion===id)return "Champions of Gyre";
 if(!b.seeds.includes(id))return "Did not qualify for the playoffs";
 const series=b.rounds.flat().filter(s=>s.high===id||s.low===id).at(-1);
 if(!series)return "Awaiting opponent";
 if(series.winner&&series.winner!==id)return `Eliminated in the ${roundName(b,series.round).toLowerCase()}`;
 if(series.winner===id)return "Series won · Waiting for the next opponent";
 const mine=series.high===id?series.highWins:series.lowWins,other=series.high===id?series.lowWins:series.highWins,target=Math.ceil(series.bestOf/2);
 if(mine===target-1&&other===target-1)return "Deciding game · Winner advances";
 if(other===target-1)return "Facing elimination · Win to stay alive";
 if(mine===target-1)return series.round===b.bestOf.length?"One win from the championship":"One win from advancing";
 return mine===other?`Series tied ${mine}–${other}`:`${mine>other?"Leading":"Trailing"} the series ${mine}–${other}`;
}
const statLinks=(season:number)=>`<div class="playoff-stat-links"><button class="button secondary" data-playoff-stats="leaders" data-stat-season="${season}">Playoff leaders</button><button class="button secondary" data-playoff-stats="player-stats" data-stat-season="${season}">Playoff player stats</button><button class="button secondary" data-playoff-stats="team-stats" data-stat-season="${season}">Playoff team stats</button></div>`;
function seriesSummary(v:LeagueView,b:Bracket,s:SeriesState){
 if(s.winner)return `${name(v,s.winner)} ${s.round===b.bestOf.length?"win the championship":"advance"} ${Math.max(s.highWins,s.lowWins)}–${Math.min(s.highWins,s.lowWins)}`;
 if(s.highWins===s.lowWins)return s.games.length?`Series tied ${s.highWins}–${s.lowWins}`:"Series begins";
 return `${code(v,s.highWins>s.lowWins?s.high:s.low)} lead ${Math.max(s.highWins,s.lowWins)}–${Math.min(s.highWins,s.lowWins)}`;
}
function seriesCard(v:LeagueView,b:Bracket,s:SeriesState){
 const next=playoffGames(v).find(g=>g.seriesId===s.id),target=Math.ceil(s.bestOf/2),me=v.state.config.humanTeamId;
 const pressure=!s.winner&&(s.highWins===target-1||s.lowWins===target-1);
 const label=s.highWins===target-1&&s.lowWins===target-1?"Deciding game":s.round===b.bestOf.length?"Championship point":"Elimination game";
 const boxes=s.games.map(id=>v.state.active?.boxScores[id]??v.state.history.boxScores[id]).filter(x=>!!x);
 return `<article class="playoff-series ${me===s.high||me===s.low?"your-series":""}" data-series="${esc(s.id)}"><div class="playoff-series-meta"><span>Best of ${s.bestOf} · First to ${target}</span>${chip(s.winner?"Final":pressure?label:"In progress",pressure?"amber":"")}</div>${([s.high,s.low] as const).map(id=>`<div class="playoff-contender ${s.winner===id?"series-winner":""}"><span class="playoff-seed">${seedOf(b,id)}</span>${teamLink(v,id)}<strong>${id===s.high?s.highWins:s.lowWins}</strong></div>`).join("")}<p class="playoff-series-summary">${esc(seriesSummary(v,b,s))}</p>${next?`<div class="playoff-next"><span>Game ${next.gameNumber} · ${esc(code(v,next.home))} home</span><button class="button small" data-watch="${esc(next.id)}">${icon("play")} Watch game ${next.gameNumber}</button></div>`:!s.winner?"":s.round<b.bestOf.length?`<p class="playoff-wait">${b.rounds[s.round]?"Next round ready":"Waiting for the round to finish"}</p>`:""}${boxes.length?`<details class="playoff-game-log"><summary>Series games (${boxes.length})</summary>${boxes.map((box,i)=>`<button class="playoff-game-result" data-box="${esc(box.fixtureId)}"><span>Game ${i+1}</span><span>${esc(code(v,box.away))} at ${esc(code(v,box.home))}</span><b>${box.score.away}–${box.score.home}</b>${icon("chevron")}</button>`).join("")}</details>`:""}</article>`;
}
function bracketView(v:LeagueView,b:Bracket){return panel("Playoff bracket",`<div class="playoff-bracket" tabindex="0" aria-label="Playoff bracket, scroll horizontally for every round">${b.bestOf.map((bestOf,i)=>`<section class="playoff-round"><header><h3>${esc(roundName(b,i+1))}</h3><small>Best of ${bestOf}</small></header><div class="playoff-round-series">${b.rounds[i]?.map(s=>seriesCard(v,b,s)).join("")??Array.from({length:b.seeds.length/2**(i+1)},(_,slot)=>`<article class="playoff-placeholder"><span>${esc(roundName(b,i+1))}</span><p>Winner of series ${slot*2+1}</p><p>Winner of series ${slot*2+2}</p><small>Matchup set when the previous round ends</small></article>`).join("")}</div></section>`).join("")}</div>`,chip(`${b.seeds.length} qualifiers`));}
function leaders(v:LeagueView,season:number){const rows=playerStatRows(v.state,season,"playoffs");return panel("Postseason performers",rows.length?`<div class="leader-grid playoff-performers">${([ ["points","Points per game"],["assists","Assists per game"],["blocks","Blocks per game"],["intercepts","Interceptions per game"]] as const).map(([key,label])=>{const r=sortedStats(rows,key,"perGame","desc")[0]!;return `<article class="leader-card"><span>${label}</span><strong>${num(statValue(r,key,"perGame")??undefined)}</strong>${playerLink(r.id,r.name)}<small>${r.teamIds.map(id=>esc(code(v,id))).join(" / ")} · ${r.values.gp} playoff games</small></article>`;}).join("")}</div>`:empty("The playoff stat sheet is clean","Postseason statistics start fresh with the first playoff game."),`<button class="text-button" data-playoff-stats="leaders" data-stat-season="${season}">All playoff leaders ${icon("chevron")}</button>`);}
export function playoffHub(v:LeagueView,overview=false):string{
 const s=v.state,b=playoffBracket(v),record=s.history.seasons.find(x=>x.season===s.season),me=s.config.humanTeamId;
 if(!b){return `<div class="page-heading"><div><h1>Playoffs</h1><p>Season ${s.season} · The road to the championship.</p></div></div>${record?`<section class="playoff-champion"><div>${icon("leaders")}<p>League champions</p><h2>${esc(name(v,record.champion))}</h2><p>Runner-up: ${esc(name(v,record.runnerUp))}. The full bracket is no longer retained.</p></div>${badge(record.champion,code(v,record.champion),true)}</section>${statLinks(record.season)}`:panel("Qualification",empty("The postseason is ahead",`The top ${s.config.playoffTeams} clubs qualify after the regular season. Seeding determines home court; each round is a best-of series.`),link("standings","Qualification standings"))}`;}
 const games=playoffGames(v),live=s.phase.phase==="playoffs"&&!b.champion,latest=b.rounds.at(-1)!;
 const featured=games.find(g=>g.home===me||g.away===me)??games[0];
 const resolved=b.rounds.flat().filter(x=>x.winner).length,alive=b.champion?1:b.seeds.length-resolved;
 const mySeries=me?b.rounds.flat().filter(x=>x.high===me||x.low===me).at(-1):undefined;
 const myStatus=me?playoffClubStatus(v,me,b):`${alive} clubs remain in the title race`;
 const round=roundName(b,b.rounds.length),completed=b.rounds.flat().reduce((n,x)=>n+x.games.length,0);
 return `<div class="page-heading"><div><p class="eyebrow">Season ${b.season} postseason</p><h1>${b.champion?"The champions are crowned":overview?"This is playoff time":"Playoffs"}</h1><p>${b.champion?"The final whistle. A place in Gyre history.":`${round} · Every series brings the championship closer.`}</p></div>${overview?link("playoffs","Open playoff hub"):chip(b.champion?"Complete":"Postseason","blue")}</div>
 ${b.champion?`<section class="playoff-champion"><div>${icon("leaders")}<p>League champions</p><h2>${esc(name(v,b.champion))}</h2><p>${esc(seriesSummary(v,b,latest[0]!))}</p>${s.phase.phase==="playoffs"?`<button class="button" data-advance="nextPhase">Continue to awards</button>`:link("history","Championship history")}</div>${badge(b.champion,code(v,b.champion),true)}</section>`:`<section class="hero playoff-hero"><div class="hero-copy"><div class="on-air"><i></i>${esc(round)} · ${games.length} series on deck</div><h2>${me?esc(name(v,me)):"The road to the Keep"}<span>${esc(myStatus)}</span></h2><p>${featured?esc(`Next up: ${name(v,featured.away)} at ${name(v,featured.home)} · Game ${featured.gameNumber}.`):"The next matchup is taking shape."}</p><div class="hero-actions">${featured?`<button class="button white" data-watch="${esc(featured.id)}">${icon("play")} ${featured.home===me||featured.away===me?"Watch your game":"Watch next game"}</button>`:""}${live?`<button class="button ghost" data-advance="matchday">Sim next playoff matchday</button>`:""}</div></div>${arenaArt()}</section>`}
 ${me?`<div class="playoff-club-status">${badge(me,code(v,me))}<div><strong>${esc(myStatus)}</strong><p>${b.seeds.includes(me)?`Entered as seed #${seedOf(b,me)}.${mySeries?` ${esc(roundName(b,mySeries.round))}: ${mySeries.highWins}–${mySeries.lowWins} (${esc(code(v,mySeries.high))}–${esc(code(v,mySeries.low))}).`:""}`:"Your club’s season is over. Follow the remaining teams and prepare for the offseason."}</p></div>${`<button class="text-button subtle" data-team="${esc(me)}">Manage your club ${icon("chevron")}</button>`}</div>`:""}
 <div class="metrics">${metric("Clubs remaining",alive,`${b.seeds.length} entered the bracket`)}${metric("Current round",b.champion?"Complete":round,`Best of ${b.bestOf[b.rounds.length-1]}`)}${metric("Playoff games",completed,"Regular-season statistics are separate")}${metric("Your seed",me&&b.seeds.includes(me)?`#${seedOf(b,me)}`:"—",me?b.seeds.includes(me)?"Regular-season finish":"Did not qualify":"League observer")}</div>
 ${statLinks(b.season)}${bracketView(v,b)}${leaders(v,b.season)}`;
}
