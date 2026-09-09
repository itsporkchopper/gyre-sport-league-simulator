/**
 * Every athlete on the floor, drawn together.
 *
 * Each body used to be its own meshes: one per material on the trunk and limbs, one
 * per material on the head, two shoes, the face. Fourteen athletes were about three
 * hundred and seventy draw calls a frame, camera and shadow passes together, and the
 * renderer's own bookkeeping per draw -- a matrix, the uniforms, the program state --
 * was a third of the frame's CPU. Nothing about two athletes in the same material
 * needs them drawn apart. They only need their vertices in one buffer and a way to say
 * which body each vertex belongs to, and that is what a skeleton is: one bone for each
 * rigid frame a piece is threaded in -- the athlete, the head, each eye, each foot --
 * and every vertex weighted wholly to its own. The skins keep writing in the athlete's
 * own frame exactly as before, so the pose, the drape, the flesh and the dents are
 * untouched; the bone carries the frame into the world, on the GPU, and a squad of
 * twenty-four is a dozen draws.
 *
 * The squad owns the shared materials for the same reason. A complexion is a vertex
 * colour rather than a material: twelve tones as twelve materials would be twelve
 * draws of skin, and the same white material tinted per vertex is one. The kit is the
 * same, so both clubs' shirts are one draw and their shorts another. Only the printed
 * numbers keep a material each, because each is its own texture.
 *
 * A squad is built once per match and committed once every body has enrolled: the
 * skeleton has to know every bone before the meshes that ride on it exist. A model
 * built without one -- the Player Lab, a test -- makes a squad of its own.
 */
import * as T from "three";
import { material } from "../arena";
import { SkinBatch } from "./skin";
import type { Skin } from "./skin";

/** The edge of one printed number's cell on the shared texture, px. */
const CELL = 256;
/** How many cells wide the shared texture is; rows are added as prints arrive. */
const COLUMNS = 8;

/**
 * One shirt number, drawn to fill the panel it is printed on.
 *
 * The shared text texture draws into a canvas twice as wide as it is tall, so a single
 * digit occupied about a fifth of its width and the panel stretched the empty rest of it
 * across the athlete's back: a third of the size a shirt number is, and a smudge at any
 * distance. And a panel is not square either -- the back one is a third wider than it is
 * tall -- so a square canvas stretched onto it came out with the digits a third too wide
 * and the tracking to match. The glyph is measured and drawn pre-compressed by the
 * panel's own aspect, so what lands on the shirt is the shape the typeface has.
 */
function numberCell(number: number, aspect: number, ink: string): HTMLCanvasElement {
	const canvas = document.createElement("canvas");
	canvas.width = canvas.height = CELL;
	const ctx = canvas.getContext("2d")!;
	const text = String(number).padStart(2, "0");
	const face = (size: number) => `600 ${size}px "Avenir Next", sans-serif`;
	ctx.font = face(200);
	const box = ctx.measureText(text);
	const tall = box.actualBoundingBoxAscent + box.actualBoundingBoxDescent;
	const size = Math.min(200 * .94 * CELL / tall, 200 * (.90 * CELL * aspect) / box.width);
	ctx.font = face(size);
	const fitted = ctx.measureText(text);
	ctx.fillStyle = ink; ctx.textAlign = "center"; ctx.textBaseline = "alphabetic";
	ctx.translate(CELL / 2, CELL / 2 + (fitted.actualBoundingBoxAscent - fitted.actualBoundingBoxDescent) / 2);
	ctx.scale(1 / aspect, 1);
	ctx.fillText(text, 0, 0);
	return canvas;
}

