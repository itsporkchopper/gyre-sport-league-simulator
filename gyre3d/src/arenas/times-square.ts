import * as T from "three";
import { disposeObject } from "../render/dispose";

/** Authored city scenery; the live arena owns the court and scoring apparatus. */
export function loadTimesSquare(parent: T.Group) {
	let disposed = false;
	const ready = (async () => {
		const [{ GLTFLoader }, { MeshoptDecoder }] = await Promise.all([
			import("three/addons/loaders/GLTFLoader.js"), import("three/addons/libs/meshopt_decoder.module.js"),
		]);
		if (disposed) return;
		const gltf = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(`${import.meta.env.BASE_URL}arenas/times-square.glb`);
		if (disposed) { disposeObject(gltf.scene); return; }
		gltf.scene.name = "Times Square | Blender environment";
		gltf.scene.traverse(node => {
			if (node instanceof T.Mesh) {
				node.castShadow = false; node.receiveShadow = true;
			}
		});
		parent.add(gltf.scene);
	})();
	return { ready, dispose() { disposed = true; } };
}
