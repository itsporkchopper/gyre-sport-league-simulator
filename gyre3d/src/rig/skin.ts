/** A tube of stacked rings threaded onto a curve that is re-solved every frame.
 *
 * The body used to be primitives: a lathe for the jersey, cylinders for the limbs and
 * spheres wedged into every joint. A cylinder cannot bend, so every place the body does
 * bend needed a ball parked in it, and a ball is not what the outside of a knee or an
 * elbow looks like from any angle -- it is what it looks like from none of them. The
 * cylinders also could not carry a profile: a thigh, a calf and a forearm all tapered
 * linearly from one radius to another, so the legs read as turned table legs.
 *
 * A ring here carries its own point and its own orientation off whatever `Curve` it is
 * threaded on, so one class covers a trunk that bends at the waist and a leg that bends
 * at the knee. The profile is rigid in each ring's own frame, which is what lets the
 * rest normals be built once and only rotated per frame -- what a skinned mesh does,
 * without the skinning, the weights or the bind pose.
 */
import * as T from "three";
import { boundsOf, pushOut } from "../soft/collide";
import type { Collider } from "../soft/collide";
import { SKIN_GIVE } from "../soft/constants";
import type { TissueClass } from "../soft/constants";

/** Where every skin's declared bounds are centred (`SkinOptions.bounds`). */
const ORIGIN_UP = new T.Vector3(0, 1, 0);

/** Anything a skin can be threaded on: fill `point` and `quat` for the parameter `t`.
 * The ring's own plane is the local xz plane, and local +y runs along the curve. */
export interface Curve {
	at(t: number, point: T.Vector3, quat: T.Quaternion): void;
	/** How much wider the ring at `t` is than the profile says, if the curve has an
	 * opinion. A joint is not the same size open and shut: a folded elbow is soft tissue
	 * bunched on the outside of a corner two rigid tubes cannot fill between them, and one
	 * that keeps the width it had straight comes to a point there. Absent is 1. */
	swell?(t: number): number;
}

/** `[t along the curve, radius across the body, and optionally how much narrower the
 * ring is front-to-back]`, in curve order. A calf is deeper than it is wide and a
 * forearm is flatter than it is thick, and a tube that cannot say so is a dowel. */
export type Profile = readonly (readonly [t: number, r: number, flatten?: number])[];

/** The same profile on a heavier or a lighter athlete.
 *
 * Height is not something this rig can vary: the gait curves, the step planner and the
 * leg-reach budget are all derived from one set of bone lengths, and changing those
 * changes where the feet go. Girth is, because it is only the flesh on them -- and a
 * squad of fourteen identical builds is a tell whatever else varies. The kit scales with
 * the body it is on, so every clearance the profiles were sized for holds; the joints
 * themselves do not move, so a heavier athlete is heavier rather than wider-framed. */
export const girth = (profile: Profile, by: number): Profile =>
	profile.map(([t, r, flatten]) => [t, r * by, flatten] as const);

export interface SkinOptions {
	profile: Profile;
	/** Radial divisions across the arc. */
	radial: number;
	/** Default front-to-back squash, for rings that do not carry their own. */
	flatten?: number;
	/** Arc covered, in radians off the athlete's back. A full tube gets end caps and no
	 * texture coordinates; an arc is a panel -- a number, a stripe -- and gets both. */
	from?: number;
	to?: number;
	/** Close the ends. A limb that runs into a hand or a hip needs no lid. */
	caps?: boolean;
	/** `[t where the cloth is still held, t where it is entirely loose, and how much of
	 * the drape the loose end takes]`. Kit is not painted on: a hem trails what the
	 * athlete is doing and a waistband does not, and a body whose every surface moves as
	 * one rigid piece is wearing a costume rather than a shirt. The share matters as much
	 * as the band -- a jersey hem tucked over a waistband has three centimetres of
	 * overlap to spend and cannot fly, while the hem of a pair of shorts is over nothing
	 * but a thigh and can. Absent is cloth that never moves, which is all of the skin. */
	drape?: readonly [held: number, loose: number, share?: number];
	/** How far the bounding sphere reaches from the athlete's own origin. Every vertex
	 * moves every frame, so the bounds are declared once rather than recomputed: culling
	 * on a stale sphere is a body that vanishes at the edge of frame. */
	bounds?: number;
	/** What this piece is worn over, for `soft/tissue.ts`: how the flesh under it moves
	 * and how much of a footfall reaches it. Absent is a rigid piece, which is what
	 * every piece was before there was any flesh. */
	soft?: { cls: TissueClass; weight: number };
	/** The piece's colour, per vertex, when its material is shared and white: see
	 * `squad.ts`. Absent leaves the material's own colour alone. */
	tint?: T.ColorRepresentation;
	/** Which rigid frame of the batch's skeleton this piece is threaded in, when the
	 * batch is drawn skinned. Absent is the first. */
	bone?: number;
}