export class Squad {
	/** Where the shared meshes hang; the viewer puts it in the scene. */
	readonly root = new T.Group();
	readonly batch: SkinBatch;
	/** Every white material is tinted per vertex; the rest are one colour for everybody. */
	readonly materials = {
		jersey: material(0xffffff, { roughness: .93, vertexColors: true }),
		shorts: material(0xffffff, { roughness: .90, vertexColors: true }),
		skin: material(0xffffff, { roughness: .63, vertexColors: true }),
		hair: material(0xffffff, { roughness: .74, vertexColors: true }),
		beard: material(0xffffff, { roughness: .78, vertexColors: true }),
		shoe: material(0xf1f0e8, { roughness: .52 }),
		sole: material(0xb7bcb9, { roughness: .86 }),
		sclera: material(0xe9e2d6, { roughness: .42 }),
		iris: material(0x2a211c, { roughness: .30 }),
		lip: material(0x8d5f52),
		/** Every printed number, on one texture that `commit` assembles: see `print`. */
		print: new T.MeshBasicMaterial({ transparent: true }),
	};
	private bones: T.Bone[] = [];
	private prints: { skin: Skin; cell: HTMLCanvasElement }[] = [];
	private committed = false;
	constructor() { this.batch = new SkinBatch(this.root); }
	/** Enrol a rigid frame. The index is what a piece threaded in that frame is bound to. */
	bone(node: T.Bone): number {
		if (this.committed) throw new Error("A squad's skeleton is fixed once it is committed.");
		this.bones.push(node);
		return this.bones.length - 1;
	}
	/**
	 * Print a number on a panel. Each panel used to carry a texture of its own, which
	 * made every panel its own draw -- forty-eight for two squads, the bench included,
	 * and a program switch between each and the body it sits on. The glyph is drawn
	 * now, into a cell of its own; `commit` lays the cells out on one texture and puts
	 * each panel's texture coordinates inside its cell, and every number is one draw.
	 */
	print(skin: Skin, number: number, aspect: number, ink: string): void {
		if (this.committed) throw new Error("A squad's numbers are printed once it is committed.");
		this.prints.push({ skin, cell: numberCell(number, aspect, ink) });
	}
	/** Build the meshes. Nothing can enrol after this. */
	commit(): void {
		if (this.committed) return;
		this.committed = true;
		if (this.prints.length) {
			const columns = Math.min(COLUMNS, this.prints.length), rows = Math.ceil(this.prints.length / columns);
			const sheet = document.createElement("canvas");
			sheet.width = columns * CELL; sheet.height = rows * CELL;
			const ctx = sheet.getContext("2d")!;
			this.prints.forEach(({ skin, cell }, i) => {
				const column = i % columns, row = Math.floor(i / columns);
				ctx.drawImage(cell, column * CELL, row * CELL);
				// Canvas rows run down and texture rows run up, so the first row is the top one.
				skin.atlas(column / columns, (rows - 1 - row) / rows, 1 / columns, 1 / rows);
			});
			const texture = new T.CanvasTexture(sheet);
			texture.colorSpace = T.SRGBColorSpace; texture.anisotropy = 4;
			this.materials.print.map = texture; this.materials.print.needsUpdate = true;
			this.prints.length = 0;
		}
		// Identity inverses: the skins already write in each bone's own frame, so the
		// bone's world matrix is the whole transform and there is no bind pose to undo.
		this.batch.commit(new T.Skeleton(this.bones, this.bones.map(() => new T.Matrix4())));
	}
	setWireframe(enabled: boolean): void {
		for (const mesh of this.batch.meshes) if (mesh.material instanceof T.MeshStandardMaterial) mesh.material.wireframe = enabled;
	}
	dispose(): void {
		const materials = new Set<T.Material>(Object.values(this.materials));
		for (const mesh of this.batch.meshes) {
			mesh.geometry.dispose();
			if (mesh instanceof T.SkinnedMesh) mesh.skeleton.dispose();
			for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) materials.add(m);
		}
		for (const m of materials) { if ("map" in m && m.map instanceof T.Texture) m.map.dispose(); m.dispose(); }
		this.root.removeFromParent();
	}
}
