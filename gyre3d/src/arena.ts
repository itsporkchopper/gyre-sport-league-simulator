/** The engine describes meters and bearings; this builds their visible stadium. */
import * as T from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import * as G from "../../src/geometry/constants";

export const palette = { home: 0xef876f, away: 0x83c9e0, chalk: 0xe9eee9, brass: 0xdfbd75 };
export const material = (color: T.ColorRepresentation, extra: T.MeshStandardMaterialParameters = {}) => new T.MeshStandardMaterial({ color, roughness: 0.8, ...extra });
export function mesh(geometry: T.BufferGeometry, mat: T.Material, parent: T.Object3D, pos: [number, number, number] = [0, 0, 0]) {
	const node = new T.Mesh(geometry, mat); node.position.set(...pos); node.castShadow = true; node.receiveShadow = true; parent.add(node); return node;
}
export function floorRing(parent: T.Object3D, inner: number, outer: number, mat: T.Material, y = 0.015, start = 0, length = Math.PI * 2) {
	const node = mesh(new T.RingGeometry(inner, outer, 160, 1, start, length), mat, parent, [0, y, 0]);
	node.rotation.x = -Math.PI / 2; node.castShadow = false; return node;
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
export function createArena(scene: T.Scene) {
	const arena = new T.Group(); scene.add(arena);
	const chalk = material(palette.chalk), dark = material(0x162f38), brass = material(palette.brass, { metalness: 0.45, roughness: 0.4 });
	mesh(new T.CylinderGeometry(26.5, 27, 0.8, 160), dark, arena, [0, -0.48, 0]);
	mesh(new T.CylinderGeometry(G.PITCH_RADIUS_M, G.PITCH_RADIUS_M, 0.12, 160), material(0x29515a), arena, [0, -0.065, 0]);
	for (let r = 3; r < 18; r += 3) floorRing(arena, r, r + 1.5, material(0x2b545c));
	floorRing(arena, 0, G.COLLAR_RADIUS_M, material(0x864d47), 0.024);
	// Crosshatching is confined to the forbidden Collar, not the playable Ring.
	for (let x = -1.2; x <= 1.2; x += 0.3) {
		const half = Math.sqrt(G.COLLAR_RADIUS_M ** 2 - x * x);
		const stripe = mesh(new T.PlaneGeometry(0.028, half * 2), material(0xc58776), arena, [x, 0.028, 0]); stripe.rotation.x = -Math.PI / 2;
	}
	for (const r of [G.COLLAR_RADIUS_M, G.RING_RADIUS_M, G.CINDER_RADIUS_M]) floorRing(arena, r - 0.04, r + 0.04, chalk, 0.032);
	for (let i = 0; i < 72; i++) floorRing(arena, G.VERGE_RADIUS_M - 0.04, G.VERGE_RADIUS_M + 0.04, chalk, 0.032, i * Math.PI / 36, Math.PI / 60);
	// Coping is continuous; gates are colored arcs, never holes in the wall.
	const wall = mesh(new T.CylinderGeometry(18.16, 18.16, G.COPING_HEIGHT_M, 160, 1, true), material(0x46636a, { side: T.DoubleSide }), arena, [0, G.COPING_HEIGHT_M / 2, 0]);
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
	// Stadium seating is instanced: thousands of seats share one draw call.
	for (let row = 0; row < 5; row++) {
		const r = 20 + row * 1.15;
		floorRing(arena, r - 0.7, r + 0.45, material(row % 2 ? 0x314650 : 0x3b5058), 0.2 + row * 0.65);
	}
	const seats = new T.InstancedMesh(new T.BoxGeometry(0.48, 0.35, 0.5), material(0x809297), 1000);
	const dummy = new T.Object3D(); let seat = 0;
	for (let row = 0; row < 5; row++) for (let i = 0; i < 200; i++) {
		const angle = i * Math.PI / 100;
		if (i % 25 < 3) continue;
		dummy.position.set(Math.sin(angle) * (20 + row * 1.15), 0.5 + row * 0.65, Math.cos(angle) * (20 + row * 1.15));
		dummy.rotation.y = angle; dummy.updateMatrix(); seats.setMatrixAt(seat, dummy.matrix);
		seats.setColorAt(seat, new T.Color([0x6c8187, 0x9b9d8c, 0x536d76, 0xc3a77b][(i * 7 + row) % 4]!)); seat++;
	}
	seats.count = seat; arena.add(seats);
	const backs = new T.InstancedMesh(new T.BoxGeometry(0.48, 0.46, 0.1), material(0x6c8187), seat);
	const crowd = new T.InstancedMesh(new T.CylinderGeometry(0.16, 0.20, 0.45, 6), material(0xffffff), seat);
	const heads = new T.InstancedMesh(new T.SphereGeometry(0.115, 6, 5), material(0xffffff), seat);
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
	for (let i = 0; i < 16; i++) {
		const angle = i * Math.PI / 8;
		const board = new T.Group(); board.position.set(Math.sin(angle) * 19.0, 1.0, Math.cos(angle) * 19.0); board.rotation.y = angle; arena.add(board);
		mesh(new T.BoxGeometry(5.8, 0.7, 0.15), material(0x102d3a), board);
		mesh(new T.PlaneGeometry(5.2, 0.65), new T.MeshBasicMaterial({ map: textTexture(i % 2 ? "THE CIRCULAR GAME" : "GYRE SPORT", i % 2 ? "#abc5ca" : "#e6d5a3", 52), transparent: true, side: T.DoubleSide }), board, [0, 0, -0.081]).rotation.y = Math.PI;
	}
	for (const x of [-27, 27]) for (const z of [-22]) {
		mesh(new T.CylinderGeometry(0.12, 0.22, 13, 8), dark, arena, [x, 6.5, z]);
		const lights = mesh(new T.BoxGeometry(3, 0.6, 0.5), material(0xffffe8, { emissive: 0xffffdc, emissiveIntensity: 2 }), arena, [x, 13, z]);
		lights.rotation.y = x > 0 ? -0.8 : 0.8;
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
	return { keep, guide, cone, haloLit };
}
