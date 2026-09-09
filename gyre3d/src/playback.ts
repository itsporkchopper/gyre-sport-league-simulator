/** Replay needs its own clock: rewinding must never rewind the running simulator. */
import { sampleMatchFilm } from "../../src/engine/film";
import type { MatchSnapshot } from "./match";
import { MotionTrack } from "./rig/motion";
import type { MotionSample } from "./rig/motion";

export const toWorld = (p: { x: number; y: number }, height: number): [number, number, number] => [p.x, height, -p.y];

export class PlaybackClock {
	time = 0;
	speed = 1;
	paused = false;
	private last: number | null = null;
	tick(now: number, available: number): number {
		const dt = this.last === null ? 0 : Math.max(0, (now - this.last) / 1000);
		this.last = now;
		if (!this.paused) this.time = Math.min(available, this.time + dt * this.speed);
		return this.time;
	}
	seek(time: number, start: number, end: number): void { this.time = Math.min(end, Math.max(start, time)); }
}

export class ReplayBuffer {
	frames: MatchSnapshot[] = [];
	private motion = new MotionTrack();
	private tracks = new WeakMap<MatchSnapshot, MotionSample>();
	constructor(private seconds = 120) {}
	get start(): number { return this.frames[0]?.elapsedSec ?? 0; }
	get end(): number { return this.frames.at(-1)?.elapsedSec ?? 0; }
	append(frames: MatchSnapshot[], playhead?: number): void {
		for (const frame of frames) {
			if (!this.frames.length || frame.elapsedSec >= this.end) {
				this.tracks.set(frame, this.motion.capture(frame.players, frame.elapsedSec, frame.turn, frame));
				this.frames.push(frame);
			}
		}
		const cutoff = (playhead ?? this.end) - this.seconds;
		let remove = 0;
		while (remove + 1 < this.frames.length && this.frames[remove + 1]!.elapsedSec < cutoff) remove++;
		if (remove) this.frames.splice(0, remove);
	}
	sample(time: number): (MatchSnapshot & { motion?: MotionSample }) | null {
		const sampled = sampleMatchFilm(this, time);
		if (!sampled) return null;
		let low = 0, high = this.frames.length;
		while (low < high) { const mid = (low + high) >>> 1; if (this.frames[mid]!.elapsedSec <= sampled.elapsedSec) low = mid + 1; else high = mid; }
		const a = this.frames[Math.max(0, low - 1)]!, b = this.frames[low];
		const motion = this.tracks.get(a) ?? {};
		return { ...sampled, motion: b && b.turn === a.turn ? this.motion.interpolate(motion, this.tracks.get(b) ?? motion, (sampled.elapsedSec - a.elapsedSec) / (b.elapsedSec - a.elapsedSec)) : motion };
	}
	eventsAt<T extends { elapsedSec?: number }>(events: T[], time: number, finished = false): T[] {
		// Event timestamps round to hundredths; terminal snapshots do not. All
		// events are resolved at full time, including a rounded-up winning score.
		if (finished) return events.slice();
		let low = 0, high = events.length;
		while (low < high) {
			const mid = (low + high) >>> 1;
			if ((events[mid]!.elapsedSec ?? 0) <= time) low = mid + 1; else high = mid;
		}
		return events.slice(0, low);
	}
}
