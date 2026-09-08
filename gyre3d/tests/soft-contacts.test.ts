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
		// Cushioned: a catch puts a third of the arrival into the ball, as a block does.
		expect(hand!.speed).toBeGreaterThan(7.5 * .35); expect(hand!.speed).toBeLessThan(9 * .35);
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
	it("reads a deflection off the record that replaces the flight, and nothing off the path that never happened", () => {
		// A pass along +x at 8 m/s, meant to arrive at 10.5; a palm turns it at 10.2 and the
		// engine publishes a new record from there (`flight.ts` relaunch).
		const meant = [trajectorySegment({ x: 0, y: 0 }, { x: 4, y: 0 }, 10, 10.5, 1.6, 1.6, 0)];
		const turned = [trajectorySegment({ x: 1.6, y: 0 }, { x: 1.6, y: 2 }, 10.2, 10.6, 1.6, BALL_RADIUS, 9.81)];
		const ledger = new ContactLedger();
		ledger.fold(inFlight(meant, 10.1), null);
		ledger.fold(snapshot({ t: 10.22, elapsedSec: 10.22, ball: ball({ kind: "flight", pos: { x: 1.6, y: .1 }, height: 1.6, visible: true, flight: flight({ trajectory: turned, releaseT: 10.2 }) }) }), null);
		const hits = keyed(ledger, 10.22);
		expect(hits).toHaveLength(1);
		expect(hits[0]!.t).toBeCloseTo(10.2, 9);
		// The palm took the +x out of it and put +y (viewer -z) in.
		expect(hits[0]!.normal[0]).toBeLessThan(-.5); expect(hits[0]!.normal[2]).toBeLessThan(-.3);
		expect(hits[0]!.speed).toBeGreaterThan(5);
		// The meant arrival at 10.5 never happens: no contact there.
		ledger.fold(snapshot({ t: 10.51, elapsedSec: 10.51, ball: ball({ kind: "flight", pos: { x: 1.6, y: 1.5 }, height: 1, visible: true, flight: flight({ trajectory: turned, releaseT: 10.2 }) }) }), null);
		expect(keyed(ledger, 10.51).filter(c => Math.abs(c.t - 10.5) < 1e-6)).toHaveLength(0);
	});
	it("closes an early catch at the catch, not at the arrival the pass was meant for", () => {
		const meant = [trajectorySegment({ x: 0, y: 0 }, { x: 4, y: 0 }, 10, 10.5, 1.6, 1.6, 0)];
		const ledger = new ContactLedger();
		ledger.fold(inFlight(meant, 10.1), null);
		ledger.fold(snapshot({ t: 10.31, elapsedSec: 10.31, ball: ball({ kind: "held", pos: { x: 2.4, y: 0 }, height: 1.7, visible: true, carrier: "i",
			gather: { from: { x: 2.4, y: 0 }, height: 1.6, startedT: 10.3, durationSec: .25 } }) }), null);
		const [hand, ...rest] = keyed(ledger, 10.31);
		expect(rest).toHaveLength(0);
		expect(hand!.t).toBeCloseTo(10.3, 9);
		expect(hand!.normal[0]).toBeLessThan(-.99);
		expect(hand!.speed).toBeCloseTo(8 * .35, 6);
		// And at 10.5, nothing new: the flight is gone.
		ledger.fold(snapshot({ t: 10.5, elapsedSec: 10.5, ball: ball({ kind: "held", pos: { x: 2.4, y: 0 }, height: 1.7, visible: true, carrier: "i" }) }), null);
		expect(keyed(ledger, 10.5).filter(c => c.t > 10.31)).toHaveLength(0);
	});
