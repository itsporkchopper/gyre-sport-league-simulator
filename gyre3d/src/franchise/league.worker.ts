/** The worker owns a transactional league; watching resolves the same fixture that the league ingests. */
import { GameController } from "../../../src/league/control/controller";
import { quickEngine } from "../../../src/engine/quick";
import { createLiveMatch, gyreEngine } from "../../../src/engine/engine";
import { Rng } from "../../../src/rng/Rng";
import { simulatePrepared } from "../../../src/league/matchday";
import { leagueView } from "./model";
import { inInterval, runOutInterval } from "../interval";
import { validateLeagueImport } from "./validate-save";
import type { AdvanceMode, FaOfferOutcome } from "../../../src/league/control/types";
import type { LiveMatch } from "../../../src/engine/live";
import type { MatchResult } from "../../../src/engine/types";
let controller: GameController | null = null;
let busy = false;
let watched: { match: LiveMatch; time: number; resolve: (r: MatchResult) => void; reject: (e: unknown) => void } | null = null;
const send = (kind: string, payload: object = {}) => postMessage({ kind, ...payload });
self.onmessage = async ({ data }) => {
	if (data.kind === "frames") {
		try {
			if (!watched) return;
			const w = watched, frames = [], events = [];
			const until = Math.min(w.time + 12, Number(data.until));
			let result = null;
			while (w.time < until && !result) {
				w.time = Math.min(until, Math.round((w.time + 0.1) * 1000) / 1000);
				const frame = w.match.advanceTo(w.time); frames.push(frame.snapshot); events.push(...frame.events); result = frame.result;
			}
			if (inInterval(frames, result)) ({ time: w.time, result } = runOutInterval(w.match, w.time, 0.1, frames, events));
			send("frames", { frames, events, finished: !!result });
			if (result) { watched = null; w.resolve(result); }
		} catch (e) { const failed=watched; watched=null; failed?.reject(e); }
		return;
	}
	if (busy) return send("error", { message: "Finish the current simulation first." });
	busy = true;
	try {
		let draft = controller ? GameController.load(controller.save(), quickEngine).controller : null;
		if (data.kind === "new") {
			if (typeof data.seed !== "string" || !data.seed.trim() || data.seed.length > 100) throw new Error("Enter a league seed of 1–100 characters.");
			draft = GameController.newLeague({ seed: data.seed.trim(), ...(data.teamId ? { humanTeamId: data.teamId } : {}), config: { eventWindow: 5 } }, quickEngine);
			draft.advance("nextPhase");
		} else if (data.kind === "load") {
			draft = GameController.load(data.save, quickEngine).controller;
			validateLeagueImport(draft.state());
		} else if (!draft) throw new Error("Create or import a league first.");
		if (!draft) throw new Error("The league could not be created.");
		let message = "";
		let offerOutcomes: FaOfferOutcome[] = [];
		if (data.kind === "edit") {
			const result = draft.editPlayer(data.edit);
			if (!result.ok) throw new Error(result.error?.message ?? "That player could not be edited.");
			message = `${draft.state().players[data.edit.playerId]?.name ?? "That player"} was updated.`;
		} else if (data.kind === "act") {
			const result = draft.act(data.action);
			if (!result.ok) throw new Error(result.error?.message ?? "The club could not complete that action.");
			if (data.action.type === "evalTrade") { send("trade", { evaluation: result.trade }); return; }
			message = data.action.type === "setMatchPhysics" ? "Match physics updated. It applies from the next fixture on." : "Club decision saved.";
			offerOutcomes = result.faOutcomes ?? [];
		} else if (data.kind === "advance" || data.kind === "watch") {
			const mode: AdvanceMode = data.kind === "watch" ? "matchday" : data.mode;
			let played = 0;
			const report = await draft.advanceAsync(mode, async jobs => {
				const results: MatchResult[] = [];
				for (const job of jobs) {
					send("progress", { message: `Simulating ${job.request.home.abbrev} vs ${job.request.away.abbrev} · ${++played} fixtures` });
					if (data.kind === "watch" && job.fixtureId === data.fixtureId) {
						job.retainEvents = true;
						job.request.options = { ...job.request.options, events: true };
						const match = createLiveMatch(job.request, Rng.fromState(job.rngState));
						const result = await new Promise<MatchResult>((resolve, reject) => {
							watched = { match, time: 0, resolve, reject };
							send("watch", { request: job.request, fixtureId: job.fixtureId });
						});
						results.push(result);
					} else results.push(simulatePrepared(data.engine === "full" ? gyreEngine : quickEngine, job));
					await new Promise(resolve => setTimeout(resolve, 0));
				}
				return results;
			});
			message = report.stoppedBecause === "pending" ? "Your club has a decision to make." : `${report.matchdaysPlayed} matchdays complete. League saved.`;
		}
		const view = leagueView(draft);
		controller = draft;
		send("state", { view, save: controller.save(), message, offerOutcomes });
	} catch (e) { send("error", { message: e instanceof Error ? e.message : String(e) }); }
	finally { busy = false; }
};
