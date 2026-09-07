/**
 * Lighting and surroundings. Before this the scene was a flat background colour,
 * a hemisphere light and two directionals: metals had nothing to reflect, so the
 * brass Keep read as tan plastic, and above the seating bowl the frame ended in
 * an empty slab of background wherever a camera looked up.
 *
 * Three things fix that, and all three have to be generated rather than
 * downloaded, because the broadcast may not touch the network:
 *
 * - a gradient sky dome large enough that no shot can see past it;
 * - a procedural environment map, prefiltered through PMREM, built from the
 *   arena's own light sources so reflections agree with the key light;
 * - a light rig with a key, a cool fill, a warm rim and lamp flares that the
 *   bloom pass turns into the glow of a lit venue.
 */
import * as T from "three";
import { glowSprite } from "./textures";
import type { ArenaId } from "../arenas/catalog";
import { createCosmos } from "../arenas/cosmic-island";
import { disposeObject } from "./dispose";

/** Dusk above the roofline, warm sodium haze at the horizon behind the stands. */
const SKY_ZENITH = new T.Color(0x0a1a25);
const SKY_HORIZON = new T.Color(0x1d3a47);
const SKY_GLOW = new T.Color(0x3d5b60);

const SkyShader = {
	uniforms: {
		uZenith: { value: SKY_ZENITH },
		uHorizon: { value: SKY_HORIZON },
		uGlow: { value: SKY_GLOW },
	},
	vertexShader: /* glsl */`
		varying vec3 vWorld;
		void main() {
			vWorld = ( modelMatrix * vec4( position, 1.0 ) ).xyz;
			gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
		}
	`,
	fragmentShader: /* glsl */`
		uniform vec3 uZenith, uHorizon, uGlow;
		varying vec3 vWorld;
		void main() {
			float height = clamp( normalize( vWorld ).y * 0.5 + 0.5, 0.0, 1.0 );
			// Two stops: a tight sodium band lifting off the roofline, then the long
			// fall to the zenith. One linear ramp reads as a gradient, not as a sky.
			vec3 color = mix( uHorizon, uGlow, smoothstep( 0.5, 0.56, height ) );
			color = mix( color, uZenith, smoothstep( 0.54, 0.92, height ) );
			gl_FragColor = vec4( color, 1.0 );
			#include <colorspace_fragment>
		}
	`,
};

/**
 * The scene PMREM prefilters into the environment map. It is not the arena: it
 * is the arena's *light*, modelled as the few emitters that actually matter --
 * the floodlight banks overhead, the warm bounce off the court, the dark bowl
 * that surrounds everything -- so a reflection in the brass points back at a
 * lamp that is really there.
 */
function lightProbeScene(city = false) {
	const scene = new T.Scene();
	const emit = (color: number, intensity: number) => new T.MeshBasicMaterial({ color: new T.Color(color).multiplyScalar(intensity), side: T.BackSide });
	const box = (material: T.Material, scale: [number, number, number], position: [number, number, number]) => {
		const node = new T.Mesh(new T.BoxGeometry(...scale), material);
		node.position.set(...position); scene.add(node); return node;
	};
	// The enclosing shell: dark, so nothing outside the venue leaks into a highlight.
	box(emit(city ? 0x142746 : 0x1a2f38, 0.55), city ? [240, 240, 280] : [80, 46, 80], city ? [0, 80, 0] : [0, 12, 0]);
	// Four overhead banks, matching the pylon ring the arena builds.
	const lamp = new T.MeshBasicMaterial({ color: new T.Color(0xfff2d8).multiplyScalar(9) });
	for (const [x, z] of [[-24, -24], [24, -24], [-24, 24], [24, 24]] as const) {
		const bank = new T.Mesh(new T.BoxGeometry(11, 0.6, 5), lamp);
		bank.position.set(x, 21, z); bank.lookAt(0, 0, 0); scene.add(bank);
	}
	// Warm bounce back up off the court, and the cool spill of the seating bowl.
	const floor = new T.Mesh(new T.CircleGeometry(19, 48), new T.MeshBasicMaterial({ color: new T.Color(0x3d6a72).multiplyScalar(1.35) }));
	floor.rotation.x = -Math.PI / 2; scene.add(floor);
	const bowl = new T.Mesh(new T.CylinderGeometry(30, 30, 9, 40, 1, true), new T.MeshBasicMaterial({ color: new T.Color(0x2a3f4a).multiplyScalar(0.9), side: T.BackSide }));
	bowl.position.y = 4; scene.add(bowl);
	if (city) {
		box(emit(0x7351ff, .9), [1, 35, 70], [-55, 25, 0]);
		box(emit(0x22d8ef, 1.1), [1, 35, 70], [55, 25, 0]);
		box(emit(0xfc4b79, .7), [30, 35, 1], [0, 25, -75]);
	}
	return scene;
}

