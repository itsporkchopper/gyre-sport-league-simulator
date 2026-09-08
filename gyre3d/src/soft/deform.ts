/** Writing a soft body into vertices: the ball's squash and the dents in a skin.
 *
 * `rig/skin.ts` rotates a rigid profile onto a curve and stops; the ball was a
 * `SphereGeometry` placed on its trajectory and never touched again. Both surfaces
 * are rewritten here after they are placed. The ball keeps its rest positions and is
 * rebuilt from them every frame -- scaled along the squash axis, bulged across it so
 * the volume holds, pressed flat where it meets the surface, and dented by whatever
 * collider is in it -- so no deformation ever accumulates. The skin's dent pass lives
 * on `Skin.deform` itself, because it needs the ring layout; this module owns the
 * ball.
 */
import { BufferAttribute, Vector3 } from "three";
import type { BufferGeometry } from "three";
import { pushOut } from "./collide";
import type { Collider } from "./collide";
import { BALL_RADIUS, SKIN_GIVE } from "./constants";
import type { Squash } from "./pneumatic";

const p = new Vector3(), n = new Vector3(), axis = new Vector3();

export class BallSurface {
	private readonly rest: Float32Array;
	private readonly position: BufferAttribute;
	private dirty = false;
	constructor(private readonly geometry: BufferGeometry) {
		this.position = geometry.attributes.position as BufferAttribute;
		this.rest = (this.position.array as Float32Array).slice();
	}
	/** Put the sphere back exactly as it was built. */
	restore(): void {
		if (!this.dirty) return;
		(this.position.array as Float32Array).set(this.rest);
		this.position.needsUpdate = true; this.geometry.computeVertexNormals(); this.dirty = false;
	}
	/** Rebuild the surface from rest for this frame's squash and colliders. `colliders`
	 * are in the ball's own frame (its centre at the origin, unrotated); the caller
	 * subtracts `centre`. */
	apply(squash: Squash, colliders: readonly Collider[], centre: Vector3): void {
		void centre;
		const s = Math.max(-.6, Math.min(.6, squash.depth / BALL_RADIUS));
		if (s === 0 && colliders.length === 0) { this.restore(); return; }
		const out = this.position.array as Float32Array, rest = this.rest;
		axis.copy(squash.axis);
		if (!(axis.lengthSq() > 1e-12)) axis.set(0, 1, 0); else axis.normalize();
		// Pressed into a surface, the ball is a sphere with the contact cap cut flat at
		// R - d from the centre, and the rest of it bulged by just enough to hold the
		// volume the cap took. On the prolate overshoot of the ringing (s < 0) there is
		// no surface: the ball is an ellipsoid stretched along the axis, bulged across.
		const depth = Math.max(0, squash.depth);
		const cap = Math.PI * depth * depth * (3 * BALL_RADIUS - depth) / 3;
		const bulge = Math.cbrt(1 + cap / (4 / 3 * Math.PI * BALL_RADIUS ** 3));
		const floor = -(BALL_RADIUS - depth);
		const along = 1 - s, across = 1 / Math.sqrt(Math.max(.05, along));
		for (let i = 0; i < out.length; i += 3) {
			p.set(rest[i]!, rest[i + 1]!, rest[i + 2]!);
			if (s > 0) {
				p.multiplyScalar(bulge);
				const h = p.dot(axis); if (h < floor) p.addScaledVector(axis, floor - h);
			} else if (s < 0) {
				const d = p.dot(axis);
				p.addScaledVector(axis, -d).multiplyScalar(across).addScaledVector(axis, d * along);
			}
			for (const collider of colliders) pushOut(p, collider, SKIN_GIVE * .5, n);
			out[i] = p.x; out[i + 1] = p.y; out[i + 2] = p.z;
		}
		this.position.needsUpdate = true; this.geometry.computeVertexNormals(); this.dirty = true;
	}
}
