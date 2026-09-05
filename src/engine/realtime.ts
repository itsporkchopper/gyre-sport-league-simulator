/** Wall-clock pacing was absent: batch matches completed before consumers could observe play. */
import type { Rng } from "../rng/Rng";
import { createLiveMatch } from "./engine";
import type { LiveMatchFrame } from "./live";
import type { MatchRequest } from "./types";

export interface RealtimeMatchFrame extends LiveMatchFrame {
	timeSec: number;
	paused: boolean;
	speed: number;
}

export interface RealtimeMatch {
	/** Supply performance.now() or a requestAnimationFrame timestamp, in milliseconds. */
	update(nowMs: number): RealtimeMatchFrame;
	pause(nowMs: number): RealtimeMatchFrame;
	resume(nowMs: number): RealtimeMatchFrame;
	setSpeed(speed: number, nowMs: number): RealtimeMatchFrame;
}

export const createRealtimeMatch = (request: MatchRequest, rng: Rng): RealtimeMatch => {
	const match = createLiveMatch(request, rng);
	let lastMs: number | null = null;
	let timeSec = 0;
	let paused = false;
	let speed = 1;
	let done = false;
	const update = (nowMs: number): RealtimeMatchFrame => {
		if (!Number.isFinite(nowMs) || nowMs < 0 || (lastMs !== null && nowMs < lastMs)) throw new RangeError("Wall time must be finite, nonnegative and monotonic");
		const nextTime = lastMs !== null && !paused && !done ? timeSec + ((nowMs - lastMs) / 1000) * speed : timeSec;
		if (!Number.isFinite(nextTime)) throw new RangeError("Elapsed match time overflow");
		const frame = match.advanceTo(nextTime);
		lastMs = nowMs;
		done = frame.result !== null;
		timeSec = nextTime;
		return { ...frame, timeSec: frame.result ? frame.snapshot.elapsedSec : timeSec, paused, speed };
	};
	return {
		update,
		pause(nowMs) {
			const frame = update(nowMs);
			paused = true;
			return { ...frame, paused };
		},
		resume(nowMs) {
			const frame = update(nowMs);
			paused = false;
			return { ...frame, paused };
		},
		setSpeed(value, nowMs) {
			if (!Number.isFinite(value) || value <= 0) throw new RangeError("Speed must be finite and greater than zero");
			const frame = update(nowMs);
			speed = value;
			return { ...frame, speed };
		},
	};
};
