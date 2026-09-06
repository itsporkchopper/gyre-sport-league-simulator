/** The franchise views expose league facts without copying management rules into the UI. */
import type { GameController, TradeIdea } from "../../../src/league/control/controller";
import type { Observation, ObsYou, PlayerDetail } from "../../../src/league/control/types";
import type { LeagueState } from "../../../src/league/types";
export interface LeagueView {
	state: LeagueState;
	observation: Observation;
	clubs: Record<string, ObsYou>;
	players: PlayerDetail[];
	ideas: TradeIdea[];
}
export function leagueView(c: GameController): LeagueView {
	const state = c.state() as LeagueState;
	const clubs: Record<string, ObsYou> = {};
	for (const teamId of state.teamIds) {
		const you = c.observe({ teamId, sections: ["you"], top: { roster: 40 } }).you;
		if (you) clubs[teamId] = you;
	}
	return { state, clubs, observation: c.observe({ top: { news: 80, leaders: 20, freeAgents: 150, prospects: 100, roster: 40 } }), players: Object.keys(state.players).map(id => c.inspectPlayer(id)).filter((p): p is PlayerDetail => p !== null), ideas: c.tradeIdeas({ top: 8 }) };
}
export const colorOf = (id: string) => ["#416eab", "#ae5752", "#268276", "#9864a3", "#b48432", "#3f7c94", "#875f54", "#737940", "#706bb1", "#b35d7b", "#568ba0", "#4e7b58", "#a47240", "#4872aa", "#9265a2", "#566a83"][(Number(id.replace(/\D/g, "")) - 1) % 16] ?? "#416eab";
export const words = (value: string) => ({ W: "Warden", P: "Pivot", S: "Shelf", A: "Anchor", R: "Runner" } as Record<string,string>)[value] ?? value.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/^./, c => c.toUpperCase());
export const esc = (value: unknown) => String(value ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
export const num = (value: number | undefined, places = 1) => value === undefined ? "—" : value.toFixed(places);
export const per = (value: number | undefined, games: number | undefined) => games ? num((value ?? 0) / games) : "—";
