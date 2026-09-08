/** Reading the ball's contacts off the snapshot, and remembering them long enough to draw.
 *
 * The engine publishes every contact the ball makes, but not as a contact: as the
 * boundary between two segments of an analytic trajectory (`state.ts`
 * BallTrajectorySegment), or as the end of the last one, where a hand, the floor or
 * the drum face stops it. The instant is exact, the velocity either side of it is
 * exact, and nothing in the picture read either -- the ball was placed on the curve
 * and that was all. This ledger folds each observed frame and turns those boundaries
 * into `BallContact`s for `pneumatic.ts`.
 *
 * It is the one piece of history in the layer, and it keeps the trail's law
 * (`viewer.ts`): one ledger per bind pass, emptied when time goes backward or jumps,
 * so the live feed and the replay inset never see each other's contacts. Everything it
 * holds is a pure function of the frames it was shown; nothing is integrated.
 *
 * Times inside are the presentation clock (`elapsedSec`). A flight is timed on the
 * running clock unless it says `timeBase: "elapsed"`, and the two differ by a constant
 * while the clock runs, which is the only time a flight timed on it can exist.
 */
import { BALL_MASS_KG } from "../../../src/geometry/constants";
import type { BallTrajectorySegment } from "../../../src/engine/positional/state";
import type { MatchSnapshot } from "../match";
import { BALL_RADIUS, BALL_RING_SEC } from "./constants";
import type { BallContact } from "./pneumatic";

/** Gravity, for a floor test: a segment that ends at ball-radius height ended on the floor. */
const FLOOR_TOLERANCE = 1e-3;
const GRAVITY = 9.81;

/** Velocity at the start (`u = 0`) or the end (`u = 1`) of a segment, in viewer axes
 * (x, up, -y), exactly as `sampleTrajectory` differentiates it. */
const velocityAt = (s: BallTrajectorySegment, u: 0 | 1): [number, number, number] => {
	const d = Math.max(1e-9, s.endT - s.startT);
	const vz0 = (s.endHeight - s.startHeight) / d + s.gravity * d / 2;
	return [(s.to.x - s.from.x) / d, u ? vz0 - s.gravity * d : vz0, -(s.to.y - s.from.y) / d];
};

export interface Grip { axis: [number, number, number]; force: number }

export class ContactLedger {
	private keyed: BallContact[] = [];
	private sustained: BallContact[] = [];
	private seen = new Set<string>();
	private last = Number.NaN;
	/** The flight last seen in the air, and the offset that puts its clock on the
	 * presentation clock, so a catch or a landing that happens between two frames is
	 * still closed when the flight record has already gone. */
	private open: { trajectory: readonly BallTrajectorySegment[]; key: string; offset: number } | null = null;

	reset(): void { this.keyed = []; this.sustained = []; this.seen.clear(); this.last = Number.NaN; this.open = null; }

	/** Fold one observed frame in. */
	fold(snapshot: MatchSnapshot, grip: Grip | null): void {
		const now = snapshot.elapsedSec;
		if (!Number.isFinite(now) || now < this.last || now - this.last > 1) this.reset();
		this.last = now;
		const flight = snapshot.ball.flight;
		if (flight?.trajectory?.length) {
			const offset = flight.timeBase === "elapsed" ? 0 : snapshot.elapsedSec - snapshot.t;
			this.open = { trajectory: flight.trajectory, key: `${flight.by}:${flight.releaseT}`, offset };
			this.close(now);
		} else if (this.open) {
			// The ball is held, on the floor or gone: whatever ended the flight has happened.
			this.close(Number.POSITIVE_INFINITY);
			this.open = null;
		}
		this.keyed = this.keyed.filter(c => now - c.t <= BALL_RING_SEC);
		this.sustained = [];
		if (snapshot.ball.kind === "ground") this.sustained.push({ t: now, normal: [0, 1, 0], speed: 0, force: BALL_MASS_KG * GRAVITY });
		if (grip && Number.isFinite(grip.force) && grip.force > 0) this.sustained.push({ t: now, normal: grip.axis, speed: 0, force: grip.force });
	}

	/** Key every boundary of the open flight that `now` has passed. */
	private close(now: number): void {
		const open = this.open;
		if (!open) return;
		for (let i = 0; i < open.trajectory.length; i++) {
			const s = open.trajectory[i]!, at = s.endT + open.offset;
			if (at > now) break;
			const key = `${open.key}:${i}`;
			if (this.seen.has(key)) continue;
			this.seen.add(key);
			const before = velocityAt(s, 1);
			const next = open.trajectory[i + 1];
			let normal: [number, number, number];
			if (s.endHeight <= BALL_RADIUS + FLOOR_TOLERANCE) normal = [0, 1, 0];
			else if (next) {
				const after = velocityAt(next, 0);
				normal = [after[0] - before[0], after[1] - before[1], after[2] - before[2]];
			} else normal = [-before[0], -before[1], -before[2]];
			const len = Math.hypot(normal[0], normal[1], normal[2]);
			if (!(len > 1e-9)) continue;
			normal = [normal[0] / len, normal[1] / len, normal[2] / len];
			const speed = Math.max(0, -(before[0] * normal[0] + before[1] * normal[1] + before[2] * normal[2]));
			if (speed > 0) this.keyed.push({ t: at, normal, speed });
		}
	}

	/** Every contact still acting at `t`. */
	at(t: number): readonly BallContact[] {
		const ringing = this.keyed.filter(c => t >= c.t && t - c.t <= BALL_RING_SEC);
		return ringing.length ? ringing.concat(this.sustained) : this.sustained;
	}
}
