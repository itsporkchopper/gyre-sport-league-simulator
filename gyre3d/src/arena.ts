/** The engine describes meters and bearings; this builds their visible stadium. */
import * as T from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import * as G from "../../src/geometry/constants";
import { brushedMetal, concreteRoughness, courtBump, courtDecal, courtRoughness, glowSprite, ribbonStrip } from "./render/textures";
import type { ArenaId } from "./arenas/catalog";
import { loadCosmicIsland } from "./arenas/cosmic-island";
import { loadTimesSquare } from "./arenas/times-square";

/** Fixtures of the building. Club colors are not here: a shirt belongs to a club, not to a side -- see `kit.ts`. */
export const palette = { chalk: 0xe9eee9, brass: 0xdfbd75 };
export const material = (color: T.ColorRepresentation, extra: T.MeshStandardMaterialParameters = {}) => new T.MeshStandardMaterial({ color, roughness: 0.8, envMapIntensity: 0.7, ...extra });
export function mesh(geometry: T.BufferGeometry, mat: T.Material, parent: T.Object3D, pos: [number, number, number] = [0, 0, 0]) {
	const node = new T.Mesh(geometry, mat); node.position.set(...pos); node.castShadow = true; node.receiveShadow = true; parent.add(node); return node;
}
export function floorRing(parent: T.Object3D, inner: number, outer: number, mat: T.Material, y = 0.015, start = 0, length = Math.PI * 2) {
	const node = mesh(new T.RingGeometry(inner, outer, 160, 1, start, length), mat, parent, [0, y, 0]);
	node.rotation.x = -Math.PI / 2; node.castShadow = false; return node;
}
/**
 * Several flat rings in one material as one mesh. The court's markings were a mesh
 * apiece -- the Verge alone is seventy-two dashes -- and every one of them was a
 * draw call in the camera pass, a matrix and a set of uniforms, for paint that never
 * moves. Each ring is laid flat at its own height and they are merged where they lie.
 */
export function floorRings(parent: T.Object3D, rings: readonly { inner: number; outer: number; y?: number; start?: number; length?: number }[], mat: T.Material) {
	const pieces = rings.map(({ inner, outer, y = 0.015, start = 0, length = Math.PI * 2 }) =>
		new T.RingGeometry(inner, outer, 160, 1, start, length).rotateX(-Math.PI / 2).translate(0, y, 0));
	const merged = mergeGeometries(pieces)!;
	for (const piece of pieces) piece.dispose();
	const node = mesh(merged, mat, parent); node.castShadow = false; return node;
}
export function textTexture(text: string, color: string, size = 128) {
	const canvas = document.createElement("canvas"); canvas.width = 512; canvas.height = 256;
	const ctx = canvas.getContext("2d")!;
	ctx.fillStyle = color; ctx.font = `600 ${size}px "Avenir Next", sans-serif`; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText(text, 256, 128);
	const texture = new T.CanvasTexture(canvas); texture.colorSpace = T.SRGBColorSpace; return texture;
}
export function label(text: string, color = "#e9eee9", width = 2) {
	const sprite = new T.Sprite(new T.SpriteMaterial({ map: textTexture(text, color), depthTest: false }));
	sprite.scale.set(width, width / 2, 1); return sprite;
}
/**
 * A bowl of three thousand people who never move reads as a model of a crowd
 * rather than as a crowd: every seat is full and nothing in the building is
 * alive. Breathing is the smallest motion that says otherwise, and it is the
 * one motion a seated spectator always has. It cannot be posed on the CPU --
 * rewriting three thousand instance matrices a frame would spend on the crowd
 * alone more than the instanced bowl was built to save -- so the breath is a
 * vertex shader: one shared clock uniform, and each spectator's rate and phase
 * hashed out of their own seat position, which the instance matrix already
 * carries. A torso and its head hash the same seed, so the head rides the chest
 * instead of drifting off it, and a clock that never advances is byte-identical
 * to no breath at all.
 */
