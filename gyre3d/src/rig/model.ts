import { RIG } from "./dimensions";
import * as T from "three";
import { material, mesh, palette, textTexture } from "../arena";
import { solvePose } from "./pose";
import type { Pose, PoseInput } from "./pose";

/** Production geometry, shared verbatim by the broadcast and Player Lab.
 *
 * The mesh used to take only joint positions, which meant the trunk could be
 * aimed but never twisted, and the shorts, being welded to the same group as the
 * jersey, followed the chest instead of the pelvis. The pelvis, chest and head are
 * now three separately oriented groups, and the joints that used to leave visible
 * seams -- hips, ankles and the neck -- are filled in. */
/** Twelve complexions, each with the hair tone that reads with it.
 *
 * Skin used to be four tones picked with `number % 4`, and because the broadcast
 * numbers a roster 1..n, both sides walked the same short cycle in the same
 * order: every fourth player on the floor was a visible repeat of a team-mate,
 * and the home and away lines mirrored each other. The table is longer and the
 * index is hashed off the side and the number, so a squad reads as a squad. */
const COMPLEXIONS: readonly (readonly [skin: number, hair: number])[] = [
	[0xf3d5c0, 0x8a6a45], [0xecc3a4, 0x6b4a2f], [0xe0b18c, 0x4a3527], [0xd7aa87, 0x2f2a26],
	[0xc99a72, 0x3a2a20], [0xc49673, 0x25272b], [0xb07f5b, 0x22201e], [0xa5744f, 0x1c1a19],
	[0x946b50, 0x201c1a], [0x82573c, 0x191615], [0x6f4c3c, 0x171514], [0x5a3a2a, 0x141212],
];

/** Deterministic per-athlete pick: the same side and number always dress the same.
 *
 * The stride is coprime with the table length, so a roster numbered 1..12 takes
 * every entry exactly once instead of clustering; the two sides use different
 * strides and offsets, so the lines never line up shirt-for-shirt. */
const complexion = (side: "home" | "away", number: number) => {
	const [stride, offset] = side === "home" ? [5, 2] : [7, 9];
	return COMPLEXIONS[(number * stride + offset) % COMPLEXIONS.length]!;
};

