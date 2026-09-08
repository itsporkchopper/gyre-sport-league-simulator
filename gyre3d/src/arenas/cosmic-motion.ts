import * as T from "three";

type Motion = { spin?: number; bob?: number; frequency?: number; phase?: number };
type Pulse = { amplitude: number; frequency: number; phase: number };

/** Authored GLB extras drive decoration, using absolute time to avoid replay drift. */
export function createCosmicMotion(root: T.Object3D) {
	const moving: { node: T.Object3D; position: T.Vector3; rotation: T.Quaternion; motion: Motion }[] = [];
	const glowing = new Map<T.MeshStandardMaterial, { base: number; pulse: Pulse }>();
	root.traverse(node => {
		if (node.userData.gyreMotion) moving.push({ node, position: node.position.clone(), rotation: node.quaternion.clone(), motion: node.userData.gyreMotion });
		if (!(node instanceof T.Mesh)) return;
		for (const material of Array.isArray(node.material) ? node.material : [node.material]) {
			if (material instanceof T.MeshStandardMaterial && material.userData.gyrePulse && !glowing.has(material)) {
				glowing.set(material, { base: material.emissiveIntensity, pulse: material.userData.gyrePulse });
			}
		}
	});
	const up = new T.Vector3(0, 1, 0), spin = new T.Quaternion();
	return {
		update(elapsedSec: number, reducedMotion = false) {
			const time = reducedMotion ? 0 : elapsedSec;
			for (const { node, position, rotation, motion } of moving) {
				const phase = motion.phase ?? 0;
				node.position.copy(position);
				node.position.y += (motion.bob ?? 0) * (Math.sin(time * (motion.frequency ?? 1) + phase) - Math.sin(phase));
				spin.setFromAxisAngle(up, time * (motion.spin ?? 0));
				node.quaternion.copy(rotation).multiply(spin);
			}
			for (const [material, { base, pulse }] of glowing) {
				material.emissiveIntensity = reducedMotion ? base : base * (1 + pulse.amplitude * Math.sin(time * pulse.frequency + pulse.phase));
			}
		},
	};
}
