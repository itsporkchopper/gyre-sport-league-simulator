import { describe, expect, it } from "vitest";
import { Vector3 } from "three";
import { solvePose } from "../src/rig/pose";

const idle = { id: "player-a", time: 0, speed: 0, action: "idle" as const, distance: 0 };
const running = { ...idle, speed: 4, cycle: .3, moveDirection: new Vector3(0, 0, -1) };
const guarding = { ...idle, action: "block" as const, contact: new Vector3(.3, 1.6, -.8) };
const zero = { left: 0, right: 0, yield: new Vector3() };

describe("a pose that yields to what is pressing on it", () => {
	it("is the pose it always was with nothing pressing", () => {
		// Keep the unforced poses recorded, and verify that zero crowd pressure is a no-op.
		for (const input of [idle, running, guarding]) {
			const before = JSON.stringify(solvePose(input));
			expect(before).toMatchSnapshot();
			expect(JSON.stringify(solvePose({ ...input, crowd: zero }))).toBe(before);
		}
	});
	it("draws the crowded arm in and leaves the other alone", () => {
		const free = solvePose(running), crowded = solvePose({ ...running, crowd: { ...zero, right: 1 } });
		// The elbow is what meets a neighbour, and abduction is what puts it there.
		const spread = (p: typeof free, i: number) => Math.abs(p.elbows[i]!.x - p.chest.x);
		expect(spread(crowded, 1)).toBeLessThan(spread(free, 1) * .8);
		expect(crowded.elbows[0]!.distanceTo(free.elbows[0]!)).toBeLessThan(1e-9);
		expect(crowded.hands[0]!.distanceTo(free.hands[0]!)).toBeLessThan(1e-9);
		expect(crowded.feet[1]!.distanceTo(free.feet[1]!)).toBeLessThan(1e-9);
	});
	it("gives the trunk to a yield, standing or moving", () => {
		const back = solvePose({ ...idle, crowd: { ...zero, yield: new Vector3(0, 0, .1) } });
		expect(back.chest.z - back.pelvis.z).toBeGreaterThan(solvePose(idle).chest.z - solvePose(idle).pelvis.z + .02);
		const right = solvePose({ ...running, crowd: { ...zero, yield: new Vector3(.1, 0, 0) } });
		expect(right.chest.x - right.pelvis.x).toBeGreaterThan(solvePose(running).chest.x - solvePose(running).pelvis.x + .02);
		// Bounded: a yield of a metre is not a body folded flat.
		const huge = solvePose({ ...idle, crowd: { ...zero, yield: new Vector3(0, 0, 1) } });
		expect(huge.chest.z - huge.pelvis.z).toBeLessThan(.2);
		for (const foot of huge.feet) expect(foot.y).toBeCloseTo(0, 8);
	});
	it("is continuous in the crowding", () => {
		let previous = solvePose(running), worst = 0;
		for (let c = 0; c <= 1; c += .02) {
			const next = solvePose({ ...running, crowd: { left: c, right: c * .5, yield: new Vector3(c * .05, 0, -c * .04) } });
			for (const [i, h] of next.hands.entries()) worst = Math.max(worst, h.distanceTo(previous.hands[i]!));
			previous = next;
		}
		expect(worst).toBeLessThan(.02);
	});
});
