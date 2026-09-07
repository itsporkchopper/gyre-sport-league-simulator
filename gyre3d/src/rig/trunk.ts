/** A tube of stacked rings whose spine is re-solved every frame.
 *
 * The kit used to be three rigid primitives: a lathe for the jersey oriented by the
 * chest, and two cylinders for the shorts oriented by the pelvis, all three hung off
 * the same origin. Two consequences, and both of them are visible on every frame of a
 * run. The trunk could not bend -- a thrower folding thirty degrees at the waist tipped
 * the hips with the ribs, because there was nothing between them -- and the waist
 * sheared: at a sprint's thirteen degrees of counter-rotation the jersey's bottom ring
 * and the shorts' top ring are the same circle rotated against each other about three
 * axes, so the seam opened on one side and the two solids interpenetrated on the other.
 *
 * A ring here carries its own point and its own orientation off `SpineCurve`, so the
 * surface follows the trunk continuously and the jersey and the shorts are rings of the
 * same curve rather than two solids that happen to meet. The profile is rigid in each
 * ring's own frame, so the rest normals are computed once at build time and only
 * rotated per frame -- which is what a skinned mesh does, without the skinning.
 */
import * as T from "three";
import { RIG } from "./dimensions";
import type { SpineCurve } from "./pose";

/** `[height above the pelvis in metres, radius in metres]`, bottom to top. */
export type Profile = readonly (readonly [y: number, r: number])[];

export interface TrunkOptions {
	profile: Profile;
	/** Radial divisions across the arc. */
	radial: number;
	/** How much narrower the trunk is front-to-back than side-to-side. */
	flatten: number;
	/** Arc covered, in radians off the athlete's back. A full tube gets end caps and no
	 * texture coordinates; an arc is a panel -- a number, a stripe -- and gets both. */
	from?: number;
	to?: number;
	/** Which way a panel's texture runs. A number on the back is read from the other
	 * side of the athlete than a number on the chest, so the two arcs run opposite ways
	 * across the viewer even though both are swept the same way round the trunk. */
	flipU?: boolean;
}

export class Trunk {
	readonly mesh: T.Mesh;
	private readonly rings: Profile;
	private readonly radial: number;
	private readonly closed: boolean;
	private readonly cos: Float32Array;
	private readonly sin: Float32Array;
	/** Ring-local rest positions and normals, three floats per vertex. The profile does
	 * not move in the ring's own frame, so neither of these is ever recomputed. */
	private readonly rest: Float32Array;
	private readonly restNormal: Float32Array;
	private readonly point = new T.Vector3();
	private readonly quat = new T.Quaternion();
	private readonly scratch = new T.Vector3();

	constructor(options: TrunkOptions, material: T.Material, parent: T.Object3D) {
		const { profile, radial, flatten } = options;
		const from = options.from ?? 0, to = options.to ?? Math.PI * 2;
		this.rings = profile; this.radial = radial;
		this.closed = to - from >= Math.PI * 2 - 1e-6;
		// A closed tube shares its seam vertex; an arc needs both edges.
		const across = this.closed ? radial : radial + 1;
		this.cos = new Float32Array(across); this.sin = new Float32Array(across);
		for (let j = 0; j < across; j++) {
			const angle = from + (to - from) * (j / radial);
			this.cos[j] = Math.cos(angle); this.sin[j] = Math.sin(angle);
		}
		const side = profile.length * across, caps = this.closed ? 2 : 0;
		this.rest = new Float32Array((side + caps) * 3);
		this.restNormal = new Float32Array((side + caps) * 3);
		const uv = this.closed ? null : new Float32Array(side * 2);
		for (let k = 0; k < profile.length; k++) {
			const [y, r] = profile[k]!;
			// Central differences up the profile give the meridian tangent; the ends take
			// the one-sided difference, so a hem and a collar are shaded like the rest.
			const below = profile[Math.max(0, k - 1)]!, above = profile[Math.min(profile.length - 1, k + 1)]!;
			const dy = above[0] - below[0], dr = above[1] - below[1];
			for (let j = 0; j < across; j++) {
				const at = (k * across + j) * 3, c = this.cos[j]!, s = this.sin[j]!;
				this.rest[at] = r * s; this.rest[at + 1] = 0; this.rest[at + 2] = r * c * flatten;
				// The z scale squashes the surface, so the normal takes the inverse of it.
				const n = new T.Vector3(flatten * s * dy, -flatten * dr, c * dy).normalize();
				this.restNormal[at] = n.x; this.restNormal[at + 1] = n.y; this.restNormal[at + 2] = n.z;
				if (uv) { uv[(k * across + j) * 2] = options.flipU ? 1 - j / radial : j / radial; uv[(k * across + j) * 2 + 1] = k / (profile.length - 1); }
			}
		}
		if (this.closed) {
			for (const [index, sign] of [[side, -1], [side + 1, 1]] as const) this.restNormal[index * 3 + 1] = sign;
		}
		const indices: number[] = [];
		for (let k = 0; k < profile.length - 1; k++) for (let j = 0; j < radial; j++) {
			const a = k * across + j, d = k * across + (j + 1) % across;
			const b = a + across, c = d + across;
			indices.push(a, d, b, d, c, b);
		}
		if (this.closed) {
			const top = profile.length - 1;
			for (let j = 0; j < radial; j++) {
				const next = (j + 1) % across;
				indices.push(side, next, j);
				indices.push(side + 1, top * across + j, top * across + next);
			}
		}
		const geometry = new T.BufferGeometry();
		geometry.setAttribute("position", new T.BufferAttribute(new Float32Array(this.rest.length), 3));
		geometry.setAttribute("normal", new T.BufferAttribute(new Float32Array(this.restNormal.length), 3));
		if (uv) geometry.setAttribute("uv", new T.BufferAttribute(uv, 2));
		geometry.setIndex(indices);
		// Every vertex moves every frame, so the bounds are set once, wide enough for any
		// pose, rather than recomputed. Culling a trunk on a stale sphere is a body that
		// vanishes at the edge of frame.
		geometry.boundingSphere = new T.Sphere(new T.Vector3(0, 1, 0), 1.6);
		this.mesh = new T.Mesh(geometry, material);
		// A printed number is a transparent panel: casting a solid shadow off one is the
		// number appearing on the floor beside the athlete.
		this.mesh.castShadow = !material.transparent; this.mesh.receiveShadow = true;
		this.mesh.frustumCulled = false;
		parent.add(this.mesh);
	}