/** A rigid piece riding in a batch: geometry already placed in its frame, and how it is drawn. */
interface Fixed { geometry: T.BufferGeometry; bone: number; tint: T.Color | null; castShadow: boolean }
export interface FixedOptions { bone?: number; tint?: T.ColorRepresentation; castShadow?: boolean }

/**
 * The pieces of one body that share a material, drawn as one mesh.
 *
 * Every piece used to be its own mesh: twenty-six on the trunk and limbs alone, each
 * a draw call in the camera pass and another in the shadow pass, each its own two
 * buffer uploads and its own matrix, on every athlete on the floor. Nothing about a
 * forearm and a thigh in the same skin tone needs them drawn separately -- they only
 * have to write their vertices into different rows of the same buffer. Pieces enrol
 * as they are built, and `commit` lays them end to end, one mesh per material. A
 * piece threaded before the commit keeps what it wrote; the commit carries it over.
 */
export class SkinBatch {
	private pending = new Map<T.Material, Skin[]>();
	private fixed = new Map<T.Material, Fixed[]>();
	readonly meshes: T.Mesh[] = [];
	constructor(private readonly parent: T.Object3D) {}
	/** @internal */
	enrol(skin: Skin, material: T.Material): void {
		let list = this.pending.get(material);
		if (!list) this.pending.set(material, list = []);
		list.push(skin);
	}
	/**
	 * A rigid piece in the same material as some skin here -- a nose, an ear, a brow --
	 * already placed in the parent's frame. It rides in the batch's buffers behind the
	 * skins and is never written again, so it costs the draw it shares and nothing per
	 * frame; as its own mesh it was a draw call and a matrix of its own on every
	 * athlete on the floor. The geometry is consumed: folded in on `commit` and disposed.
	 */
	attach(geometry: T.BufferGeometry, material: T.Material, options: FixedOptions = {}): void {
		let list = this.fixed.get(material);
		if (!list) this.fixed.set(material, list = []);
		list.push({ geometry, bone: options.bone ?? 0, tint: options.tint === undefined ? null : new T.Color(options.tint), castShadow: options.castShadow ?? !material.transparent });
	}
	/**
	 * Build the meshes, one per material. With a `skeleton` they are skinned: every
	 * vertex is bound wholly to the bone its piece named, so pieces threaded in
	 * different frames -- different athletes, a head, a foot -- share one draw. See
	 * `squad.ts`. Without one the batch is plain meshes under `parent`, in its frame.
	 */
	commit(skeleton?: T.Skeleton): void {
		const materials = new Set([...this.pending.keys(), ...this.fixed.keys()]);
		for (const material of materials) this.meshes.push(Skin.build(this.pending.get(material) ?? [], material, this.parent, this.fixed.get(material) ?? [], skeleton));
		this.pending.clear(); this.fixed.clear();
	}
}

