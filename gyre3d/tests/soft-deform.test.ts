import { describe, expect, it } from "vitest";
import { BufferAttribute, MeshStandardMaterial, Object3D, SphereGeometry, Vector3 } from "three";
import { Skin } from "../src/rig/skin";
import { SpineCurve } from "../src/rig/pose";
import { JERSEY } from "../src/rig/trunk";
import { solvePose } from "../src/rig/pose";
import { BALL_RADIUS, SKIN_GIVE } from "../src/soft/constants";
import { distanceTo } from "../src/soft/collide";
import type { Collider } from "../src/soft/collide";
import { BallSurface } from "../src/soft/deform";

const idle = { id: "player-a", time: 0, speed: 0, action: "idle" as const, distance: 0 };
const positions = (skin: Skin) => (skin.mesh.geometry.attributes.position as BufferAttribute).array as Float32Array;
const jersey = () => {
	const spine = new SpineCurve(); spine.from(solvePose(idle));
	const skin = new Skin({ profile: JERSEY, radial: 30, flatten: .66 }, new MeshStandardMaterial(), new Object3D());
	skin.update(spine); return skin;
};
const volumeOf = (geometry: SphereGeometry) => {
	const p = geometry.attributes.position as BufferAttribute, index = geometry.index!;
	const a = new Vector3(), b = new Vector3(), c = new Vector3(); let v = 0;
	for (let i = 0; i < index.count; i += 3) {
		a.fromBufferAttribute(p, index.getX(i)); b.fromBufferAttribute(p, index.getX(i + 1)); c.fromBufferAttribute(p, index.getX(i + 2));
		v += a.dot(b.clone().cross(c)) / 6;
	}
	return Math.abs(v);
};

describe("a dented jersey", () => {
	it("is byte-identical with nothing pressing on it", () => {
		const skin = jersey(); const before = positions(skin).slice();
		skin.deform([], null);
		expect(positions(skin)).toEqual(before);
	});
	it("gives way to a ball pressed into the chest, and only there", () => {
		const skin = jersey(); const before = positions(skin).slice();
		// The chest is at z < 0 in front of the athlete; a ball three centimetres into its
		// most forward point, at that point's own height.
		let front = 1, height = 0;
		for (let i = 0; i < before.length; i += 3) if (before[i + 2]! < front) { front = before[i + 2]!; height = before[i + 1]!; }
		const ball: Collider = { kind: "sphere", sphere: { c: new Vector3(0, height, front - BALL_RADIUS + .03), r: BALL_RADIUS } };
		skin.deform([ball], null);
		const after = positions(skin), p = new Vector3(), n = new Vector3();
		let moved = 0;
		for (let i = 0; i < after.length; i += 3) {
			p.set(after[i]!, after[i + 1]!, after[i + 2]!);
			expect(distanceTo(p, ball, n)).toBeGreaterThan(-1e-6);
			const was = new Vector3(before[i]!, before[i + 1]!, before[i + 2]!);
			if (!was.equals(p)) { moved++; expect(distanceTo(was, ball, n)).toBeLessThan(SKIN_GIVE); }
		}
		expect(moved).toBeGreaterThan(3);
	});
	it("carries its flesh with the middle of the tube and holds its ends", () => {
		const skin = jersey(); const before = positions(skin).slice();
		skin.deform([], new Vector3(0, 0, -.02));
		const after = positions(skin);
		// The first ring is an end: held. A ring near the middle moves with the flesh.
		expect(after[2]).toBeCloseTo(before[2]!, 9);
		const mid = Math.floor(JERSEY.length / 2) * 30 * 3;
		expect(after[mid + 2]).toBeLessThan(before[mid + 2]! - .01);
	});
});

describe("a squashed ball", () => {
	it("is the sphere it was with nothing acting", () => {
		const geometry = new SphereGeometry(BALL_RADIUS, 24, 16); const rest = (geometry.attributes.position as BufferAttribute).array.slice();
		const surface = new BallSurface(geometry);
		surface.apply({ axis: new Vector3(0, 1, 0), depth: 0 }, [], new Vector3());
		expect((geometry.attributes.position as BufferAttribute).array).toEqual(rest);
		surface.apply({ axis: new Vector3(0, 1, 0), depth: .02 }, [], new Vector3());
		surface.restore();
		expect((geometry.attributes.position as BufferAttribute).array).toEqual(rest);
	});
	it("flattens along the axis and keeps its volume", () => {
		const geometry = new SphereGeometry(BALL_RADIUS, 24, 16); const volume = volumeOf(geometry);
		const surface = new BallSurface(geometry);
		surface.apply({ axis: new Vector3(0, 1, 0), depth: .02 }, [], new Vector3());
		const p = geometry.attributes.position as BufferAttribute;
		let top = -1, bottom = 1;
		for (let i = 0; i < p.count; i++) { top = Math.max(top, p.getY(i)); bottom = Math.min(bottom, p.getY(i)); }
		expect(Math.abs(top - bottom - (2 * BALL_RADIUS - .02))).toBeLessThan(.002);
		expect(Math.abs(volumeOf(geometry) - volume) / volume).toBeLessThan(.03);
		// The flat spot: nothing below the plane the floor holds it at.
		expect(bottom).toBeGreaterThan(-(BALL_RADIUS - .02) - 1e-6);
	});
	it("is dented by a hand", () => {
		const geometry = new SphereGeometry(BALL_RADIUS, 24, 16);
		const surface = new BallSurface(geometry);
		const finger: Collider = { kind: "sphere", sphere: { c: new Vector3(BALL_RADIUS + .01, 0, 0), r: .02 } };
		surface.apply({ axis: new Vector3(0, 1, 0), depth: 0 }, [finger], new Vector3());
		const p = geometry.attributes.position as BufferAttribute, n = new Vector3(), v = new Vector3();
		for (let i = 0; i < p.count; i++) expect(distanceTo(v.fromBufferAttribute(p, i), finger, n)).toBeGreaterThan(-1e-6);
	});
});