export interface ArenaEnvironment {
	setArena(arena: ArenaId): void;
	/** Advance the lamp flares; they breathe very slightly so a still frame is not dead. */
	update(elapsedSec: number): void;
	/** Resize the key's shadow map when the render tier changes. */
	setShadowScale(size: number): void;
	dispose(): void;
}

export function installEnvironment(scene: T.Scene, renderer: T.WebGLRenderer): ArenaEnvironment {
	scene.background = null;
	scene.fog = new T.FogExp2(0x14262f, 0.0078);

	const sky = new T.Mesh(
		new T.SphereGeometry(150, 40, 24),
		new T.ShaderMaterial({ ...SkyShader, uniforms: T.UniformsUtils.clone(SkyShader.uniforms), side: T.BackSide, depthWrite: false, fog: false, toneMapped: false }),
	);
	sky.renderOrder = -1;
	scene.add(sky);

	const pmrem = new T.PMREMGenerator(renderer);
	pmrem.compileEquirectangularShader();
	const probe = lightProbeScene();
	const target = pmrem.fromScene(probe, 0.04);
	scene.environment = target.texture;
	scene.environmentIntensity = 1.05;
	probe.traverse(node => {
		const mesh = node as T.Mesh;
		mesh.geometry?.dispose();
		if (mesh.material) for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) material.dispose();
	});
	pmrem.dispose();

	// Ambient terms: a cool sky and a warm bounce off the court, quieter than
	// before because the environment map now carries most of the fill.
	scene.add(new T.HemisphereLight(0xcfe9ff, 0x53412c, 1.15));
	scene.add(new T.AmbientLight(0x24404d, 0.5));

	const key = new T.DirectionalLight(0xfff1dd, 3.1);
	key.position.set(-16, 34, 12);
	key.castShadow = true;
	Object.assign(key.shadow.camera, { left: -30, right: 30, top: 30, bottom: -30, near: 1, far: 100 });
	// `LightShadow.updateMatrices` recomputes the view matrix every frame but never
	// the projection, so an orthographic frustum assigned like this and left alone
	// keeps the camera's default ten-metre box: shadows exist near the Keep and
	// stop dead at a straight line across the court. This is the call that applies it.
	key.shadow.camera.updateProjectionMatrix();
	key.shadow.mapSize.set(2048, 2048);
	key.shadow.bias = -0.0004; key.shadow.normalBias = 0.022;
	// A soft edge is what separates a stadium shadow from a hard sun shadow.
	key.shadow.radius = 2.4;
	scene.add(key);

	const fill = new T.DirectionalLight(0xb9dcff, 1.25);
	fill.position.set(20, 22, -18);
	scene.add(fill);

	// The rim comes from behind and low, so the athletes carry a bright edge
	// against the dark bowl instead of dissolving into it on the far side.
	const rim = new T.DirectionalLight(0xffd9a8, 1.05);
	rim.position.set(6, 9, -30);
	scene.add(rim);

	// Lamp flares. These are the bloom pass's raw material: without them the
	// floodlights are bright boxes, with them the venue reads as lit.
	const flareMaterial = new T.SpriteMaterial({
		map: glowSprite(), color: 0xffeec4, transparent: true, opacity: 0.5,
		blending: T.AdditiveBlending, depthWrite: false, fog: false, toneMapped: false,
	});
	const flares: T.Sprite[] = [];
	for (const [x, z] of [[-27, -24], [27, -24], [-27, 24], [27, 24]] as const) {
		const flare = new T.Sprite(flareMaterial);
		flare.position.set(x * 0.94, 13.4, z * 0.94);
		flare.scale.setScalar(11);
		scene.add(flare); flares.push(flare);
	}

	let cosmos: T.Group | null = null;
	let cityTarget: T.WebGLRenderTarget | null = null;
	const billboardFill = new T.Group();
	for (const [color, x, z] of [[0xad68ff, -38, 0], [0x27d4ff, 38, -12], [0xfa597f, 0, -40]]) {
		const light = new T.PointLight(color, 900, 90, 2);
		light.position.set(x!, 16, z!); billboardFill.add(light);
	}
	billboardFill.visible = false; scene.add(billboardFill);
	return {
		setArena(arena: ArenaId) {
			const cosmic = arena === "cosmic-island";
			const city = arena === "times-square";
			if (city && !cityTarget) {
				const generator = new T.PMREMGenerator(renderer);
				const cityProbe = lightProbeScene(true);
				cityTarget = generator.fromScene(cityProbe, .04);
				disposeObject(cityProbe); generator.dispose();
			}
			scene.environment = city && cityTarget ? cityTarget.texture : target.texture;
			billboardFill.visible = city;
			if (cosmic && !cosmos) { cosmos = createCosmos(); scene.add(cosmos); }
			if (cosmos) cosmos.visible = cosmic;
			sky.visible = !cosmic;
			for (const flare of flares) flare.visible = !cosmic && !city;
			sky.scale.setScalar(city ? 3 : 1);
			sky.material.uniforms.uZenith!.value.set(city ? 0x06132f : SKY_ZENITH);
			sky.material.uniforms.uHorizon!.value.set(city ? 0x173659 : SKY_HORIZON);
			sky.material.uniforms.uGlow!.value.set(city ? 0x25517b : SKY_GLOW);
			scene.fog = cosmic ? null : new T.FogExp2(city ? 0x102340 : 0x14262f, city ? .0015 : .0078);
			key.intensity = city ? 2.3 : 3.1;
			fill.color.set(city ? 0x8edbff : cosmic ? 0x9db8ff : 0xb9dcff);
			rim.color.set(city ? 0xea92d7 : cosmic ? 0xc0a2ff : 0xffd9a8);
		},
		update(elapsedSec: number) {
			// Arc lamps are not perfectly steady; a fraction of a percent of drift,
			// at four beats that never line up, keeps a held frame alive.
			for (let i = 0; i < flares.length; i++) {
				const flare = flares[i]!;
				flare.scale.setScalar(11 + Math.sin(elapsedSec * (0.7 + i * 0.13) + i) * 0.35);
			}
		},
		setShadowScale(size: number) {
			if (key.shadow.mapSize.x === size) return;
			key.shadow.mapSize.set(size, size);
			// The allocated map is only resized on the next render if the old one is
			// released first; without this the setting is silently ignored.
			key.shadow.map?.dispose();
			key.shadow.map = null;
		},
		dispose() {
			cityTarget?.dispose(); scene.remove(billboardFill);
			if (cosmos) { scene.remove(cosmos); disposeObject(cosmos); }
			target.dispose();
			sky.geometry.dispose(); (sky.material as T.Material).dispose();
			flareMaterial.dispose();
		},
	};
}