export class Skin {
	/** The mesh this piece is drawn by; shared with the rest of its batch, if it has one. */
	mesh!: T.Mesh;
	readonly soft: SkinOptions["soft"];
	/** Where the vertices go: this piece's own arrays until it is built, then rows of
	 * its mesh's. `base` is the first float of this piece within them. */
	private positions: Float32Array;
	private normals: Float32Array;
	private base = 0;
	private geometry: T.BufferGeometry | null = null;
	private readonly uv: Float32Array | null;
	private readonly indices: number[];
	private readonly castShadow: boolean;
	private readonly tint: T.Color | null;
	private readonly bone: number;
	/** How much of the flesh each ring carries: none at either end, where the piece is
	 * joined to whatever is next to it, and all of it through the belly of the tube. */
	private readonly belly: Float32Array;
	private readonly bounds: T.Sphere;
	private readonly rings: Profile;
	private readonly radial: number;
	private readonly across: number;
	private readonly capped: boolean;
	/** Ring-local rest positions and normals, three floats per vertex. The profile does
	 * not move in the ring's own frame, so neither of these is ever recomputed. */
	private readonly rest: Float32Array;
	private readonly restNormal: Float32Array;
	/** How loose each ring is, one per profile entry. */
	private readonly loose: Float32Array;
	/**
	 * Where each ring was threaded on the last `update`, three floats per ring, and how
	 * far its surface reaches from there. `bounds` is the whole athlete, declared once
	 * for the culler; a finger is not the whole athlete, and the dent pass that culled
	 * colliders against it tested every vertex of every piece against every capsule of
	 * every neighbour. The dent pass culls against these instead: the piece as a whole
	 * first, then ring by ring.
	 */
	private readonly ringCentre: Float32Array;
	private readonly ringReach: Float32Array;
	/** The widest each ring's profile reaches before any swell, once. */
	private readonly ringRadius: Float32Array;
	private readonly tight = new T.Sphere();
	private readonly point = new T.Vector3();
	private readonly quat = new T.Quaternion();
	private readonly scratch = new T.Vector3();

