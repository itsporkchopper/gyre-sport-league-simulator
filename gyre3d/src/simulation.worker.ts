/** Simulation batches leave the main thread free to render and accept controls. */
import { makeMatch, openMatch } from "./match";
import type { WorkerCommand, WorkerReply, MatchSnapshot, MatchEvent } from "./match";
import { inInterval, runOutInterval } from "./interval";

let match: ReturnType<typeof openMatch> | null = null;
let time = 0;
let finished = false;
const send = (message: WorkerReply) => postMessage(message);
self.onmessage = (event: MessageEvent<WorkerCommand>) => {
	try {
		const command = event.data;
		if (command.kind === "start") {
			const spec = makeMatch(command.seed, command.turnSeconds, command.occasion);
			match = openMatch(spec); time = 0; finished = false;
			send({ kind: "ready", spec });
			const frame = match.advanceTo(0);
			send({ kind: "frames", frames: [frame.snapshot], events: frame.events, result: frame.result });
		} else if (match && !finished) {
			const frames: MatchSnapshot[] = [], events: MatchEvent[] = [];
			let result = null;
			const until = Math.min(command.until, time + 4);
			while (time + 0.00001 < until && !result) {
				time = Math.min(until, Math.round((time + 0.05) * 1000) / 1000);
				const frame = match.advanceTo(time);
				frames.push(frame.snapshot); events.push(...frame.events); result = frame.result;
			}
			if (inInterval(frames, result)) ({ time, result } = runOutInterval(match, time, 0.05, frames, events));
			finished = !!result;
			send({ kind: "frames", frames, events, result });
		}
	} catch (error) { send({ kind: "error", message: error instanceof Error ? error.message : String(error) }); }
};
