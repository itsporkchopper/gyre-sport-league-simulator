import * as T from "three";
import { disposeObject } from "../render/dispose";
import { createCosmicMotion } from "./cosmic-motion";

/** The Blender shell is separate from all authoritative match geometry. */
export function loadCosmicIsland(parent: T.Group) {
	let disposed = false;
	let motion: ReturnType<typeof createCosmicMotion> | undefined;
	const preference = window.matchMedia("(prefers-reduced-motion: reduce)");
	const ready = (async () => {
		const [{ GLTFLoader }, { MeshoptDecoder }] = await Promise.all([
			import("three/addons/loaders/GLTFLoader.js"), import("three/addons/libs/meshopt_decoder.module.js"),
		]);
		if (disposed) return;
		const gltf = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(`${import.meta.env.BASE_URL}arenas/cosmic-island.glb`);
		if (disposed) { disposeObject(gltf.scene); return; }
		gltf.scene.name = "Cosmic Island | Blender environment";
		gltf.scene.traverse(node => {
			if (node instanceof T.Mesh) {
				// Below-court geology needs light but cannot shadow the athletes.
				node.castShadow = false; node.receiveShadow = true;
			}
		});
		parent.add(gltf.scene);
		motion = createCosmicMotion(gltf.scene);
	})();
	return {
		ready,
		update(elapsedSec: number) { if (!disposed) motion?.update(elapsedSec, preference.matches); },
		dispose() { disposed = true; motion = undefined; },
	};
}

/** A complete spherical sky, so every match camera can orbit the actual map. */
export function createCosmos() {
	const root = new T.Group(); root.name = "Cosmic sky";
	const sky = new T.Mesh(new T.SphereGeometry(130, 40, 24), new T.ShaderMaterial({
		side: T.BackSide, depthWrite: false, fog: false,
		vertexShader: `varying vec3 direction;
			void main() { direction = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
		fragmentShader: `varying vec3 direction;
			float hash(vec3 p) { return fract(sin(dot(p, vec3(127.1,311.7,74.7))) * 43758.5453); }
			float noise3(vec3 p) {
				vec3 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
				return mix(mix(mix(hash(i),hash(i+vec3(1,0,0)),f.x),mix(hash(i+vec3(0,1,0)),hash(i+vec3(1,1,0)),f.x),f.y),
				mix(mix(hash(i+vec3(0,0,1)),hash(i+vec3(1,0,1)),f.x),mix(hash(i+vec3(0,1,1)),hash(i+vec3(1,1,1)),f.x),f.y),f.z);
			}
			void main() {
				vec3 p=normalize(direction)*vec3(3.0,5.0,3.0)+vec3(12.0,3.0,7.0);
				float cloud=0.0, amplitude=0.5;
				for(int i=0;i<5;i++){cloud+=noise3(p)*amplitude;p=p*2.03+3.1;amplitude*=0.5;}
				vec3 color=mix(vec3(.002,.005,.016),vec3(.055,.016,.105),smoothstep(.35,.68,cloud));
				color=mix(color,vec3(.12,.065,.17),smoothstep(.65,.85,cloud));
				gl_FragColor=vec4(color,1.0);
				#include <tonemapping_fragment>
				#include <colorspace_fragment>
			}`,
	}));
	sky.renderOrder = -2; root.add(sky);
	const positions = new Float32Array(2200 * 3);
	let seed = 714;
	const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
	for (let i = 0; i < 2200; i++) {
		const y = random() * 2 - 1, angle = random() * Math.PI * 2, r = Math.sqrt(1 - y * y);
		positions.set([Math.cos(angle) * r * 118, y * 118, Math.sin(angle) * r * 118], i * 3);
	}
	const stars = new T.BufferGeometry(); stars.setAttribute("position", new T.BufferAttribute(positions, 3));
	root.add(new T.Points(stars, new T.PointsMaterial({ color: 0xc5d9ff, size: .18, transparent: true, opacity: .85, depthWrite: false, fog: false })));
	const planet = new T.Mesh(new T.SphereGeometry(9, 48, 32), new T.MeshStandardMaterial({ color: 0x294568, roughness: .94 }));
	planet.position.set(-58, 32, -55); root.add(planet);
	const moon = new T.Mesh(new T.SphereGeometry(2.2, 24, 16), new T.MeshStandardMaterial({ color: 0x64727f, roughness: 1 }));
	moon.position.set(-43, 29, -62); root.add(moon);
	return root;
}
