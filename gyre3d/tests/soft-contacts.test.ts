import { describe, expect, it } from "vitest";
import { trajectorySegment } from "../../src/engine/positional/ballMotion";
import { BALL_RADIUS, BALL_RING_SEC, GRIP_FORCE_N } from "../src/soft/constants";
import { ContactLedger } from "../src/soft/contacts";
import { ball, flight, snapshot } from "./soft-fixtures";

/** A throw from hand height that lands at 10.4 and skips on along the floor. */
const bounce = () => [
	trajectorySegment({ x: 0, y: 0 }, { x: 2, y: 0 }, 10, 10.4, 1.7, BALL_RADIUS, 9.81),
	trajectorySegment({ x: 2, y: 0 }, { x: 3, y: 0 }, 10.4, 10.8, BALL_RADIUS, BALL_RADIUS, 9.81),
];
const inFlight = (trajectory: ReturnType<typeof bounce>, t: number) =>
	snapshot({ t, elapsedSec: t, ball: ball({ kind: "flight", pos: { x: 1, y: 0 }, height: 1, visible: true, flight: flight({ trajectory }) }) });
const keyed = (ledger: ContactLedger, t: number) => ledger.at(t).filter(c => c.force === undefined);

describe("reading the ball's contacts off the snapshot", () => {
	it("finds the floor at the boundary between two segments, once", () => {
		const ledger = new ContactLedger();
		ledger.fold(inFlight(bounce(), 10.5), null);
		const [hit, ...rest] = keyed(ledger, 10.5);
		expect(rest).toHaveLength(0);
		expect(hit!.t).toBeCloseTo(10.4, 9);
		expect(hit!.normal[1]).toBeCloseTo(1, 9);
		// The first segment arrives at the floor with its own analytic vertical speed.
		expect(hit!.speed).toBeCloseTo((1.7 - BALL_RADIUS) / .4 + 9.81 * .4 / 2, 6);
		ledger.fold(inFlight(bounce(), 10.5 + 1 / 60), null);
		expect(keyed(ledger, 10.5 + 1 / 60)).toHaveLength(1);
	});
	it("does not see a contact that has not happened yet", () => {
		const ledger = new ContactLedger();
		ledger.fold(inFlight(bounce(), 10.2), null);
		expect(keyed(ledger, 10.2)).toHaveLength(0);
	});
	it("closes a flight it saw in the air when the ball is caught out of it", () => {
		const catchable = [trajectorySegment({ x: 0, y: 0 }, { x: 4, y: 0 }, 10, 10.5, 1.7, 1.6, 9.81)];
		const ledger = new ContactLedger();
		ledger.fold(inFlight(catchable, 10.3), null);
		expect(keyed(ledger, 10.3)).toHaveLength(0);
		ledger.fold(snapshot({ t: 10.6, elapsedSec: 10.6, ball: ball({ kind: "held", pos: { x: 4, y: 0 }, height: 1.7, visible: true, carrier: "c",
			gather: { from: { x: 4, y: 0 }, height: 1.6, startedT: 10.5, durationSec: .25 } }) }), null);
		const [hand] = keyed(ledger, 10.6);
		expect(hand!.t).toBeCloseTo(10.5, 9);
		// Into the hand: the normal is against the arrival, mostly along -x.
		expect(hand!.normal[0]).toBeLessThan(-.9);
		expect(hand!.speed).toBeGreaterThan(7.5);
	});
	it("keeps the flight's own clock when the match clock is stopped", () => {
		const stopped = [trajectorySegment({ x: 0, y: 0 }, { x: 2, y: 0 }, 100, 100.4, 1.7, BALL_RADIUS, 9.81),
			trajectorySegment({ x: 2, y: 0 }, { x: 3, y: 0 }, 100.4, 100.8, BALL_RADIUS, BALL_RADIUS, 9.81)];
		const ledger = new ContactLedger();
		ledger.fold(snapshot({ t: 50, elapsedSec: 100.5, ball: ball({ kind: "flight", pos: { x: 1, y: 0 }, height: 1, visible: true, flight: flight({ trajectory: stopped, timeBase: "elapsed" }) }) }), null);
		expect(keyed(ledger, 100.5)[0]!.t).toBeCloseTo(100.4, 9);
		// And a running clock offset from the presentation clock lands on the presentation clock.
		const running = new ContactLedger();
		running.fold(snapshot({ t: 10.5, elapsedSec: 40.5, ball: ball({ kind: "flight", pos: { x: 1, y: 0 }, height: 1, visible: true, flight: flight({ trajectory: bounce() }) }) }), null);
		expect(keyed(running, 40.5)[0]!.t).toBeCloseTo(40.4, 9);
	});
	it("forgets everything when time goes backward or jumps", () => {
		const ledger = new ContactLedger();
		ledger.fold(inFlight(bounce(), 10.5), null);
		ledger.fold(snapshot({ t: 9, elapsedSec: 9 }), null);
		expect(ledger.at(9)).toHaveLength(0);
		ledger.fold(inFlight(bounce(), 10.5), null);
		ledger.fold(snapshot({ t: 20, elapsedSec: 20 }), null);
		expect(ledger.at(20)).toHaveLength(0);
	});
	it("drops a contact once it has rung out", () => {
		const ledger = new ContactLedger();
		ledger.fold(inFlight(bounce(), 10.5), null);
		expect(keyed(ledger, 10.4 + BALL_RING_SEC + .01)).toHaveLength(0);
	});
	it("rests a rolling ball on the floor under its own weight, and a gripped one under the hand", () => {
		const ledger = new ContactLedger();
		const rolling = snapshot({ ball: ball({ kind: "ground", pos: { x: 3, y: 0 }, height: BALL_RADIUS, visible: true }) });
		ledger.fold(rolling, null); ledger.fold({ ...rolling, t: 10.1, elapsedSec: 10.1 }, null);
		const sustained = ledger.at(10.1).filter(c => c.force !== undefined);
		expect(sustained).toHaveLength(1);
		expect(sustained[0]!.force).toBeCloseTo(.4 * 9.81, 9); expect(sustained[0]!.normal[1]).toBe(1);
		ledger.fold(snapshot({ t: 10.2, elapsedSec: 10.2, ball: ball({ kind: "held", pos: { x: 0, y: 0 }, height: 1.7, visible: true, carrier: "c" }) }), { axis: [1, 0, 0], force: GRIP_FORCE_N });
		const grip = ledger.at(10.2).filter(c => c.force !== undefined);
		expect(grip).toHaveLength(1); expect(grip[0]!.normal[0]).toBe(1); expect(grip[0]!.force).toBe(GRIP_FORCE_N);
	});
});
