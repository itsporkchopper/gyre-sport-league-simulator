import { spawn } from "node:child_process";
import { describe, expect, it } from "vitest";
import type { RealtimeMatchFrame } from "../src/engine/realtime";

const run = (args: string[], onFrame: (frame: RealtimeMatchFrame, stop: () => void) => void) => new Promise<{ code: number | null; stderr: string }>((resolve, reject) => {
	const child = spawn(process.execPath, ["--import", "tsx", "src/demo/live.ts", "--json", ...args], { stdio: ["ignore", "pipe", "pipe"] });
	let buffer = "";
	let stderr = "";
	const timeout = setTimeout(() => {
		child.kill("SIGKILL");
		reject(new Error(`Live CLI did not terminate: ${stderr}`));
	}, 10000);
	child.stdout.on("data", (chunk: Buffer) => {
		buffer += chunk.toString();
		let index: number;
		while ((index = buffer.indexOf("\n")) >= 0) {
			const line = buffer.slice(0, index);
			buffer = buffer.slice(index + 1);
			try {
				onFrame(JSON.parse(line) as RealtimeMatchFrame, () => { child.kill("SIGTERM"); });
			} catch (error) {
				child.kill("SIGKILL");
				reject(error);
			}
		}
	});
	child.stderr.on("data", (chunk: Buffer) => { stderr += chunk.toString(); });
	child.on("error", (error) => { clearTimeout(timeout); reject(error); });
	child.on("close", (code) => { clearTimeout(timeout); resolve({ code, stderr }); });
});

describe("live CLI", () => {
	it("publishes unfinished play at 1x against actual wall time and stops cleanly", async () => {
		const frames: RealtimeMatchFrame[] = [];
		let firstMs = 0;
		let elapsed = 0;
		const outcome = await run([], (frame, stop) => {
			if (!frames.length) firstMs = performance.now();
			frames.push(frame);
			if (frame.timeSec >= 0.6) {
				elapsed = (performance.now() - firstMs) / 1000;
				stop();
			}
		});
		expect(outcome).toEqual({ code: 0, stderr: "" });
		expect(frames[0]!.timeSec).toBe(0);
		const last = frames.at(-1)!;
		expect(last.result).toBeNull();
		expect(last.snapshot.t).toBeGreaterThan(0);
		expect(Math.abs(last.timeSec - elapsed)).toBeLessThan(0.2);
	});

	it("completes accelerated matches and cleans up its timer", async () => {
		const frames: RealtimeMatchFrame[] = [];
		const outcome = await run(["--turn-seconds", "1", "--speed", "10000"], (frame) => { frames.push(frame); });
		expect(outcome).toEqual({ code: 0, stderr: "" });
		expect(frames[0]!.result).toBeNull();
		expect(frames.at(-1)!.result).not.toBeNull();
		expect(frames.flatMap((frame) => frame.events).filter((event) => event.kind === "matchEnd")).toHaveLength(1);
	});
});
