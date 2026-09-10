/**
 * Pitch and apparatus dimensions, TDD Rev 1.0 sections 3, 4, 5 and 8.
 *
 * Every number the engine derives a geometric fact from lives here, with its
 * TDD section beside it. The ruleset (engine/ruleset.ts) may override the
 * tunable subset (rotation, throat depth, cinder radius, occupancy) per match;
 * these are the reference values the geometry tests pin.
 */

/** Keep drum outer radius, m (section 4.1: 1.60 m diameter). */
export const KEEP_RADIUS_M = 0.8;
/** Solid roof and upper Halo edge, m (section 4.1 apparatus dimensions). */
export const KEEP_ROOF_HEIGHT_M = 2.0;
export const KEEP_HALO_HEIGHT_M = 2.2;
/** Collar: no entry, r <= 1.5 m (section 3.1). */
export const COLLAR_RADIUS_M = 1.5;
/** Ring: one player per team, 1.5 < r <= 3.0 m (section 3.1). */
export const RING_RADIUS_M = 3.0;
/** Cinder line: scoring boundary and occupancy limit, r <= 8.0 m (section 3.1). */
export const CINDER_RADIUS_M = 8.0;
/**
 * Outer edge of the shelf, 11.0 m (section 10.2: "Shelf shooter, 8-11 m").
 *
 * Not a line on the floor -- section 3.1 draws no zone here -- but the band
 * the two Shelf shooters play in, which is what a commentator means by "on the
 * shelf" and what `pbp/labels.ts` used to carry as a bare 11 of its own.
 */
export const SHELF_RADIUS_M = 11.0;
/** Verge line: reference only, 15.0 m (section 3.1). */
export const VERGE_RADIUS_M = 15.0;
/** Coping inner face, 18.0 m (section 3.1). */
export const PITCH_RADIUS_M = 18.0;
/** Coping height, m (section 3.3). */
export const COPING_HEIGHT_M = 0.9;
/** Substitution gate arc length on the coping, m (section 3.1). */
export const GATE_ARC_M = 4.0;

/** Window aperture, m (section 4.1). */
export const WINDOW_WIDTH_M = 0.45;
export const WINDOW_HEIGHT_M = 0.6;
export const WINDOW_SILL_M = 1.2;
/** Throat depth behind the Window, m (section 4.1). Sets the acceptance cone. */
export const THROAT_DEPTH_M = 0.3;
/** Ball diameter, m (section 5). */
export const BALL_DIAMETER_M = 0.18;

/** Rotation: 1.00 rev/min = 6 deg/s (section 4.1). */
export const ROTATION_DEG_PER_SEC = 6.0;
/**
 * How far a league may turn the Keep, rev/min. Rev 1.0 is 1.00 (section 4.1);
 * section 13.2's Fast Gyre is 1.50 and section 14 suggests trying 1.25, so the
 * designed band is narrow and these are guard rails well outside it rather than
 * a rule. The floor is not zero: section 14.1 does fix the drum, but only for
 * half-Keep shooting drills, and at zero the "time until this bearing opens"
 * geometry divides by a rate of nothing. The ceiling is where the Window sweeps
 * a shooter's whole cone in under a second and long shots stop being a skill.
 */
export const ROTATION_RPM_MIN = 0.05;
export const ROTATION_RPM_MAX = 10;
/** Practical shooting half-angle, deg (section 8.1). */
export const PRACTICAL_HALF_ANGLE_DEG = 30;

/** Spout ejection speed, m/s, and transit window, s (section 4.1). */
export const SPOUT_SPEED_MPS = 1.5;
/** Spout ejection elevation above the horizontal, deg. Zero is the sport as
 * specified: TDD 4.1 ejects the ball "along the Spout axis at ~1.5 m/s as a
 * roll", ground level, and the readable exit line is the point of the lip.
 * A league may angle the lip upward instead; zero keeps the roll exactly as it
 * was, which is what makes this safe to leave in the resolved ruleset. */
export const SPOUT_ELEVATION_DEG = 0;
export const SPOUT_TRANSIT_MIN_S = 1.2;
export const SPOUT_TRANSIT_MAX_S = 1.8;
/** Heading drift of the Spout during transit, deg (section 4.2). */
export const SPOUT_DRIFT_DEG = 9;
/** Ball released at 1.5 m/s must roll >= 3.0 m (section 5). */
export const SPOUT_ROLL_MIN_M = 3.0;

/** Coefficient of restitution off the reference floor / coping (section 5). */
export const BALL_COR = 0.58;

/** Mass, kg (section 5): lighter than a handball to keep the coping rebound playable. */
export const BALL_MASS_KG = 0.4;

/** Inflation, Pa (section 5: 0.40 bar). With the radius, this is the only stiffness the ball has. */
export const BALL_PRESSURE_PA = 40_000;