	constructor(options: SkinOptions, material: T.Material, parent: T.Object3D, batch?: SkinBatch) {
		const { profile, radial } = options;
		const from = options.from ?? 0, to = options.to ?? Math.PI * 2;
		const closed = to - from >= Math.PI * 2 - 1e-6;
		this.rings = profile; this.radial = radial; this.soft = options.soft;
		this.belly = new Float32Array(profile.length);
		for (let k = 0; k < profile.length; k++) this.belly[k] = profile.length > 1 ? Math.sin(Math.PI * k / (profile.length - 1)) : 0;
		this.capped = options.caps ?? closed;
		// A closed tube shares its seam vertex; an arc needs both edges.
		const across = this.across = closed ? radial : radial + 1;
		const cos = new Float32Array(across), sin = new Float32Array(across);
		for (let j = 0; j < across; j++) {
			const angle = from + (to - from) * (j / radial);
			cos[j] = Math.cos(angle); sin[j] = Math.sin(angle);
		}
		const side = profile.length * across, caps = this.capped ? 2 : 0;
		this.rest = new Float32Array((side + caps) * 3);
		this.restNormal = new Float32Array((side + caps) * 3);
		const uv = closed ? null : new Float32Array(side * 2);
		const flatten = (k: number) => profile[k]![2] ?? options.flatten ?? 1;
		this.loose = new Float32Array(profile.length);
		this.ringCentre = new Float32Array(profile.length * 3);
		this.ringReach = new Float32Array(profile.length);
		if (options.drape) {
			const [held, edge, share = 1] = options.drape;
			for (let k = 0; k < profile.length; k++) {
				const u = Math.max(0, Math.min(1, (profile[k]![0] - held) / (edge - held)));
				this.loose[k] = u * u * (3 - 2 * u) * share;
			}
		}
		this.ringRadius = new Float32Array(profile.length);
		for (let k = 0; k < profile.length; k++) {
			const r = profile[k]![1], f = flatten(k);
			this.ringRadius[k] = r * Math.max(1, f);
			// Central differences along the profile give the meridian tangent; the ends take
			// the one-sided difference, so a hem and a cuff are shaded like the rest of it.
			const below = Math.max(0, k - 1), above = Math.min(profile.length - 1, k + 1);
			const dy = profile[above]![0] - profile[below]![0], dr = profile[above]![1] - profile[below]![1];
			for (let j = 0; j < across; j++) {
				const at = (k * across + j) * 3, c = cos[j]!, s = sin[j]!;
				this.rest[at] = r * s; this.rest[at + 1] = 0; this.rest[at + 2] = r * c * f;
				// The z scale squashes the surface, so the normal takes the inverse of it.
				const n = this.scratch.set(f * s * dy, -f * dr, c * dy);
				n.lengthSq() < 1e-12 ? n.set(s, 0, c) : n.normalize();
				this.restNormal[at] = n.x; this.restNormal[at + 1] = n.y; this.restNormal[at + 2] = n.z;
				if (uv) { uv[(k * across + j) * 2] = j / radial; uv[(k * across + j) * 2 + 1] = k / (profile.length - 1); }
			}
		}
		if (this.capped) for (const [index, sign] of [[side, -1], [side + 1, 1]] as const) this.restNormal[index * 3 + 1] = sign;
		const indices: number[] = [];
		for (let k = 0; k < profile.length - 1; k++) for (let j = 0; j < radial; j++) {
			const a = k * across + j, d = k * across + (j + 1) % across;
			indices.push(a, d, a + across, d, d + across, a + across);
		}
		if (this.capped) {
			const top = profile.length - 1;
			for (let j = 0; j < radial; j++) {
				const next = (j + 1) % across;
				indices.push(side, next, j, side + 1, top * across + j, top * across + next);
			}
		}
		this.positions = new Float32Array(this.rest.length); this.normals = new Float32Array(this.restNormal.length);
		this.uv = uv; this.indices = indices;
		this.bounds = new T.Sphere(new T.Vector3(0, 1, 0), options.bounds ?? 1.6);
		// A printed number is a transparent panel: casting a solid shadow off one is the
		// number appearing on the floor beside the athlete.
		this.castShadow = !material.transparent;
		this.tint = options.tint === undefined ? null : new T.Color(options.tint);
		this.bone = options.bone ?? 0;
		if (batch) batch.enrol(this, material); else Skin.build([this], material, parent);
	}