export class PlayerModel {
	readonly root = new T.Group();
	pose!: Pose;
	private torso = new T.Group();
	private seat = new T.Group();
	private head = new T.Group();
	private neck: T.Mesh;
	private limbs: T.Mesh[][] = [];
	private shoes: T.Mesh[] = [];
	private hands: T.Mesh[] = [];
	private joints: T.Mesh[][] = [];
	private bands: T.Mesh[] = [];
	private sleeves: T.Mesh[] = [];
	private shortLegs: T.Mesh[] = [];
	constructor(readonly side: "home" | "away", readonly number: number) {
		const jersey = material(palette[side]), shorts = material(side === "home" ? 0x453437 : 0x233e51);
		const [tone, hairTone] = complexion(side, number);
		const skin = material(tone);
		const sole = material(0xb7bcb9), shoe = material(0xf1f0e8), hair = material(hairTone);
		this.root.add(this.torso, this.seat, this.head);
		// Matching waist profiles meet at one seam without intersecting cylinders.
		// The old profile pinched to a .08 collar right where the shoulder joints sit, so
		// the arms hung off two floating balls. It now carries a shoulder shelf.
		mesh(new T.LatheGeometry([[.16, 0], [.175, .12], [.205, .30], [.215, .40], [.208, .452], [.155, .482], [.075, .50]].map(([r, y]) => new T.Vector2(r!, y! * RIG.torso / .5)), 28), jersey, this.torso, [0, 0, 0]).scale.z = .66;
		mesh(new T.CylinderGeometry(.163, .197, .17, 24), shorts, this.seat, [0, -.085, 0]).scale.z = .66;
		mesh(new T.CylinderGeometry(.16, .16, .025, 24), shorts, this.seat, [0, -.0125, 0]).scale.z = .665;
		const print = new T.MeshBasicMaterial({ map: textTexture(String(number), "#f7f1e6", 180), transparent: true });
		mesh(new T.PlaneGeometry(.16, .09), print, this.torso, [0, .34, -.143]).rotation.y = Math.PI;
		mesh(new T.PlaneGeometry(.22, .12), print, this.torso, [0, .35, .143]);
		// The neck spans chest to head in world space: a stabilised head no longer
		// carries its own neck away from the collar it is supposed to sit in.
		this.neck = mesh(new T.CylinderGeometry(.062, .082, 1, 16), skin, this.root);
		mesh(new T.SphereGeometry(.133, 24, 20), skin, this.head).scale.set(.96, 1.08, .97);
		mesh(new T.SphereGeometry(.136, 24, 12, 0, Math.PI * 2, 0, Math.PI * .43), hair, this.head).scale.set(.96, 1.08, .97);
		mesh(new T.SphereGeometry(.025, 12, 10), skin, this.head, [0, -.007, -.125]).scale.set(.7, 1, 1.1);
		for (const sign of [-1, 1]) {
			mesh(new T.SphereGeometry(.026, 12, 10), skin, this.head, [sign * .124, -.008, 0]).scale.set(.55, 1, .8);
			mesh(new T.SphereGeometry(.008, 10, 8), hair, this.head, [sign * .043, .024, -.121]);
			const list: T.Mesh[] = [];
			for (const [name, top, bottom, mat] of [["thigh", .087, .069, skin], ["shin", .061, .045, skin], ["upper-arm", .068, .059, skin], ["forearm", .054, .037, skin]] as const) {
				const limb = mesh(new T.CylinderGeometry(top, bottom, 1, 16), mat, this.root); limb.name = `${sign < 0 ? "left" : "right"}-${name}`; list.push(limb);
			}
			this.limbs.push(list);
			this.sleeves.push(mesh(new T.CylinderGeometry(.076, .071, 1, 20), jersey, this.root));
			this.shortLegs.push(mesh(new T.CylinderGeometry(.101, .094, 1, 20), shorts, this.root));
			// Knee, elbow, shoulder, hip and ankle. The last two used to be open seams.
			this.joints.push([
				mesh(new T.SphereGeometry(.066, 16, 12), skin, this.root),
				mesh(new T.SphereGeometry(.054, 16, 12), skin, this.root),
				mesh(new T.SphereGeometry(.086, 16, 12), jersey, this.root),
				mesh(new T.SphereGeometry(.094, 16, 12), shorts, this.root),
				mesh(new T.SphereGeometry(.047, 14, 10), skin, this.root),
			]);
			this.joints.at(-1)![2]!.scale.set(1, .78, .88);
			this.hands.push(mesh(new T.SphereGeometry(.051, 16, 12), skin, this.root));
			const foot = mesh(new T.CapsuleGeometry(.06, .11, 8, 16).rotateX(Math.PI / 2).scale(1, .58, 1), shoe, this.root);
			mesh(new T.BoxGeometry(.126, .018, .24), sole, foot, [0, -.028, 0]); this.shoes.push(foot);
			this.bands.push(mesh(new T.CylinderGeometry(.073, .071, .055, 16), material(0xffdc85), this.root));
		}
		this.update({ id: String(number), time: 0, speed: 0, distance: 0, action: "idle" });
	}
	update(input: PoseInput, warden = false): Pose {
		const p = this.pose = solvePose(input);
		const up = new T.Vector3(0, 1, 0);
		this.torso.position.copy(p.pelvis); this.torso.quaternion.copy(p.chestQuat);
		this.seat.position.copy(p.pelvis); this.seat.quaternion.copy(p.pelvisQuat);
		this.head.position.copy(p.head); this.head.quaternion.copy(p.headQuat);
		const collar = p.chest.clone().addScaledVector(up.clone().applyQuaternion(p.chestQuat), -.055);
		const skull = p.head.clone().addScaledVector(up.clone().applyQuaternion(p.headQuat), -.075);
		this.neck.position.copy(collar).lerp(skull, .5);
		this.neck.quaternion.setFromUnitVectors(up, skull.clone().sub(collar).normalize());
		this.neck.scale.y = Math.max(.02, collar.distanceTo(skull));
		for (let i = 0; i < 2; i++) {
			const links = [[p.hips[i]!, p.knees[i]!], [p.knees[i]!, p.ankles[i]!], [p.shoulders[i]!, p.elbows[i]!], [p.elbows[i]!, p.hands[i]!]];
			links.forEach(([a, b], j) => {
				const segment = this.limbs[i]![j]!;
				segment.position.copy(a!).lerp(b!, .5);
				segment.quaternion.setFromUnitVectors(up, a!.clone().sub(b!).normalize());
				segment.scale.y = a!.distanceTo(b!);
			});
			for (const [part, start, end, fraction] of [[this.sleeves[i]!, p.shoulders[i]!, p.elbows[i]!, .52], [this.shortLegs[i]!, p.hips[i]!, p.knees[i]!, .58]] as const) {
				part.position.copy(start).lerp(end, fraction / 2); part.quaternion.setFromUnitVectors(up, start.clone().sub(end).normalize()); part.scale.y = start.distanceTo(end) * fraction;
			}
			this.joints[i]![0]!.position.copy(p.knees[i]!); this.joints[i]![1]!.position.copy(p.elbows[i]!);
			// The deltoid sits slightly inboard of the joint, or it reads as a pauldron.
			this.joints[i]![2]!.position.copy(p.shoulders[i]!).lerp(p.chest, .18);
			this.joints[i]![2]!.quaternion.copy(p.chestQuat);
			this.joints[i]![3]!.position.copy(p.hips[i]!); this.joints[i]![4]!.position.copy(p.ankles[i]!);
			this.hands[i]!.position.copy(p.hands[i]!);
			const pitch = p.footPitch[i]!;
			this.shoes[i]!.rotation.set(pitch, p.footYaw[i]!, 0, "YXZ");
			const soleHeight = RIG.soleDrop * Math.abs(Math.cos(pitch)) + RIG.soleHalf * Math.abs(Math.sin(pitch));
			this.shoes[i]!.position.copy(p.feet[i]!).add(new T.Vector3(0, soleHeight, -.018));
			const band = this.bands[i]!; band.visible = warden;
			band.position.copy(p.shoulders[i]!).lerp(p.elbows[i]!, .40); band.quaternion.copy(this.limbs[i]![2]!.quaternion);
		}
		return p;
	}
	setWireframe(enabled: boolean) {
		this.root.traverse(o => { if (o instanceof T.Mesh && o.material instanceof T.MeshStandardMaterial) o.material.wireframe = enabled; });
	}
	dispose() {
		const materials = new Set<T.Material>();
		this.root.traverse(o => { if (o instanceof T.Mesh) { o.geometry.dispose(); for (const m of Array.isArray(o.material) ? o.material : [o.material]) materials.add(m); } });
		for (const m of materials) { if ("map" in m && m.map instanceof T.Texture) m.map.dispose(); m.dispose(); }
		this.root.removeFromParent();
	}
}
