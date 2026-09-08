/** The numbers behind every soft body in the picture.
 *
 * Nothing solid in the picture had any give: the ball met the floor, the coping, the
 * drum and a Warden's palm at fifteen metres a second and left each of them the shape
 * it arrived, and every athlete was rings of a rigid profile rotated per frame. The
 * ball's numbers are not invented: TDD section 5 gives its diameter, its mass, its
 * inflation and its restitution, and a pneumatic ball's stiffness follows from the
 * pressure and the radius alone. Flesh has no TDD number; its constants are declared
 * here, each with the size of the effect it produces, and kept inside the band the eye
 * reads as a body rather than as jelly.
 */
import { BALL_COR, BALL_DIAMETER_M, BALL_MASS_KG, BALL_PRESSURE_PA } from "../../../src/geometry/constants";

export const BALL_RADIUS = BALL_DIAMETER_M / 2;
/** A ball pressed a depth d into a plane has a contact patch a^2 ~ 2 R d, and the
 * inflation over it pushes back with p pi a^2 = 2 pi p R d: a linear spring, N/m. At
 * 0.40 bar on a 90 mm radius that is 22.6 kN/m. */
export const BALL_STIFFNESS = 2 * Math.PI * BALL_PRESSURE_PA * BALL_RADIUS;
/** sqrt(m / k), s: the ball compresses by this many metres per m/s of impact speed
 * (4.2 mm per m/s), and a contact lasts pi times it. */
export const BALL_TIME_SCALE = Math.sqrt(BALL_MASS_KG / BALL_STIFFNESS);
/** How long the ball is on a surface, s: 13 ms, shorter than a frame at any speed. */
export const BALL_CONTACT_SEC = Math.PI * BALL_TIME_SCALE;
const lnE = Math.log(BALL_COR);
/** The damping ratio that loses exactly the restitution's share of energy over one
 * half-cycle: e = exp(-zeta pi / sqrt(1 - zeta^2)), solved for zeta. The ringing after
 * a contact decays at the same ratio, because it is the same spring. */
export const BALL_DAMPING = -lnE / Math.sqrt(Math.PI ** 2 + lnE ** 2);
/** How long a contact is remembered, s: five decay constants of the ringing, after
 * which the residual is under one per cent of the peak and the ledger drops it. */
export const BALL_RING_SEC = 5 * BALL_TIME_SCALE / BALL_DAMPING;
/** A firm one-handed grip on the ball, N. Forty-five newtons on a 22.6 kN/m spring is
 * two millimetres of flattening under the fingers: visible at courtside, not at all
 * from the stand, which is the size of the effect on a real ball. */
export const GRIP_FORCE_N = 45;

/** How far outside a collider a skin vertex starts to give, m. A dent with no band is a
 * hard clip that bites on one frame and lets go on the next; over a centimetre and a
 * bit the pressed surface eases into the pressing one. */
export const SKIN_GIVE = .012;

/** How near a neighbour, a wall or the ball has to be before the body answers it, m. An
 * arm reaches .62 m from the shoulder and the shoulder sits .17 m off the axis, so a
 * neighbour inside 1.1 m is inside an arm swing; further out they are simply nearby. */
export const CROWD_RANGE = 1.1;
/** Disc contact as the engine keeps it (`movement.ts` BODY_DIAMETER_M): crowding is
 * full there because the engine will not let bodies get any closer. */
export const CROWD_CONTACT = .68;
/** How far ahead an athlete reads a ball on its way through them, s, and how far clear
 * of the line the trunk gets, m: a ball's radius plus this. */
export const AVOID_AHEAD = .35;
export const AVOID_MARGIN = .06;
/** How long the trunk takes to come back once the ball is past, s. */
export const AVOID_RECOVER = .30;

export type TissueClass = "firm" | "soft";
/** Flesh as a mass on a spring, per class. The mass is nominal and only the ratio
 * matters: `mass / stiffness` is the lag per unit acceleration, so `firm` is 3.5 mm
 * per g and `soft` 7.4 mm per g, and `sqrt(stiffness / mass)` is the ring rate a
 * footfall excites, 54 rad/s for a thigh (a jiggle of 8.6 Hz, which is what a thigh
 * does) and 37 rad/s for a belly. */
export const TISSUE: Record<TissueClass, { mass: number; stiffness: number; damping: number }> = {
	firm: { mass: .9, stiffness: 2600, damping: .28 },
	soft: { mass: 1.4, stiffness: 1900, damping: .22 },
};
/** The most any band moves, m. A body whose flesh travels further than this is a body
 * in a costume of it; two and a half centimetres is a sprinter's belly at the limit. */
export const MAX_TISSUE = .025;
