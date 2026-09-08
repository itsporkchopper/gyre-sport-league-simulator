import { describe, expect, it } from "vitest";
import { Vector3 } from "three";
import { solvePose } from "../src/rig/pose";
import { BODY_PARTS, capsulesOf, emptyBody, toWorldCapsules } from "../src/soft/bodies";

const idle = { id: "player-a", time: 0, speed: 0, action: "idle" as const, distance: 0 };
const part = (list: ReturnType<typeof emptyBody>, name: string) => list.find(c => c.part === name)!;

describe("an athlete as capsules, read off the solved pose", () => {
	it("covers the body in fourteen finite capsules", () => {
		const body = capsulesOf(solvePose(idle), emptyBody());
		expect(body).toHaveLength(14); expect(BODY_PARTS).toHaveLength(14);
		for (const c of body) {
			for (const v of [c.a, c.b]) expect(Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z)).toBe(true);
			expect(c.r).toBeGreaterThan(.03); expect(c.r).toBeLessThan(.2);
		}
	});
	it("puts each limb between the joints the pose solved", () => {
		const pose = solvePose({ ...idle, speed: 4, cycle: .3, moveDirection: new Vector3(0, 0, -1) });
		const body = capsulesOf(pose, emptyBody());
		for (const [name, a, b] of [["thighL", pose.hips[0], pose.knees[0]], ["shinR", pose.knees[1], pose.ankles[1]],
			["upperArmL", pose.shoulders[0], pose.elbows[0]], ["forearmR", pose.elbows[1], pose.hands[1]]] as const) {
			expect(part(body, name).a.distanceTo(a!)).toBeLessThan(1e-9); expect(part(body, name).b.distanceTo(b!)).toBeLessThan(1e-9);
		}
		expect(part(body, "trunkLower").a.distanceTo(pose.pelvis)).toBeLessThan(1e-9);
		expect(part(body, "trunkUpper").b.distanceTo(pose.chest)).toBeLessThan(1e-9);
		expect(part(body, "head").a.y).toBeGreaterThan(pose.chest.y);
	});
	it("is reused rather than reallocated", () => {
		const body = emptyBody();
		const first = capsulesOf(solvePose(idle), body);
		expect(capsulesOf(solvePose(idle), body)).toBe(first);
	});
	it("turns with the athlete into the world", () => {
		const body = capsulesOf(solvePose(idle), emptyBody());
		const world = toWorldCapsules(body, new Vector3(5, 0, -3), Math.PI / 2, emptyBody());
		// Local +x is the athlete's right; a quarter turn about +y carries it to world -z.
		const local = part(body, "upperArmR").a, placed = part(world, "upperArmR").a;
		expect(placed.x).toBeCloseTo(5 + local.z, 9); expect(placed.z).toBeCloseTo(-3 - local.x, 9);
		expect(placed.y).toBeCloseTo(local.y, 9);
	});
});
