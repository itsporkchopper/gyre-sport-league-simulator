/**
 * The standalone broadcast page. It owns a simulation worker and nothing else:
 * the television presentation moved into `broadcast/shell.ts` when the
 * franchise app needed the same show over league frames.
 */
import "./style.css";
import { mountBroadcast } from "./broadcast/shell";
import type { BroadcastHandlers, BroadcastSource } from "./broadcast/shell";
import type { WorkerCommand, WorkerReply } from "./match";

const app = document.querySelector<HTMLDivElement>("#app")!;

/** The page's own simulator: a worker per match, replaced whole on a restart. */
function studioSource(seed: string, turnSeconds: number): BroadcastSource {
	let worker: Worker | null = null, handlers: BroadcastHandlers | null = null;
	const send = (command: WorkerCommand) => worker?.postMessage(command);
	function boot(nextSeed: string, nextTurnSeconds: number) {
		worker?.terminate();
		worker = new Worker(new URL("./simulation.worker.ts", import.meta.url), { type: "module" });
		worker.onmessage = ({ data }: MessageEvent<WorkerReply>) => {
			if (data.kind === "error") return handlers?.fail(data.message);
			if (data.kind === "ready") handlers?.ready(data.spec);
			else handlers?.frames({ frames: data.frames, events: data.events, result: data.result });
		};
		worker.onerror = () => handlers?.fail("The match worker could not run. Retry the broadcast; if it persists, reload this page.");
		send({ kind: "start", seed: nextSeed, turnSeconds: nextTurnSeconds });
	}
	return {
		start(next) { handlers = next; boot(seed, turnSeconds); },
		advance(until) { send({ kind: "advance", until }); },
		restart(nextSeed, nextTurnSeconds) { boot(nextSeed, nextTurnSeconds); },
		dispose() { worker?.terminate(); worker = null; },
	};
}

mountBroadcast(app, studioSource("foundry-01", 900), { kind: "studio" });
