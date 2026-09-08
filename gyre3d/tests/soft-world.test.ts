import { describe, expect, it } from "vitest";
import { Vector3 } from "three";
import { trajectorySegment } from "../../src/engine/positional/ballMotion";
import { solvePose } from "../src/rig/pose";
import { BALL_RADIUS } from "../src/soft/constants";
import { SoftWorld } from "../src/soft/world";
import type { SoftBody, SoftFrame } from "../src/soft/world";
import { ball, flight, player, snapshot } from "./soft-fixtures";

const idle = { id: "a", time: 0, speed: 0, action: "idle" as const, distance: 0 };
/** A body without a renderer: a solved pose at a position, recording what it is handed. */
const body = (id: string, x: number, y: number, facing = 0): SoftBody & { handed: SoftFrame | null } => ({
	id, visible: true, position: new Vector3(x, 0, -y), yaw: -facing * Math.PI / 180, pose: solvePose({ ...idle, id }), handed: null,
	deform(soft) { this.handed = { colliders: soft.colliders.slice(), tissue: soft.tissue }; },
});

describe("the soft pass, once per bind", () => {
	it("crowds the near sides and presses each body with the other, never with itself", () => {
		const world = new SoftWorld();
		const near = snapshot({ players: [player("a", { pos: { x: 0, y: 0 } }), player("b", { pos: { x: .7, y: 0 } })] });
		const crowd = world.crowd(near);
		expect(crowd.get("a")!.right).toBeGreaterThan(.5); expect(crowd.get("b")!.left).toBeGreaterThan(.5);
		const a = body("a", 0, 0), b = body("b", .7, 0);
		const { frames } = world.frame(near, "live", [a, b], null, null);
		const ofA = frames.get("a")!, ofB = frames.get("b")!;
		expect(ofA.colliders.filter(c => c.kind === "capsule")).toHaveLength(14);
		expect(ofB.colliders.filter(c => c.kind === "capsule")).toHaveLength(14);
		// b's trunk, seen from a, is on a's right and about seven tenths of a metre off.
		const trunk = ofA.colliders.find(c => c.kind === "capsule")!;
		// (Not exactly .7: an idle athlete parks the weight on one hip.)
		expect(trunk.kind === "capsule" && Math.abs(trunk.capsule.a.x - .7) < .05).toBe(true);
	});
	it("leaves a lone athlete in the middle of the floor with nothing pressing", () => {
		const world = new SoftWorld();
		const a = body("a", 0, 0);
		const { frames, squash } = world.frame(snapshot({ players: [player("a")] }), "live", [a], null, null);
		expect(frames.get("a")!.colliders).toHaveLength(0);
		expect(frames.get("a")!.tissue).toBeNull();
		expect(squash.depth).toBe(0);
	});
	it("presses the ball into whoever it is passing through, and them into it", () => {
		const world = new SoftWorld();
		const a = body("a", 0, 0);
		const at = new Vector3(0, 1.25, -.1);
		const { frames, ballColliders } = world.frame(snapshot({ players: [player("a")] }), "live", [a], at, null);
		const sphere = frames.get("a")!.colliders.find(c => c.kind === "sphere");
		expect(sphere && sphere.kind === "sphere" && sphere.sphere.c.distanceTo(at) < 1e-9).toBe(true);
		expect(ballColliders.length).toBeGreaterThan(0);
	});
	it("gives a Verge athlete the wall to lean on", () => {
		const world = new SoftWorld();
		const a = body("a", 17.7, 0);
		const { frames } = world.frame(snapshot({ players: [player("a", { pos: { x: 17.7, y: 0 } })] }), "live", [a], null, null);
		const wall = frames.get("a")!.colliders.find(c => c.kind === "plane");
		expect(wall).toBeDefined();
		// Facing 0 with the wall at +x: the wall is on the right and faces back toward the athlete.
		if (wall?.kind === "plane") { expect(wall.plane.point.x).toBeCloseTo(.3, 6); expect(wall.plane.normal.x).toBeCloseTo(-1, 6); }
	});
	it("keeps the live feed's ball and the inset's ball apart", () => {
		const lane = [trajectorySegment({ x: 0, y: 0 }, { x: 2, y: 0 }, 10, 10.4, 1.7, BALL_RADIUS, 9.81),
			trajectorySegment({ x: 2, y: 0 }, { x: 3, y: 0 }, 10.4, 10.8, BALL_RADIUS, BALL_RADIUS, 9.81)];
		const at = (t: number) => snapshot({ t, elapsedSec: t, players: [], ball: ball({ kind: "flight", pos: { x: 1, y: 0 }, height: 1, visible: true, flight: flight({ trajectory: lane }) }) });
		const world = new SoftWorld();
		const live = world.frame(at(10.405), "live", [], new Vector3(), null).squash.depth;
		expect(live).toBeGreaterThan(.01);
		// The inset, bound to a moment before the bounce, sees no squash: its ledger is its own.
		expect(world.frame(at(10.2), "inset", [], new Vector3(), null).squash.depth).toBe(0);
		// And a fresh world bound the same way agrees with this one, frame for frame.
		const fresh = new SoftWorld();
		fresh.frame(at(10.2), "inset", [], new Vector3(), null);
		expect(fresh.frame(at(10.405), "inset", [], new Vector3(), null).squash.depth).toBeCloseTo(live, 12);
	});
});