	/**
	 * @internal One geometry with `skins` laid end to end, then any `fixed` pieces, and
	 * the mesh that draws it -- a skinned mesh bound to `skeleton` when there is one,
	 * every vertex weighted wholly to its piece's bone.
	 */
	static build(skins: readonly Skin[], material: T.Material, parent: T.Object3D, fixed: readonly Fixed[] = [], skeleton?: T.Skeleton): T.Mesh {
		let vertices = 0, textured = false, tinted = false, castShadow = false;
		for (const skin of skins) { vertices += skin.positions.length / 3; textured ||= skin.uv !== null; tinted ||= skin.tint !== null; castShadow ||= skin.castShadow; }
		for (const piece of fixed) { vertices += piece.geometry.attributes.position!.count; tinted ||= piece.tint !== null; castShadow ||= piece.castShadow; }
		const positions = new Float32Array(vertices * 3), normals = new Float32Array(vertices * 3);
		const uv = textured ? new Float32Array(vertices * 2) : null;
		// Untinted vertices in a tinted batch are white, which leaves the material's colour as it is.
		const colors = tinted ? new Float32Array(vertices * 3).fill(1) : null;
		const bones = skeleton ? new Uint16Array(vertices * 4) : null;
		const indices: number[] = [];
		let base = 0, radius = 0;
		const paint = (from: number, count: number, tint: T.Color | null, bone: number) => {
			if (colors && tint) for (let i = from; i < from + count; i++) { colors[i * 3] = tint.r; colors[i * 3 + 1] = tint.g; colors[i * 3 + 2] = tint.b; }
			if (bones) for (let i = from; i < from + count; i++) bones[i * 4] = bone;
		};
		for (const skin of skins) {
			const count = skin.positions.length / 3;
			positions.set(skin.positions, base * 3); normals.set(skin.normals, base * 3);
			if (uv && skin.uv) uv.set(skin.uv, base * 2);
			for (const index of skin.indices) indices.push(index + base);
			paint(base, count, skin.tint, skin.bone);
			skin.positions = positions; skin.normals = normals; skin.base = base * 3;
			radius = Math.max(radius, skin.bounds.radius);
			base += count;
		}
		for (const { geometry: piece, tint, bone } of fixed) {
			const position = piece.attributes.position as T.BufferAttribute, normal = piece.attributes.normal as T.BufferAttribute | undefined;
			const count = position.count;
			if (!normal) piece.computeVertexNormals();
			positions.set(position.array as Float32Array, base * 3);
			normals.set((piece.attributes.normal as T.BufferAttribute).array as Float32Array, base * 3);
			if (uv && piece.attributes.uv) uv.set((piece.attributes.uv as T.BufferAttribute).array as Float32Array, base * 2);
			const index = piece.index;
			if (index) for (let i = 0; i < index.count; i++) indices.push(index.getX(i) + base);
			else for (let i = 0; i < count; i++) indices.push(i + base);
			paint(base, count, tint, bone);
			piece.computeBoundingSphere();
			radius = Math.max(radius, piece.boundingSphere!.center.distanceTo(ORIGIN_UP) + piece.boundingSphere!.radius);
			base += count;
			piece.dispose();
		}
		const geometry = new T.BufferGeometry();
		geometry.setAttribute("position", new T.BufferAttribute(positions, 3));
		geometry.setAttribute("normal", new T.BufferAttribute(normals, 3));
		if (uv) geometry.setAttribute("uv", new T.BufferAttribute(uv, 2));
		if (colors) geometry.setAttribute("color", new T.BufferAttribute(colors, 3));
		geometry.setIndex(indices);
		geometry.boundingSphere = new T.Sphere(new T.Vector3(0, 1, 0), radius);
		let mesh: T.Mesh;
		if (skeleton && bones) {
			// One bone per vertex, whole weight: the second to fourth influences are zero.
			geometry.setAttribute("skinIndex", new T.BufferAttribute(bones, 4));
			const weights = new Float32Array(vertices * 4);
			for (let i = 0; i < vertices; i++) weights[i * 4] = 1;
			geometry.setAttribute("skinWeight", new T.BufferAttribute(weights, 4));
			const skinned = new T.SkinnedMesh(geometry, material);
			skinned.bind(skeleton, new T.Matrix4());
			mesh = skinned;
		} else mesh = new T.Mesh(geometry, material);
		mesh.castShadow = castShadow; mesh.receiveShadow = true;
		mesh.frustumCulled = false;
		for (const skin of skins) { skin.mesh = mesh; skin.geometry = geometry; }
		parent.add(mesh);
		return mesh;
	}

	/**
	 * Put this piece's texture coordinates inside one cell of a shared texture, before
	 * it is built: `x`, `y`, `w` and `h` are the cell in texture space. A panel that had
	 * a texture to itself becomes one tile of many, and its draw becomes one draw.
	 */
	atlas(x: number, y: number, w: number, h: number): void {
		if (!this.uv) throw new Error("A closed tube has no texture coordinates to place.");
		if (this.geometry) throw new Error("A piece's texture cell is fixed once it is built.");
		for (let i = 0; i < this.uv.length; i += 2) { this.uv[i] = x + this.uv[i]! * w; this.uv[i + 1] = y + this.uv[i + 1]! * h; }
	}

	/** The buffers changed under the mesh; the next frame uploads them. */
	private touch(): void {
		if (!this.geometry) return;
		(this.geometry.attributes.position as T.BufferAttribute).needsUpdate = true;
		(this.geometry.attributes.normal as T.BufferAttribute).needsUpdate = true;
	}

