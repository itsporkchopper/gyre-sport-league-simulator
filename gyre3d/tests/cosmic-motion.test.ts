import { describe, expect, it } from "vitest";
import * as T from "three";
import { createCosmicMotion } from "../src/arenas/cosmic-motion";
import { readFile } from "node:fs/promises";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";

describe("cosmic presentation motion", () => {
	it("floats and spins authored groups without accumulating drift or moving the court", () => {
		const root = new T.Group();
		const satellite = new T.Group();
		satellite.position.set(30, -4, 8);
		satellite.userData.gyreMotion = { spin: .2, bob: .5, frequency: 1, phase: 0 };
		const court = new T.Group(); court.position.y = .12;
		root.add(satellite, court);
		const motion = createCosmicMotion(root);
		motion.update(Math.PI / 2);
		expect(satellite.position.y).toBeCloseTo(-3.5);
		expect(satellite.rotation.y).toBeCloseTo(Math.PI / 10);
		expect(satellite.position.x).toBe(30);
		expect(satellite.position.z).toBe(8);
		expect(court.position.y).toBe(.12);
		const pose = satellite.position.clone();
		motion.update(9000); motion.update(Math.PI / 2);
		expect(satellite.position.equals(pose)).toBe(true);
		expect(satellite.rotation.y).toBeCloseTo(Math.PI / 10);
		motion.update(0);
		expect(satellite.position.toArray()).toEqual([30, -4, 8]);
	});

	it("restores the authored pose and emission for reduced motion", () => {
		const root = new T.Group();
		const ring = new T.Group(); ring.rotation.x = .3;
		ring.userData.gyreMotion = { spin: -.15, bob: .2, frequency: .5, phase: 1 };
		const material = new T.MeshStandardMaterial({ emissive: 0x44bbff, emissiveIntensity: 2 });
		material.userData.gyrePulse = { amplitude: .12, frequency: .7, phase: 0 };
		ring.add(new T.Mesh(new T.BoxGeometry(), material)); root.add(ring);
		const base = ring.quaternion.clone();
		const motion = createCosmicMotion(root);
		motion.update(3);
		expect(ring.quaternion.equals(base)).toBe(false);
		expect(material.emissiveIntensity).not.toBe(2);
		motion.update(3, true);
		expect(ring.quaternion.equals(base)).toBe(true);
		expect(ring.position.y).toBe(0);
		expect(material.emissiveIntensity).toBe(2);
		motion.update(5, true);
		expect(ring.quaternion.equals(base)).toBe(true);
	});

	it("pulses a shared material once and leaves ordinary materials unchanged", () => {
		const root = new T.Group();
		const glow = new T.MeshStandardMaterial({ emissive: 0xffffff, emissiveIntensity: 2 });
		glow.userData.gyrePulse = { amplitude: .1, frequency: 1, phase: 0 };
		const ordinary = new T.MeshStandardMaterial({ emissiveIntensity: .4 });
		for (let i = 0; i < 3; i++) root.add(new T.Mesh(new T.BoxGeometry(), glow));
		root.add(new T.Mesh(new T.BoxGeometry(), ordinary));
		const motion = createCosmicMotion(root);
		motion.update(Math.PI / 2);
		expect(glow.emissiveIntensity).toBeCloseTo(2.2);
		expect(ordinary.emissiveIntensity).toBe(.4);
		motion.update(Math.PI / 2);
		expect(glow.emissiveIntensity).toBeCloseTo(2.2);
	});

	it("preserves the Blender shrine pivot and nested armillary center in the shipped GLB", async () => {
		const bytes = await readFile(new URL("../public/arenas/cosmic-island.glb", import.meta.url));
		const asset = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), "");
		const nodes: T.Object3D[] = [];
		asset.scene.traverse(node => { if (node.userData.gyreMotion) nodes.push(node); });
		const shrine = nodes.find(node => node.userData.gyreMotion.bob === .35)!;
		expect(shrine).toBeDefined();
		asset.scene.updateMatrixWorld(true);
		expect(shrine.getWorldPosition(new T.Vector3()).toArray()).toEqual([-31, -4, -9]);
		const armillary = shrine.children.find(node => node.userData.gyreMotion?.spin === -.12)!;
		expect(armillary).toBeDefined();
		const motion = createCosmicMotion(asset.scene);
		motion.update(10); asset.scene.updateMatrixWorld(true);
		const position = shrine.getWorldPosition(new T.Vector3());
		expect(position.x).toBeCloseTo(-31);
		expect(position.y).toBeCloseTo(-4.21415);
		expect(position.z).toBeCloseTo(-9);
		const center = armillary.getWorldPosition(new T.Vector3());
		expect(center.x).toBeCloseTo(-31);
		expect(center.y).toBeCloseTo(2.78585);
		expect(center.z).toBeCloseTo(-9);
		const glows = new Set<T.MeshStandardMaterial>();
		asset.scene.traverse(node => {
			if (node instanceof T.Mesh && node.material.userData.gyrePulse) glows.add(node.material);
		});
		expect(glows.size).toBeGreaterThan(0);
		for (const material of glows) expect(material.emissiveIntensity).toBeGreaterThan(0);
	});
});
