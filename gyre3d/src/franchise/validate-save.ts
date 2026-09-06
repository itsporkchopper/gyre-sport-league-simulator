/** Imported saves must be consistent before replacing the last usable browser save. */
import type { LeagueState } from "../../../src/league/types";
import { structuralInvariants } from "../../../src/league/invariants";
import { LEAGUE_PHASE_ORDER, isMatchPhase } from "../../../src/league/phases";
import { resolveLeagueConfig, regularMatchdaysOf } from "../../../src/league/config";
import { ATTRIBUTE_KEYS } from "../../../src/attributes/keys";
import { SLOT_IDS } from "../../../src/team/types";
const requireValue = (condition: unknown, detail: string): void => { if (!condition) throw new Error(`Invalid league save: ${detail}. Your existing league has not been replaced.`); };
const integer = (x: unknown, min = 0) => typeof x === "number" && Number.isSafeInteger(x) && x >= min;
const finite = (x: unknown) => typeof x === "number" && Number.isFinite(x);
export function validateLeagueImport(s: Readonly<LeagueState>): void {
	try {
		requireValue(s && typeof s === "object", "missing league state");
		requireValue(integer(s.season,1) && s.phase?.season === s.season && LEAGUE_PHASE_ORDER.includes(s.phase.phase), "invalid season or phase");
		requireValue(Array.isArray(s.teamIds) && s.teamIds.length >= 2 && new Set(s.teamIds).size === s.teamIds.length, "invalid club list");
		requireValue(s.config && integer(s.config.teams,2) && s.config.teams === s.teamIds.length && s.config.teams <= 128, "invalid club count");
		resolveLeagueConfig(s.config);
		for(const [key,value] of Object.entries(s.config)) if(typeof value === "number") requireValue(finite(value) && value >= 0, `invalid configuration ${key}`);
		requireValue(integer(s.config.roundsPerOpponent,1) && s.config.bestOf.every(n=>integer(n,1)&&n%2===1), "invalid competition format");
		requireValue(Array.isArray(s.rngState) && s.rngState.length===4 && s.rngState.every(x=>integer(x)), "invalid random stream");
		requireValue(!s.config.humanTeamId || s.teamIds.includes(s.config.humanTeamId), "unknown controlled club");
		for(const id of s.teamIds){const t=s.teams[id];requireValue(t?.id===id && typeof t.name==="string" && typeof t.abbrev==="string" && finite(t.quality) && Array.isArray(t.roster) && Array.isArray(t.history) && Array.isArray(t.capCharges), `invalid club ${id}`);
			if(t!.lineup){const ids=[...Object.values(t!.lineup.slots),...t!.lineup.bench];requireValue(SLOT_IDS.every(slot=>typeof t!.lineup!.slots[slot]==="string") && new Set(ids).size===ids.length && ids.every(pid=>t!.roster.includes(pid)),`invalid lineup for ${id}`);}
		}
		for(const [id,p] of Object.entries(s.players)){
			requireValue(p.id===id && typeof p.name==="string" && integer(p.age,1) && finite(p.anthro?.heightCm),`invalid player ${id}`);
			requireValue(ATTRIBUTE_KEYS.every(key=>finite(p.raw?.[key]) && p.raw[key]>=0 && p.raw[key]<=100),`invalid player ratings for ${id}`);
			const c=s.careers[id];requireValue(c?.playerId===id && ["active","retired"].includes(c.status) && finite(c.growth) && Array.isArray(c.seasons) && Array.isArray(c.awards),`invalid career for ${id}`);
			if(c!.contract)requireValue(finite(c!.contract.amount) && c!.contract.amount>0 && integer(c!.contract.startSeason,1) && integer(c!.contract.endSeason,c!.contract.startSeason),`invalid contract for ${id}`);
		}
		const violations=structuralInvariants(s as LeagueState,{checkBand:false});requireValue(!violations.length,violations.slice(0,3).join("; "));
		requireValue(Array.isArray(s.history.seasons) && Array.isArray(s.history.champions) && Array.isArray(s.history.awards) && Array.isArray(s.history.drafts) && s.history.records && s.history.boxScores && Array.isArray(s.transactions) && Array.isArray(s.news),"invalid history or ledgers");
		if(isMatchPhase(s.phase.phase))requireValue(s.active,"match phase has no active schedule");
		if(s.active){const a=s.active;
			requireValue(a.season===s.season && a.regularMatchdays===regularMatchdaysOf(s.config.teams,s.config.roundsPerOpponent),"invalid schedule length");
			requireValue(integer(a.matchday,1) && a.matchday<=a.regularMatchdays+s.config.bestOf.reduce((a,b)=>a+b,0)+1,"invalid matchday cursor");
			if(isMatchPhase(s.phase.phase))requireValue(s.phase.matchday===a.matchday,"phase and schedule matchday disagree");
			if(s.phase.phase==="regularSeason")requireValue(a.matchday<=a.regularMatchdays+1,"regular season matchday is out of range");
			requireValue(Array.isArray(a.fixtures) && Array.isArray(a.results) && Array.isArray(a.playoffFixtures) && Array.isArray(a.playoffResults),"invalid fixtures or results");
			const fs=[...a.fixtures,...a.playoffFixtures];const ids=new Set(fs.map(f=>f.id));requireValue(ids.size===fs.length,"duplicate fixtures");
			for(const f of fs)requireValue(s.teams[f.home] && s.teams[f.away] && f.home!==f.away && integer(f.matchday,1) && f.season===s.season,`invalid fixture ${f.id}`);
			const rs=[...a.results,...a.playoffResults];requireValue(new Set(rs.map(r=>r.fixtureId)).size===rs.length,"duplicate results");
			for(const r of rs){const b=a.boxScores[r.fixtureId];requireValue(ids.has(r.fixtureId) && b && b.home===r.home && b.away===r.away && b.score.home===r.homePts && b.score.away===r.awayPts,`inconsistent result ${r.fixtureId}`);}
			for(const f of a.fixtures)requireValue((f.matchday<a.matchday)===!!a.boxScores[f.id],`matchday cursor disagrees with fixture ${f.id}`);
			if(s.phase.phase==="playoffs")requireValue(a.bracket && Array.isArray(a.bracket.rounds),"missing playoff bracket");
		}
		if(s.pending)requireValue(s.pending.teamId===s.config.humanTeamId,"pending decision belongs to a different club");
	} catch(e) { if(e instanceof Error && e.message.startsWith("Invalid league save:"))throw e;throw new Error("Invalid league save: a required field is missing or malformed. Your existing league has not been replaced."); }
}
