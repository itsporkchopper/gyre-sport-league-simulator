import * as T from "three";
import { isSharedTexture } from "./textures";

/** Shared baked court maps outlive a viewer; imported arena resources do not. */
export function disposeObject(root: T.Object3D) {
	const geometries = new Set<T.BufferGeometry>(), materials = new Set<T.Material>(), textures = new Set<T.Texture>();
	root.traverse(node => {
		if (node instanceof T.InstancedMesh) node.dispose();
		const mesh = node as T.Mesh;
		if (mesh.geometry) geometries.add(mesh.geometry);
		if (mesh.material) for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) materials.add(material);
	});
	for (const material of materials) {
		for (const value of Object.values(material)) if (value instanceof T.Texture && !isSharedTexture(value)) textures.add(value);
		material.dispose();
	}
	for (const geometry of geometries) geometry.dispose();
	for (const texture of textures) texture.dispose();
}
