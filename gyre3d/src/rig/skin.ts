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
}

export class Skin {
	readonly mesh: T.Mesh;
	readonly soft: SkinOptions["soft"];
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
	private readonly point = new T.Vector3();
	private readonly quat = new T.Quaternion();
	private readonly scratch = new T.Vector3();

	constructor(options: SkinOptions, material: T.Material, parent: T.Object3D) {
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
		if (options.drape) {
			const [held, edge, share = 1] = options.drape;
			for (let k = 0; k < profile.length; k++) {
				const u = Math.max(0, Math.min(1, (profile[k]![0] - held) / (edge - held)));
				this.loose[k] = u * u * (3 - 2 * u) * share;
			}
		}
		for (let k = 0; k < profile.length; k++) {
			const r = profile[k]![1], f = flatten(k);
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
		const geometry = new T.BufferGeometry();
		geometry.setAttribute("position", new T.BufferAttribute(new Float32Array(this.rest.length), 3));
		geometry.setAttribute("normal", new T.BufferAttribute(new Float32Array(this.restNormal.length), 3));
		if (uv) geometry.setAttribute("uv", new T.BufferAttribute(uv, 2));
		geometry.setIndex(indices);
		geometry.boundingSphere = this.bounds = new T.Sphere(new T.Vector3(0, 1, 0), options.bounds ?? 1.6);
		this.mesh = new T.Mesh(geometry, material);
		// A printed number is a transparent panel: casting a solid shadow off one is the
		// number appearing on the floor beside the athlete.
		this.mesh.castShadow = !material.transparent; this.mesh.receiveShadow = true;
		this.mesh.frustumCulled = false;
		parent.add(this.mesh);
	}

	/** `drape` is where the loose edge of this piece is being carried, in the athlete's
	 * own frame; rings take it in proportion to how loose they are. */
	update(curve: Curve, drape?: T.Vector3) {
		const position = this.mesh.geometry.attributes.position as T.BufferAttribute;
		const normal = this.mesh.geometry.attributes.normal as T.BufferAttribute;
		const out = position.array as Float32Array, normals = normal.array as Float32Array;
		for (let k = 0; k < this.rings.length; k++) {
			curve.at(this.rings[k]![0], this.point, this.quat);
			if (drape && this.loose[k]) this.point.addScaledVector(drape, this.loose[k]!);
			const swell = curve.swell ? curve.swell(this.rings[k]![0]) : 1;
			for (let j = 0; j < this.across; j++) {
				const at = (k * this.across + j) * 3;
				this.scratch.set(this.rest[at]! * swell, 0, this.rest[at + 2]! * swell).applyQuaternion(this.quat);
				out[at] = this.point.x + this.scratch.x; out[at + 1] = this.point.y + this.scratch.y; out[at + 2] = this.point.z + this.scratch.z;
				this.scratch.set(this.restNormal[at]!, this.restNormal[at + 1]!, this.restNormal[at + 2]!).applyQuaternion(this.quat);
				normals[at] = this.scratch.x; normals[at + 1] = this.scratch.y; normals[at + 2] = this.scratch.z;
			}
		}
		if (this.capped) {
			const side = this.rings.length * this.across;
			for (const [index, ring] of [[side, 0], [side + 1, this.rings.length - 1]] as const) {
				curve.at(this.rings[ring]![0], this.point, this.quat);
				out[index * 3] = this.point.x; out[index * 3 + 1] = this.point.y; out[index * 3 + 2] = this.point.z;
				this.scratch.set(0, index === side ? -1 : 1, 0).applyQuaternion(this.quat);
				normals[index * 3] = this.scratch.x; normals[index * 3 + 1] = this.scratch.y; normals[index * 3 + 2] = this.scratch.z;
			}
		}
		position.needsUpdate = true; normal.needsUpdate = true;
	}

	/** The soft pass, after `update`: carry the flesh, then press the surface out of
	 * whatever is in it. `tissue` is the flesh's displacement in the athlete's frame and
	 * `colliders` are in that frame too. Nothing at all happens with nothing to do, so
	 * the buffer `update` wrote is the buffer that is drawn. */
	deform(colliders: readonly Collider[], tissue: T.Vector3 | null): void {
		const flesh = tissue && tissue.lengthSq() > 0 ? tissue : null;
		const near: Collider[] = [];
		for (const collider of colliders) {
			boundsOf(collider, this.reach);
			if (this.reach.r === Number.POSITIVE_INFINITY || this.reach.c.distanceTo(this.bounds.center) < this.reach.r + this.bounds.radius) near.push(collider);
		}
		if (!flesh && near.length === 0) return;
		const position = this.mesh.geometry.attributes.position as T.BufferAttribute;
		const normal = this.mesh.geometry.attributes.normal as T.BufferAttribute;
		const out = position.array as Float32Array, normals = normal.array as Float32Array;
		const side = this.rings.length * this.across;
		for (let k = 0; k < this.rings.length; k++) {
			const carry = flesh ? this.belly[k]! : 0;
			for (let j = 0; j < this.across; j++) this.vertex((k * this.across + j) * 3, carry, flesh, near, out, normals);
		}
		if (this.capped) { this.vertex(side * 3, 0, null, near, out, normals); this.vertex((side + 1) * 3, 0, null, near, out, normals); }
		position.needsUpdate = true; normal.needsUpdate = true;
	}
	private readonly reach = { c: new T.Vector3(), r: 0 };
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
