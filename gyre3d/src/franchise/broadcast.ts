/**
 * League broadcasts used to run a thin watch panel of their own - a small
 * viewport, five stat pairs and a highlight feed - while the standalone page
 * carried the full television presentation. That presentation now lives in
 * `broadcast/shell.ts`; this module only feeds it the league worker's
 * authoritative fixture frames and swaps the studio's "new match" chrome for a
 * jump to the final whistle and a way back to the league.
 */
import { mountBroadcast } from "../broadcast/shell";
import type { BroadcastHandlers, BroadcastSource } from "../broadcast/shell";
import type { MatchRequest, MatchEvent, MatchSnapshot } from "../match";

export interface LeagueFrames { frames: MatchSnapshot[]; events: MatchEvent[]; finished: boolean }

export function startBroadcast(host: HTMLElement, request: MatchRequest, send: (until: number) => void, onLeave: () => void) {
	let handlers: BroadcastHandlers | null = null;
	const source: BroadcastSource = {
		start(next) { handlers = next; next.ready({ seed: request.matchId, matchSeed: request.matchId, request }); },
		advance(until) { send(until); },
		dispose() { handlers = null; },
	};
	// Leaving belongs to the league host: it has a matchday transaction to settle first.
	const shell = mountBroadcast(host, source, { kind: "league", onLeave });
	return {
		append(data: LeagueFrames) { handlers?.frames({ frames: data.frames, events: data.events, finished: data.finished }); },
		dispose() { shell.dispose(); },
		finish() { shell.finish(); },
		get finished() { return shell.finished; },
	};
}