	update(spine: SpineCurve) {
		const geometry = this.mesh.geometry;
		const position = geometry.attributes.position as T.BufferAttribute;
		const normal = geometry.attributes.normal as T.BufferAttribute;
		const out = position.array as Float32Array, normals = normal.array as Float32Array;
		const across = this.closed ? this.radial : this.radial + 1;
		for (let k = 0; k < this.rings.length; k++) {
			spine.at(this.rings[k]![0] / RIG.torso, this.point, this.quat);
			for (let j = 0; j < across; j++) {
				const at = (k * across + j) * 3;
				this.scratch.set(this.rest[at]!, 0, this.rest[at + 2]!).applyQuaternion(this.quat);
				out[at] = this.point.x + this.scratch.x; out[at + 1] = this.point.y + this.scratch.y; out[at + 2] = this.point.z + this.scratch.z;
				this.scratch.set(this.restNormal[at]!, this.restNormal[at + 1]!, this.restNormal[at + 2]!).applyQuaternion(this.quat);
				normals[at] = this.scratch.x; normals[at + 1] = this.scratch.y; normals[at + 2] = this.scratch.z;
			}
		}
		if (this.closed) {
			const side = this.rings.length * across;
			for (const [index, ring] of [[side, 0], [side + 1, this.rings.length - 1]] as const) {
				spine.at(this.rings[ring]![0] / RIG.torso, this.point, this.quat);
				out[index * 3] = this.point.x; out[index * 3 + 1] = this.point.y; out[index * 3 + 2] = this.point.z;
				this.scratch.set(0, index === side ? -1 : 1, 0).applyQuaternion(this.quat);
				normals[index * 3] = this.scratch.x; normals[index * 3 + 1] = this.scratch.y; normals[index * 3 + 2] = this.scratch.z;
			}
		}
		position.needsUpdate = true; normal.needsUpdate = true;
	}
}

/** The kit, as profiles. The jersey hem hangs over the shorts rather than meeting them
 * at a shared ring: a seam that is covered cannot open, whatever the trunk does. */
export const JERSEY: Profile = [
	[.020, .1815], [.062, .1742], [.130, .1722], [.210, .1810], [.288, .1962], [.358, .2082],
	[.418, .2158], [.462, .2152], [.502, .2062], [.532, .1862], [.556, .1400], [.578, .0820],
];
export const SHORTS: Profile = [
	[-.238, .1748], [-.214, .1862], [-.170, .1958], [-.112, .1930],
	[-.052, .1812], [.000, .1682], [.058, .1632], [.112, .1620],
];
/** The panel a number is printed on, front and back. A flat plane floating a centimetre
 * off a curved chest is the oldest tell in the book; the print is a strip of the trunk
 * itself, four millimetres proud of the jersey it is printed on, so it wraps the ribs
 * and bends with them. */
export const numberPanel = (back: boolean): TrunkOptions => back
	? { profile: [[.284, .1997], [.314, .2043], [.344, .2098], [.374, .2142], [.404, .2185]], radial: 14, flatten: .66, from: -.56, to: .56, flipU: true }
	: { profile: [[.312, .2043], [.348, .2105], [.384, .2154]], radial: 12, flatten: .66, from: Math.PI - .40, to: Math.PI + .40 };
