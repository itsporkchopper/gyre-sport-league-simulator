import { describe, expect, it } from "vitest";
import { sampleTrajectory } from "../positional/ballMotion";
import { perturbLaunch, segmentFromVelocity, solveLaunch, timeToHeight } from "./launch";

describe("launch solve", () => {
	it("throws through the target point at the requested speed on the flat arc", () => {
		const v = solveLaunch({ x: 0, y: 9 }, 1.7, { x: 0, y: 0.8 }, 1.5, 14.3);
		expect(v).not.toBeNull();
		expect(Math.hypot(v!.x, v!.y, v!.z)).toBeCloseTo(14.3, 9);
		const horizontal = Math.hypot(v!.x, v!.y);
		const arrive = 8.2 / horizontal;
		const seg = segmentFromVelocity({ x: 0, y: 9 }, 1.7, v!, 0, arrive);
		const at = sampleTrajectory([seg], arrive);
		expect(at.pos.x).toBeCloseTo(0, 3);
		expect(at.pos.y).toBeCloseTo(0.8, 3);
		expect(at.height).toBeCloseTo(1.5, 3);
		// The flat solution: a lob to the same point would need a far larger elevation.
		expect(Math.atan2(v!.z, horizontal)).toBeLessThan(0.3);
	});

	it("reports an unreachable target as null", () => {
		expect(solveLaunch({ x: 0, y: 0 }, 1.7, { x: 40, y: 0 }, 1.5, 10)).toBeNull();
	});

	it("a jab from 2 m aims almost level at the Window centre", () => {
		const v = solveLaunch({ x: 0, y: 2.8 }, 1.7, { x: 0, y: 0.8 }, 1.5, 10);
		expect(v).not.toBeNull();
		expect(Math.abs(Math.atan2(v!.z, Math.hypot(v!.x, v!.y)))).toBeLessThan(0.1);
	});
});

describe("launch perturbation", () => {
	const v = { x: 0, y: -14, z: 1.2 };
	it("is the identity at zero error", () => {
		expect(perturbLaunch(v, { yaw: 0, pitch: 0, speedFrac: 0 })).toEqual(v);
	});
	it("yaw rotates the horizontal component and keeps the speed", () => {
		const p = perturbLaunch(v, { yaw: 0.1, pitch: 0, speedFrac: 0 });
		expect(Math.hypot(p.x, p.y, p.z)).toBeCloseTo(Math.hypot(v.x, v.y, v.z), 9);
		// A positive yaw is clockwise (a bearing convention): a thrower aiming south sends it west of the aim.
		expect(Math.atan2(-p.x, -p.y)).toBeCloseTo(0.1, 9);
		expect(p.z).toBeCloseTo(v.z, 9);
	});
	it("pitch raises the elevation and keeps the speed", () => {
		const p = perturbLaunch(v, { yaw: 0, pitch: 0.05, speedFrac: 0 });
		const before = Math.atan2(v.z, Math.hypot(v.x, v.y));
		const after = Math.atan2(p.z, Math.hypot(p.x, p.y));
		expect(after - before).toBeCloseTo(0.05, 9);
		expect(Math.hypot(p.x, p.y, p.z)).toBeCloseTo(Math.hypot(v.x, v.y, v.z), 9);
	});
	it("speedFrac scales the speed", () => {
		const p = perturbLaunch(v, { yaw: 0, pitch: 0, speedFrac: 0.1 });
		expect(Math.hypot(p.x, p.y, p.z)).toBeCloseTo(1.1 * Math.hypot(v.x, v.y, v.z), 9);
	});
});

describe("time to height", () => {
	it("finds the descending crossing of a lower height", () => {
		const t = timeToHeight(1.7, 2, 0.09);
		expect(t).not.toBeNull();
		expect(1.7 + 2 * t! - 9.81 * t! * t! / 2).toBeCloseTo(0.09, 9);
		expect(2 - 9.81 * t!).toBeLessThan(0);
	});
	it("is null when the arc never reaches the height", () => {
		expect(timeToHeight(1.7, 2, 3.0)).toBeNull();
	});
});