export function installBreath(mat: T.Material, clock: { value: number }, swell: number) {
	mat.onBeforeCompile = shader => {
		shader.uniforms.crowdClock = clock;
		shader.uniforms.crowdSwell = { value: swell };
		shader.vertexShader = `uniform float crowdClock;\nuniform float crowdSwell;\n${shader.vertexShader}`.replace("#include <begin_vertex>", `#include <begin_vertex>
		#ifdef USE_INSTANCING
			// The seat is the seed: fixed for the night, and shared by the two meshes
			// that make up one spectator, which is what keeps a head on its shoulders.
			float seed = fract(sin(dot(instanceMatrix[3].xz, vec2(12.9898, 78.233))) * 43758.5453);
			// Ten to fifteen breaths a minute, and no two neighbours on the same one:
			// a bowl breathing in step is a worse artefact than a bowl not breathing.
			float breath = sin(crowdClock * (1.02 + seed * 0.58) + seed * 6.283185);
			// The chest fills and the whole body rises with it. The head takes only the
			// rise -- a skull that swelled with the ribs would read as a balloon.
			transformed.y += breath * 0.016;
			transformed.xz *= 1.0 + breath * crowdSwell;
		#endif`);
	};
}
/**
 * How much venue to build. `lean` is not a lower-quality version of the same
 * arena -- it is a smaller one: no upper tier, no roof, no fascia board. It
 * exists because the same capability probe that picks the render tier also
 * decides this, and a machine rasterising in software pays for every square
 * metre of bowl in fill rate, whether or not any post-processing is running.
 */
export type ArenaDetail = "full" | "lean";
/**
 * What the floor is dressed for. A regular-season court is the absence of a
 * decal rather than a decal that paints nothing, so `regular` adds no mesh at
 * all and the venue is byte-identical to the one that existed before there was
 * a postseason to dress for.
 */
export type CourtOccasion = "regular" | "playoffs" | "finals";