	/** `drape` is where the loose edge of this piece is being carried, in the athlete's
	 * own frame; rings take it in proportion to how loose they are. */
	update(curve: Curve, drape?: T.Vector3) {
		const out = this.positions, normals = this.normals, off = this.base;
		let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity, reach = 0;
		for (let k = 0; k < this.rings.length; k++) {
			curve.at(this.rings[k]![0], this.point, this.quat);
			if (drape && this.loose[k]) this.point.addScaledVector(drape, this.loose[k]!);
			const swell = curve.swell ? curve.swell(this.rings[k]![0]) : 1;
			const { x: px, y: py, z: pz } = this.point;
			this.ringCentre[k * 3] = px; this.ringCentre[k * 3 + 1] = py; this.ringCentre[k * 3 + 2] = pz;
			const ringReach = this.ringRadius[k]! * swell;
			this.ringReach[k] = ringReach; if (ringReach > reach) reach = ringReach;
			if (px < minX) minX = px; if (px > maxX) maxX = px; if (py < minY) minY = py; if (py > maxY) maxY = py; if (pz < minZ) minZ = pz; if (pz > maxZ) maxZ = pz;
			// The rotation is `Vector3.applyQuaternion`, written out: the same arithmetic in
			// the same order, so the vertices are the ones it produced, without a method call
			// and a scratch vector for every one of them. This loop is every vertex of every
			// piece of every athlete, every frame.
			const { x: qx, y: qy, z: qz, w: qw } = this.quat;
			const rest = this.rest, restNormal = this.restNormal, base = k * this.across;
			for (let j = 0; j < this.across; j++) {
				const local = (base + j) * 3, at = off + local;
				const vx = rest[local]! * swell, vz = rest[local + 2]! * swell;
				let tx = 2 * (qy * vz), ty = 2 * (qz * vx - qx * vz), tz = 2 * (-qy * vx);
				out[at] = px + vx + qw * tx + qy * tz - qz * ty;
				out[at + 1] = py + qw * ty + qz * tx - qx * tz;
				out[at + 2] = pz + vz + qw * tz + qx * ty - qy * tx;
				const nx = restNormal[local]!, ny = restNormal[local + 1]!, nz = restNormal[local + 2]!;
				tx = 2 * (qy * nz - qz * ny); ty = 2 * (qz * nx - qx * nz); tz = 2 * (qx * ny - qy * nx);
				normals[at] = nx + qw * tx + qy * tz - qz * ty;
				normals[at + 1] = ny + qw * ty + qz * tx - qx * tz;
				normals[at + 2] = nz + qw * tz + qx * ty - qy * tx;
			}
		}
		this.tight.center.set((minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2);
		this.tight.radius = Math.hypot(maxX - minX, maxY - minY, maxZ - minZ) / 2 + reach;
		if (this.capped) {
			const side = this.rings.length * this.across;
			for (const [index, ring] of [[side, 0], [side + 1, this.rings.length - 1]] as const) {
				curve.at(this.rings[ring]![0], this.point, this.quat);
				const at = off + index * 3;
				out[at] = this.point.x; out[at + 1] = this.point.y; out[at + 2] = this.point.z;
				this.scratch.set(0, index === side ? -1 : 1, 0).applyQuaternion(this.quat);
				normals[at] = this.scratch.x; normals[at + 1] = this.scratch.y; normals[at + 2] = this.scratch.z;
			}
		}
		this.touch();
	}

	/** The soft pass, after `update`: carry the flesh, then press the surface out of
	 * whatever is in it. `tissue` is the flesh's displacement in the athlete's frame and
	 * `colliders` are in that frame too. Nothing at all happens with nothing to do, so
	 * the buffer `update` wrote is the buffer that is drawn. */
	deform(colliders: readonly Collider[], tissue: T.Vector3 | null): void {
		const flesh = tissue && tissue.lengthSq() > 0 ? tissue : null;
		// The flesh moves the surface before anything presses on it, so it widens what
		// a collider has to reach; the band does too.
		const slack = SKIN_GIVE + (flesh ? flesh.length() : 0);
		// The piece as a whole first: a collider that cannot reach this piece is dropped
		// before a single vertex is visited.
		const near = this.near, nearBounds = this.nearBounds;
		near.length = 0;
		for (const collider of colliders) {
			const b = boundsOf(collider, nearBounds[near.length] ??= { c: new T.Vector3(), r: 0 });
			if (b.r === Number.POSITIVE_INFINITY || b.c.distanceTo(this.tight.center) < b.r + this.tight.radius + slack) near.push(collider);
		}
		if (!flesh && near.length === 0) return;
		const out = this.positions, normals = this.normals, off = this.base;
		const side = this.rings.length * this.across;
		const ringNear = this.ringNear;
		for (let k = 0; k < this.rings.length; k++) {
			const carry = flesh ? this.belly[k]! : 0;
			// Then ring by ring: only what can reach this ring is tested against its vertices.
			ringNear.length = 0;
			if (near.length) {
				const cx = this.ringCentre[k * 3]!, cy = this.ringCentre[k * 3 + 1]!, cz = this.ringCentre[k * 3 + 2]!, rr = this.ringReach[k]! + slack;
				for (let i = 0; i < near.length; i++) {
					const b = nearBounds[i]!;
					if (b.r === Number.POSITIVE_INFINITY || Math.hypot(b.c.x - cx, b.c.y - cy, b.c.z - cz) < b.r + rr) ringNear.push(near[i]!);
				}
			}
			if (ringNear.length === 0) {
				// Nothing presses on this ring: the flesh alone, which is a shift of every vertex.
				if (flesh && carry > 0) for (let j = 0; j < this.across; j++) {
					const at = off + (k * this.across + j) * 3;
					out[at] = out[at]! + flesh.x * carry; out[at + 1] = out[at + 1]! + flesh.y * carry; out[at + 2] = out[at + 2]! + flesh.z * carry;
				}
				continue;
			}
			for (let j = 0; j < this.across; j++) this.vertex(off + (k * this.across + j) * 3, carry, flesh, ringNear, out, normals);
		}
		if (this.capped && near.length) { this.vertex(off + side * 3, 0, null, near, out, normals); this.vertex(off + (side + 1) * 3, 0, null, near, out, normals); }
		this.touch();
	}
	/** Scratch for `deform`, kept: the pass runs on every piece of every athlete every frame. */
	private readonly near: Collider[] = [];
	private readonly nearBounds: { c: T.Vector3; r: number }[] = [];
	private readonly ringNear: Collider[] = [];
	private readonly push = new T.Vector3();
	private vertex(at: number, carry: number, flesh: T.Vector3 | null, near: readonly Collider[], out: Float32Array, normals: Float32Array): void {
		this.point.set(out[at]!, out[at + 1]!, out[at + 2]!);
		if (flesh && carry > 0) this.point.addScaledVector(flesh, carry);
		let pushed = 0;
		for (const collider of near) {
			const f = pushOut(this.point, collider, SKIN_GIVE, this.push);
			if (f > pushed) { pushed = f; this.scratch.copy(this.push); }
		}
		out[at] = this.point.x; out[at + 1] = this.point.y; out[at + 2] = this.point.z;
		if (pushed > 0) {
			// A dent faces the thing that made it: the normal turns toward the push by
			// however hard the vertex was pushed, so the dimple shades as a dimple.
			this.push.set(normals[at]!, normals[at + 1]!, normals[at + 2]!).lerp(this.scratch, pushed);
			if (this.push.lengthSq() > 1e-12) this.push.normalize(); else this.push.copy(this.scratch);
			normals[at] = this.push.x; normals[at + 1] = this.push.y; normals[at + 2] = this.push.z;
		}
	}
}