export function createArena(scene: T.Scene, detail: ArenaDetail = "full", arenaId: ArenaId = "foundry") {
	const full = detail === "full";
	const cosmic = arenaId === "cosmic-island";
	const city = arenaId === "times-square";
	const outdoor = cosmic || city;
	const arena = new T.Group(); arena.name = arenaId; scene.add(arena);
	// Matte, and deliberately a shade under paper white: a lit white line seen
	// square-on from the skycam was clearing the bloom threshold and reading as
	// neon tube rather than as chalk.
	const chalk = material(0xdfe6de, { roughness: 0.86 });
	const dark = material(0x162f38, { roughnessMap: concreteRoughness(), roughness: 0.9 });
	// Brushed rather than polished: the Keep is worked metal, and an anisotropic
	// sweep is what makes its rotation legible when the shell has no other marks.
	// Not a mirror finish: a fully metallic surface takes all of its colour from
	// the environment, and this venue's environment is dark, so a metalness near
	// one turned the Keep into a grey drum. Two thirds metal keeps the alloy warm.
	const brass = material(palette.brass, { metalness: 0.66, roughness: 0.36, roughnessMap: brushedMetal(), envMapIntensity: 2.1 });
	if (!outdoor) mesh(new T.CylinderGeometry(26.5, 27, 0.8, 160), dark, arena, [0, -0.48, 0]);
	// A sealed sports floor is neither matte nor a mirror: a low base roughness
	// broken up by the baked grain gives it the broad, travelling sheen.
	mesh(new T.CylinderGeometry(G.PITCH_RADIUS_M, G.PITCH_RADIUS_M, 0.12, 160), material(city ? 0x203c50 : cosmic ? 0x505965 : 0x29515a, {
		roughness: 0.5, roughnessMap: courtRoughness(), bumpMap: courtBump(), bumpScale: 0.06, envMapIntensity: 0.9,
	}), arena, [0, -0.065, 0]);
	if (!outdoor) floorRings(arena, [3, 6, 9, 12, 15].map(r => ({ inner: r, outer: r + 1.5 })), material(0x2b545c, { roughness: 0.52, roughnessMap: courtRoughness(), envMapIntensity: 0.9 }));
	floorRing(arena, 0, G.COLLAR_RADIUS_M, material(0x864d47), 0.024);
	// Crosshatching is confined to the forbidden Collar, not the playable Ring.
	const stripes: T.BufferGeometry[] = [];
	for (let x = -1.2; x <= 1.2; x += 0.3) {
		const half = Math.sqrt(G.COLLAR_RADIUS_M ** 2 - x * x);
		stripes.push(new T.PlaneGeometry(0.028, half * 2).rotateX(-Math.PI / 2).translate(x, 0.028, 0));
	}
	mesh(mergeGeometries(stripes)!, material(0xc58776), arena).castShadow = false;
	for (const stripe of stripes) stripe.dispose();
	// The chalk is one mesh: the three circles and the seventy-two dashes of the Verge.
	floorRings(arena, [
		...[G.COLLAR_RADIUS_M, G.RING_RADIUS_M, G.CINDER_RADIUS_M].map(r => ({ inner: r - 0.04, outer: r + 0.04, y: 0.032 })),
		...Array.from({ length: 72 }, (_, i) => ({ inner: G.VERGE_RADIUS_M - 0.04, outer: G.VERGE_RADIUS_M + 0.04, y: 0.032, start: i * Math.PI / 36, length: Math.PI / 60 })),
	], chalk);
	// Coping is continuous; gates are colored arcs, never holes in the wall.
	const wall = mesh(new T.CylinderGeometry(18.16, 18.16, G.COPING_HEIGHT_M, 160, 1, true), material(outdoor ? 0x274361 : 0x46636a, { side: T.DoubleSide }), arena, [0, G.COPING_HEIGHT_M / 2, 0]);
	wall.castShadow = false;
	floorRing(arena, 18, 18.32, brass, G.COPING_HEIGHT_M);
	for (const bearing of [0, Math.PI]) {
		floorRing(arena, 17.55, 18.32, material(0xe2bc65), 0.04, bearing + Math.PI / 2 - G.GATE_ARC_M / 36, G.GATE_ARC_M / 18);
		mesh(new T.CylinderGeometry(18.14, 18.14, 0.22, 20, 1, true, bearing - G.GATE_ARC_M / 36, G.GATE_ARC_M / 18), material(0xe2bc65, { side: T.DoubleSide }), arena, [0, 0.68, 0]);
	}
	for (let i = 1; i <= 12; i++) {
		const angle = i * Math.PI / 6;
		const sign = mesh(new T.PlaneGeometry(1.4, 0.7), new T.MeshBasicMaterial({ map: textTexture(String(i), "#cad9d7", 180), transparent: true }), arena, [Math.sin(angle) * 17.5, 0.045, -Math.cos(angle) * 17.5]);
		sign.rotation.set(-Math.PI / 2, 0, -angle);
	}
	let updateVenue = (_elapsedSec: number) => {};
	const cosmicScenery = cosmic ? loadCosmicIsland(arena) : null;
	const scenery = cosmicScenery ?? (city ? loadTimesSquare(arena) : null);
	if (outdoor) {
		// Close the narrow gap between the live coping and the Blender promenade.
		floorRing(arena, 18.32, 18.86, material(0x293e57), 0);
		const panels = new T.InstancedMesh(new T.BoxGeometry(.86, .86, .42), material(0x274361, { roughness: .58 }), 128);
		const place = new T.Object3D();
		for (let i = 0; i < 128; i++) {
			const angle = i * Math.PI * 2 / 128;
			place.position.set(Math.sin(angle) * 18.4, .44, Math.cos(angle) * 18.4);
			place.rotation.y = angle; place.updateMatrix(); panels.setMatrixAt(i, place.matrix);
		}
		panels.receiveShadow = true; arena.add(panels);
	} else {
	// Two tiers, not one. A single five-row ring left the top two thirds of every
	// wide shot as empty background; a venue that continues upward past the frame
	// edge is most of the difference between a model and a televised arena. The
	// upper tier steps back over a concourse gap and rakes harder, as real bowls do.
	const TIERS = [
		{ rows: 7, radius: 20, step: 1.15, rise: 0.65, base: 0.2 },
		...(full ? [{ rows: 9, radius: 29.4, step: 1.35, rise: 0.92, base: 8.4 }] : []),
	];
	// Two materials, so two meshes: the alternating rows are one ring each of them.
	const riser = (odd: boolean) => material(odd ? 0x2b3f49 : 0x354a53, { roughnessMap: concreteRoughness(), roughness: 0.94 });
	for (const odd of [false, true]) floorRings(arena, TIERS.flatMap(tier => Array.from({ length: tier.rows }, (_, row) => row).filter(row => (row % 2 === 1) === odd).map(row => {
		const r = tier.radius + row * tier.step;
		return { inner: r - tier.step + 0.45, outer: r + 0.45, y: tier.base + row * tier.rise };
	})), riser(odd));
	// Stadium seating is instanced: thousands of seats share one draw call.
	const seatCapacity = TIERS.reduce((total, tier) => total + tier.rows * 240, 0);
	const seats = new T.InstancedMesh(new T.BoxGeometry(0.48, 0.35, 0.5), material(0x809297, { roughness: 0.85 }), seatCapacity);
	const dummy = new T.Object3D(); let seat = 0;
	for (const tier of TIERS) for (let row = 0; row < tier.rows; row++) {
		// Denser seats on the wider ring, so both tiers read at the same pitch.
		const count = tier.radius > 25 ? 240 : 200;
		for (let i = 0; i < count; i++) {
			const angle = i * Math.PI * 2 / count;
			// Vomitories: four gaps per ring where the stairs come up.
			if (i % (count / 4) < 3) continue;
			const r = tier.radius + row * tier.step;
			dummy.position.set(Math.sin(angle) * r, tier.base + 0.3 + row * tier.rise, Math.cos(angle) * r);
			dummy.rotation.y = angle; dummy.updateMatrix(); seats.setMatrixAt(seat, dummy.matrix);
			seats.setColorAt(seat, new T.Color([0x6c8187, 0x9b9d8c, 0x536d76, 0xc3a77b][(i * 7 + row) % 4]!)); seat++;
		}
	}
	seats.count = seat; arena.add(seats);
	const backs = new T.InstancedMesh(new T.BoxGeometry(0.48, 0.46, 0.1), material(0x6c8187), seat);
	// Torsos and heads breathe; the seat backs behind them do not. Both spectator
	// materials read one clock, so the bowl advances with a single assignment.
	const crowdClock = { value: 0 };
	const torsoMaterial = material(0xffffff), headMaterial = material(0xffffff);
	installBreath(torsoMaterial, crowdClock, 0.026);
	installBreath(headMaterial, crowdClock, 0);
	const crowd = new T.InstancedMesh(new T.CylinderGeometry(0.16, 0.20, 0.45, 6), torsoMaterial, seat);
	const heads = new T.InstancedMesh(new T.SphereGeometry(0.115, 6, 5), headMaterial, seat);
	const seatMatrix = new T.Matrix4(); let person = 0;
	for (let i = 0; i < seat; i++) {
		seats.getMatrixAt(i, seatMatrix); seatMatrix.decompose(dummy.position, dummy.quaternion, dummy.scale);
		const angle = Math.atan2(dummy.position.x, dummy.position.z);
		dummy.position.y += 0.29; dummy.position.x += Math.sin(angle) * 0.23; dummy.position.z += Math.cos(angle) * 0.23;
		dummy.updateMatrix(); backs.setMatrixAt(i, dummy.matrix);
		if (i % 13 === 0) continue;
		dummy.position.x -= Math.sin(angle) * 0.22; dummy.position.z -= Math.cos(angle) * 0.22; dummy.position.y += 0.01;
		dummy.rotation.z = Math.sin(i * 19) * 0.14; dummy.updateMatrix(); crowd.setMatrixAt(person, dummy.matrix);
		crowd.setColorAt(person, new T.Color([0x9c6456, 0x376777, 0xc3bda6, 0x243d50, 0x7e8a81, 0xc28e67][i * 7 % 6]!));
		dummy.position.y += 0.34; dummy.updateMatrix(); heads.setMatrixAt(person, dummy.matrix);
		heads.setColorAt(person, new T.Color([0xbb8f6b, 0x815e47, 0xdbb697, 0xa57555][i % 4]!)); person++;
	}
	crowd.count = person; heads.count = person; arena.add(backs, crowd, heads);
	// Venue signage is baked locally; the broadcast needs no remote image assets.
	for (const z of [-13, 13]) {
		const sign = mesh(new T.PlaneGeometry(8, 1.5), new T.MeshBasicMaterial({ map: textTexture("THE FOUNDRY", "#91afaf", 54), transparent: true, depthWrite: false }), arena, [0, 0.047, z]);
		sign.rotation.set(-Math.PI / 2, 0, z > 0 ? 0 : Math.PI);
	}
	// Sixteen separate flat placards became one continuous LED ribbon around the
	// coping. It is a single emissive cylinder scrolled by texture offset, so the
	// animation costs nothing per frame, and the bloom pass turns the emission
	// into the spill that a lit board actually throws onto the floor beside it.
	function ledBoard(messages: readonly string[], radius: number, height: number, y: number, intensity: number) {
		const texture = ribbonStrip(messages).clone();
		texture.needsUpdate = true;
		// A cylinder drawn back-side shows its inner face, and the inner face runs
		// the UVs the other way, so unmirrored art comes out reading backwards.
		// A negative horizontal repeat flips it without a second copy of the canvas.
		// The count itself keeps the letters undistorted: the strip is sixteen to
		// one, so one wrap must span sixteen board heights of circumference.
		const repeat = Math.max(1, Math.round(2 * Math.PI * radius / (height * 16)));
		texture.repeat.set(-repeat, 1);
		const board = mesh(new T.CylinderGeometry(radius, radius, height, 160, 1, true), new T.MeshStandardMaterial({
			map: texture, emissiveMap: texture, emissive: 0xffffff, emissiveIntensity: intensity,
			roughness: 0.42, metalness: 0, side: T.BackSide, toneMapped: true,
		}), arena, [0, y, 0]);
		board.castShadow = false;
		return texture;
	}
	const ribbonTexture = ledBoard(["GYRE SPORT", "THE CIRCULAR GAME", "THE FOUNDRY", "SEVEN A SIDE", "GYRE SPORT", "ONE KEEP  ONE TURN"], 19.02, 0.72, 1.02, 1.45);
	mesh(new T.CylinderGeometry(19.3, 19.3, 0.94, 96, 1, true), material(0x0d222c, { side: T.DoubleSide, roughness: 0.95 }), arena, [0, 1.0, 0]).castShadow = false;
	// Four pylons, one per corner, so the key and its shadow have a source in
	// frame from every angle the director can cut to.
	const lampGlow = new T.SpriteMaterial({ map: glowSprite(), color: 0xfff3d2, transparent: true, opacity: 0.34, blending: T.AdditiveBlending, depthWrite: false, fog: false, toneMapped: false });
	// Individual lamp cells, not one bright slab: bloom needs points to bloom from.
	// They are merged per bank all the same, so eight cells cost one draw, not eight.
	const cellGeometry = mergeGeometries(Array.from({ length: 8 }, (_, cell) => {
		const box = new T.BoxGeometry(0.9, 0.55, 0.12);
		box.translate((cell % 4 - 1.5) * 1.08, cell < 4 ? 0.34 : -0.34, 0);
		return box;
	}))!;
	const lampMaterial = material(0xfffdf0, { emissive: 0xffeec6, emissiveIntensity: 3.4, roughness: 0.3 });
	const housingMaterial = material(0x11242e, { roughness: 0.9 });
	for (const [x, z] of [[-27, -24], [27, -24], [-27, 24], [27, 24]] as const) {
		mesh(new T.CylinderGeometry(0.13, 0.26, 14, 10), dark, arena, [x, 7, z]);
		const bank = new T.Group();
		bank.position.set(x, 13.4, z); bank.lookAt(0, 3, 0); arena.add(bank);
		mesh(new T.BoxGeometry(4.6, 1.5, 0.35), housingMaterial, bank, [0, 0, 0.28]);
		mesh(cellGeometry, lampMaterial, bank).castShadow = false;
		const halo = new T.Sprite(lampGlow); halo.scale.setScalar(7.5); halo.position.copy(bank.position); arena.add(halo);
	}
	// Much dimmer and denser than the courtside ribbon. It rings the top of every
	// wide shot, so at the courtside board's brightness and letter size it pulled
	// the eye straight off the court and sat on the scorebug; it belongs in the
	// background of the frame, telling you the venue is lit, not reading as a headline.
	const fasciaTexture = full ? ledBoard(["THE FOUNDRY", "GYRE SPORT", "HARBOUR  v  NORTHGATE", "GYRE SPORT"], 28.1, 1.0, 6.6, 0.3) : null;
	// The facade, the fascia board and the roof are the upper venue: everything a
	// wide shot needs and a lean build cannot afford, gated together so the lean
	// arena is one coherent smaller bowl rather than a full one with holes in it.
	if (full) {
		// The facade closes the concourse gap between the two tiers. Without it the
		// bowl reads as two rings of seats floating one above the other. A first
		// pass punched lit slot windows into it, which at this distance read as
		// blank placards; the upper fascia board that real bowls carry there is both
		// truer and the thing a courtside frame most wants behind the players.
		mesh(new T.CylinderGeometry(28.2, 28.2, 4.5, 96, 1, true), material(0x16272e, { side: T.DoubleSide, roughness: 0.92 }), arena, [0, 6.2, 0]).castShadow = false;
		// A canopy over the upper tier. Without it a camera that tilts up leaves the
		// venue entirely and the shot ends in flat sky; the truss gives the frame a lid.
		// Its inner edge must stay outside the widest camera mount and below that
		// mount's sightline, or the roof sits between the main camera and the court --
		// which is exactly what a first pass at 33.5 m did.
		// The underside is not black: it catches the venue's own light from below,
		// and a faint emissive says so without another shadow-casting lamp.
		mesh(new T.CylinderGeometry(54, 41, 5.2, 96, 1, true), material(0x22383f, { side: T.DoubleSide, roughness: 0.95, emissive: 0x16303a, emissiveIntensity: 0.55 }), arena, [0, 21.6, 0]).castShadow = false;
		// The whole truss -- two hoops and twenty-four radial struts -- is one mesh.
		// It never moves and shares one material, so twenty-six draws would be waste.
		const steel = material(0x1b2f39, { metalness: 0.5, roughness: 0.55 });
		const trussParts: T.BufferGeometry[] = [];
		const place = new T.Object3D();
		for (const [radius, y] of [[41, 19.1], [54, 24.1]] as const) {
			const hoop = new T.TorusGeometry(radius, 0.26, 6, 96);
			hoop.rotateX(Math.PI / 2); hoop.translate(0, y, 0); trussParts.push(hoop);
		}
		for (let i = 0; i < 24; i++) {
			const angle = i * Math.PI / 12;
			place.position.set(Math.sin(angle) * 47.5, 21.6, Math.cos(angle) * 47.5);
			place.rotation.set(-0.367, angle, 0); place.updateMatrix();
			trussParts.push(new T.BoxGeometry(0.34, 0.34, 14).applyMatrix4(place.matrix));
		}
		const truss = mergeGeometries(trussParts);
		for (const part of trussParts) part.dispose();
		if (truss) mesh(truss, steel, arena).castShadow = false;
	}
	updateVenue = elapsedSec => {
		ribbonTexture.offset.x = (elapsedSec / 80) % 1;
		if (fasciaTexture) fasciaTexture.offset.x = 1 - (elapsedSec / 125) % 1;
		crowdClock.value = elapsedSec;
	};
	}
	// Postseason dress is hung on the arena, not built into it: the franchise plays
	// a whole season through one venue, and the occasion changes from fixture to
	// fixture while the building does not.
	let occasion: CourtOccasion = "regular";
	let decal: T.Mesh | null = null;
	function setOccasion(next: CourtOccasion) {
		if (next === occasion) return;
		occasion = next;
		if (decal) { arena.remove(decal); decal.geometry.dispose(); (decal.material as T.Material).dispose(); decal = null; }
		if (next === "regular") return;
		// Above the floor rings and below the chalk. The Collar, Ring, Cinder and
		// Verge lines are laws of the game; paint that covered them would be paint
		// that changed the court, and the depth test is what enforces that here.
		decal = mesh(new T.CircleGeometry(G.PITCH_RADIUS_M, 128), new T.MeshBasicMaterial({ map: courtDecal(next), transparent: true, depthWrite: false }), arena, [0, 0.026, 0]);
		decal.rotation.x = -Math.PI / 2; decal.castShadow = decal.receiveShadow = false;
	}
	const keep = new T.Group(); arena.add(keep);
	mesh(new T.CylinderGeometry(0.91, 0.95, 0.12, 64), dark, keep, [0, 0.06, 0]);
	// Shell panels leave real openings in the Window and Spout sectors.
	const bands = [[0.12, 0.3], [0.3, G.WINDOW_SILL_M], [G.WINDOW_SILL_M, G.WINDOW_SILL_M + G.WINDOW_HEIGHT_M], [1.8, G.KEEP_ROOF_HEIGHT_M]];
	for (const [bottom, top] of bands) for (let i = 0; i < 160; i++) {
		const a = (i + 0.5) / 160 * Math.PI * 2;
		const x = Math.sin(a) * G.KEEP_RADIUS_M, z = Math.cos(a) * G.KEEP_RADIUS_M;
		if (bottom === G.WINDOW_SILL_M && z < 0 && Math.abs(x) < G.WINDOW_WIDTH_M / 2) continue;
		if (bottom === 0.12 && z > 0 && Math.abs(x) < 0.15) continue;
		mesh(new T.CylinderGeometry(G.KEEP_RADIUS_M, G.KEEP_RADIUS_M, top! - bottom!, 1, 1, true, i / 160 * Math.PI * 2, Math.PI * 2 / 160), brass, keep, [0, (bottom! + top!) / 2, 0]);
	}
	mesh(new T.CylinderGeometry(0.8, 0.8, 0.06, 64), dark, keep, [0, 1.97, 0]);
	mesh(new T.BoxGeometry(0.45, 0.6, 0.01), material(0x080e13), keep, [0, 1.5, -0.47]);
	for (const x of [-0.245, 0.245]) mesh(new T.BoxGeometry(0.04, 0.64, 0.3), dark, keep, [x, 1.5, -0.66]);
	for (const y of [1.18, 1.82]) mesh(new T.BoxGeometry(0.53, 0.04, 0.3), dark, keep, [0, y, -0.66]);
	mesh(new T.BoxGeometry(0.30, 0.03, 0.4), dark, keep, [0, 0.035, 1.0]);
	for (const x of [-0.17, 0.17]) mesh(new T.BoxGeometry(0.04, 0.14, 0.4), brass, keep, [x, 0.09, 1]);
	const halo = mesh(new T.TorusGeometry(0.8, 0.025, 8, 80), material(0x34505a, { emissive: 0x3f8391, emissiveIntensity: 0.4 }), keep, [0, G.KEEP_HALO_HEIGHT_M - 0.025, 0]); halo.rotation.x = Math.PI / 2;
	const haloLit = mesh(new T.TorusGeometry(0.8, 0.026, 8, 30, Math.PI * 0.4), material(0xffffda, { emissive: 0xffe9a5, emissiveIntensity: 2 }), keep, [0, 2.175, 0]); haloLit.rotation.set(Math.PI / 2, 0, -Math.PI * 0.7);
	const guide = new T.Group(); arena.add(guide);
	const cone = floorRing(guide, 1.55, 11, new T.MeshBasicMaterial({ color: 0xf1d397, transparent: true, opacity: 0.12, depthWrite: false, side: T.DoubleSide }), 0.052, Math.PI / 2 - Math.PI / 6, Math.PI / 3);
	for (const [name, radius] of [["Cinder · 8 m", 8], ["Verge · 15 m", 15], ["Ring · 3 m", 3]] as const) {
		const tag = label(name, "#c7dedc", 2.9); tag.position.set(radius, 0.5, 0); guide.add(tag);
	}
	// Merge the shell's aperture panels so the rotating Keep costs a few draws,
	// rather than hundreds of separate draws in both camera and shadow passes.
	const panels = keep.children.filter((node): node is T.Mesh => node instanceof T.Mesh && node.material === brass);
	const geometries = panels.map(panel => { panel.updateMatrix(); return panel.geometry.clone().applyMatrix4(panel.matrix); });
	const shell = mergeGeometries(geometries);
	if (shell) {
		for (const panel of panels) { keep.remove(panel); panel.geometry.dispose(); }
		mesh(shell, brass, keep);
	}
	for (const geometry of geometries) geometry.dispose();
	// The building stands still. Three recomposes every object's matrices on every
	// render unless told otherwise, and the venue is a few hundred objects that never
	// move; only the Keep turns and the guide's cone turns with it. Anything hung on the
	// arena later -- the postseason decal, loaded scenery -- arrives with the default
	// and keeps it, so this freezes exactly what was built above and nothing else.
	arena.updateMatrixWorld(true);
	for (const child of arena.children) {
		if (child === keep || child === guide) continue;
		child.traverse(node => { node.matrixAutoUpdate = false; });
		child.matrixWorldAutoUpdate = false;
	}
	return {
		root: arena, keep, guide, cone, haloLit, setOccasion,
		ready: scenery?.ready ?? Promise.resolve(),
		dispose() { scenery?.dispose(); },
		/** Presentation-only motion. Reads no engine state and writes none back. */
		update(elapsedSec: number) {
			// One full pass of the strip every eighty seconds: readable, never a
			// distraction, and slow enough that a paused frame looks composed.
			// The Halo's lit sector is not decoration -- it reads against the Window --
			// so nothing here touches it. Only the boards move.
			updateVenue(elapsedSec);
			cosmicScenery?.update(elapsedSec);
			// The fascia runs the other way: two boards scrolling in step would read
			// as one long strip wrapped twice rather than as two separate rings.
			// The crowd's own breath, driven off the same clock and posed on the GPU.
		},
	};
}
