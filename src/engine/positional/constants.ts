/**
 * Positional engine calibration knobs.
 *
 * One flat file, banner-organised, every value with the TDD section or the
 * measurement that motivated it. Anchors flagged MEASURED false are the first
 * numbers `calibrate:match` re-centres. Geometry constants live in
 * geometry/constants.ts and are never duplicated here.
 */

// --- Clock and loop structure -------------------------------------------------
/**
 * The simulation rate, Hz. One fixed tick everywhere: play, stoppage
 * procedures, the interval and the shootout all step by DT, so a paced
 * consumer maps wall time onto whole ticks and a headless run is the same
 * ticks without the pacing. Instants of interest (a ball arrival, an action
 * end, the possession clock) resolve on the first tick at or past them; the
 * only shortened tick is the last of a Turn, so the Turn ends on its length
 * exactly (law 1.1). Fifty updates per second keep a rolling ball and a
 * sprinting player inside their contact envelopes without substep tuning
 * and give a renderer a frame every 20 ms.
 */
export const SIM_HZ = 50;
/** The fixed timestep, s. */
export const DT = 1 / SIM_HZ;
/** Hard guard per Turn: a livelock throws with diagnostics rather than spinning. A 900 s Turn is 45,000 running ticks plus its stoppages. */
export const MAX_TICKS_PER_TURN = 120_000;

// --- Renderable ball motion -------------------------------------------------------
/** Earth gravity, m/s^2; flight heights follow the ballistic model in TDD 8.4.
 * This is the DEFAULT only: the live value is `rs.gravityMps2`, and every
 * production launch, arc and leap reads it off the ruleset rather than off
 * this constant. The constant stays because a default has to live somewhere
 * and because the physics helpers keep it as their parameter default, which is
 * what lets their unit tests go on omitting the argument. */
export const BALL_GRAVITY = 9.81;
/** Lunar surface gravity, m/s^2. The preset behind the league's moon-physics
 * setting: one sixth of Earth, so a shot hangs two and a half times as long and
 * a leap goes six times as high for the same push off the floor. Not a TDD
 * number -- the sport is specified on Earth -- which is exactly why it is a
 * setting and not a rule. */
export const MOON_GRAVITY = 1.62;
/** Neutral hand attachment height; release animation may lower it for a roll. */
export const BALL_HAND_HEIGHT = 1.7;
/** Time to gather a caught or loose ball into the hands before the next decision. */
export const BALL_GATHER_SECONDS = 0.25;
/** Reach envelope around a player's body, m, with the reach attribute scaling the arm extension. */
export const BALL_CONTACT_REACH_BASE = 0.55;
export const BALL_CONTACT_REACH_GAIN = 0.45;
/** Maximum reachable ball height, m, including raised arms but not invented jumps. */
export const BALL_CONTACT_HEIGHT_BASE = 1.9;
export const BALL_CONTACT_HEIGHT_GAIN = 0.8;
/** Ground collision substeps keep a fast rolling ball from crossing a solid surface in one tick. */
export const BALL_GROUND_HZ = 120;

// --- Movement ---------------------------------------------------------------------
/** Defending Anchor's lead over the projected Spout bearing per unit of anchorEarly above its centre 0.6, deg. */
export const ANCHOR_LEAD_DEG = 30;
/** Standoff a marker keeps from a shelf shooter, m, and how much a hot hand tightens it. */
export const MARK_STANDOFF = 1.6;
export const HOT_MARK_TIGHTEN = 0.6;
/** Sprint speed of a fresh player with speed 100, m/s. */
export const SPRINT_SPEED = 7.5;
/** vmax = SPRINT_SPEED * speedCap(fatigue) * (SPEED_FLOOR + (1 - SPEED_FLOOR) * speed/100). */
export const SPEED_FLOOR = 0.45;
/** amax = ACCEL_BASE + ACCEL_GAIN * acceleration/100, m/s^2. */
export const ACCEL_BASE = 3;
export const ACCEL_GAIN = 4;
/** Lateral cap inside the Ring, m/s: RING_SPEED_BASE + RING_SPEED_GAIN * lateral/100. */
export const RING_SPEED_BASE = 2.5;
export const RING_SPEED_GAIN = 2.0;
/** Arrival tolerance, m. */
export const ARRIVE_TOL = 0.3;
/** Carrier walking speed while in possession (steps are a resource, 3.3), m/s. */
export const CARRY_SPEED_MULT = 0.75;
/** Metres per step for the four-step count (3.3). */
export const STEP_LENGTH = 0.9;
/** Players never enter the Collar; the movement integrator clamps at this radius. */
export const COLLAR_CLEARANCE = 0.08;
/** Body disc for separation and avoidance, m: 0.65 m shoulders plus interpolation clearance; at DT a sprinter covers 0.15 m per step, so contact resolves before bodies cross. */
export const BODY_DIAMETER_M = 0.68;
/** Waypoint clearance outside a forbidden disk when routing around it, m. */
export const ROUTE_CLEARANCE_M = 0.55;
/** How far inside (entering) or outside (leaving) the pitch edge a gate transition completes, m. */
export const GATE_CLEARANCE_M = 0.35;
/** What an athlete owing a landing can do with the floor: not nothing, a body still has its momentum, but not drive off it either, which is the whole price of a leap. Share of amax. */
export const ROOTED_ACCEL = 0.25;
/** Predictive avoidance looks this far ahead for the closest approach, s; a runner reads a step and a half of another body's travel, not his whole route. Only a body that can close to the clearance within the horizon is read at all. */
export const AVOID_HORIZON_SEC = 0.8;
/** Closest approach nearer than a body plus this margin is a collision course, m. */
export const AVOID_MARGIN_M = 0.2;
/** Lateral steer at a certain collision with no time left, m/s; scaled down by clearance and by time to the approach. */
export const AVOID_STEER = 2.5;
/** A body moving across the desired heading faster than this is crossing, m/s: it is passed behind, on the side it is leaving. */
export const AVOID_CROSSING_SPEED = 0.5;
/** A closest approach whose lateral offset is below this is dead ahead, m: the side then comes from the id convention. */
export const AVOID_DEAD_AHEAD_M = 0.05;
/** Short-range repulsion: bodies nearer than the range push apart at up to REPULSE_SPEED, m and m/s. Pre-contact yielding so bodies slow before they meet. */
export const REPULSE_RANGE_M = 1.3;
export const REPULSE_SPEED = 1.5;
/** Line awareness: the radial speed into a line the player cannot cross is capped by the braking distance to it; margin kept from the coping, m. */
export const COPING_MARGIN_M = 0.2;
/** Spacing: every off-ball attacker chooses among five points along his arc. Quadratic pull back to the formation point at full tolerance; a teammate standing on the point (crowding 1.0) is worth the whole tolerance. */
export const FORMATION_PULL = 0.25;
/** A teammate nearer than this crowds the candidate, m; the penalty is quadratic in the shortfall. Two shooters of the double shelf sit 3 m apart (10.3), so the formation itself is never crowded. */
export const SPACING_M = 2.5;
/** Weight of the crowding term at the laneReading centre, and its swing per unit z50(laneReading): the derived key that carries raw positioning and anticipation across the seam. */
export const SPACING_W = 1.0;
export const SPACING_SWING = 1.0;
/** Weight of an occluded lane from the carrier at the vision centre, and its swing per unit z50(vision). */
export const LANE_W = 0.35;
export const LANE_SWING = 1.0;
/** An opponent within this of the lane between the carrier and the candidate occludes it, m (half a lane defender's reach margin, pass.ts). */
export const LANE_WIDTH_M = 0.9;
/** Penalty for the nearest opponent on the candidate, full at contact, zero at MARK_RANGE_M. */
export const MARK_AVOID = 0.3;
export const MARK_RANGE_M = 2.0;
/** A new spacing point must beat the current one by this; re-evaluated this often, s. */
export const SPACING_HYSTERESIS = 0.05;
export const SPACING_EVAL_SEC = 0.6;
/** Closing lead: a defender closes a moving man this far ahead of him at the laneReading centre, s, with this swing per unit z50; scaled by distance to the man over this range so a defender in contact does not overshoot a man about to stop. */
export const CLOSE_LEAD_SEC = 0.35;
export const CLOSE_LEAD_SWING = 0.8;
export const CLOSE_LEAD_RANGE_M = 3;

// --- Decision ----------------------------------------------------------------------
/** Reaction delay before the first decision after a catch, s: base minus decision. */
export const REACT_BASE = 0.55;
export const REACT_GAIN = 0.3;
/** Softmax temperature terms (design 12.4). */
export const TEMP_BASE = 0.16;
export const TEMP_COMPOSURE = 0.3;
export const TEMP_FATIGUE = 0.25;
export const TEMP_CLOCK = 0.6;
export const TEMP_DEFICIT = 0.22;
export const TEMP_MIN = 0.12;
export const TEMP_MAX = 1.8;
/** Subjective probability noise sd at windowTiming 0. */
export const P_EST_NOISE = 0.2;
/** Openness of a location decays from 1 (open now) to this at OPENNESS_HORIZON seconds. */
export const OPENNESS_FLOOR = 0.35;
export const OPENNESS_HORIZON = 20;
/** Cost of a turnover in EV units: minus the measured opponent points per possession. */
export const PPR_ANCHOR = 0.8; // MEASURED: false
/** Hold duration when the carrier waits for the cone, s. */
export const HOLD_STEP = 0.8;
/** Below this many seconds left in the possession only releasing actions remain. */
export const FORCED_RELEASE_SEC = 0.35;
/** Tempo lever (coach profile): EV bonus on holding at tempo 0 and on shooting early at tempo 1, mean-zero at 0.5. */
export const TEMPO_HOLD_EV = 0.08;
export const TEMPO_EARLY_EV = 0.06;
/** Value scale of a shot in EV units per point. */
export const EV_PER_POINT = 1.0;
/** EV penalty per unit of risk at riskPosture 1. */
export const RISK_UNIT = 0.35;
/** Bias toward releasing early so possessions do not all run to the four-second limit. */
export const HOLD_EV_PENALTY = 0.06;
/** Probability a carrier at the forced-release point freezes and takes the seconds violation, at decision centre. */
export const FREEZE_P = 0.12;
/** Chance a defender within a metre takes a released ball before its owner recovers it (3.4), at security centre. */
export const RELEASE_STEAL_P = 0.2;
/** Logit penalty on a pass to a receiver with a defender within MARKED_RANGE, scaled by that defender's shadowing. */
export const PASS_MARKED = 0.5;
export const MARKED_RANGE = 1.8;
/** Shadowing swing on marking and blocking logits, per rating point. */
export const SHADOW_SKILL = 0.04;
/** Window-reading swing on the shot EV by edge: readers shoot early into the cone (8.3). */
export const READ_EDGE_EV = 0.3;
/** Vision bonus on pass EV per unit z50: playmakers see the pass. */
export const VISION_EV = 0.02;
/** Vision lowers the perceived risk of a pass (the playmaker sees the lane), per unit z50. */
export const VISION_RISK = 0;
/** Work-rate swing on chase speed. */
export const WORKRATE_CHASE = 0.4;
/** Ground-ball skill swing on chase speed. */
export const GROUNDBALL_CHASE = 1.6;
/**
 * The loose-ball chase multiplier: base, floor and ceiling.
 *
 * This was `min(1, 1 + swings)`, which made the whole lever a penalty - a
 * player above the centre in workRate or groundBall got nothing at all, which
 * is why neither attribute could move its own Spout claim. Raising the ceiling
 * above 1 is not the fix: a chaser would then outrun his own sprint speed, and
 * `movementRealism.test.ts` rightly refuses that. So the base sits BELOW the
 * cap instead. Nobody chases a bouncing ball at a clean sprint - you are
 * reading the bounce and adjusting your feet - and what ground-ball skill buys
 * is the right to do it at something near full speed. Roughly a standard
 * deviation above the role centre reaches the cap; the floor is a long way
 * below, because being slow to a loose ball costs more than being quick gains.
 */
export const CHASE_MULT_BASE = 0.9;
export const CHASE_MULT_MIN = 0.68;
export const CHASE_MULT_MAX = 1.0;
/** Fixed EV cost of any pass: a pass is a risk and a beat, not free. */
export const PASS_EV_COST = 0.35;
/** Ground-contest pushing foul probability at discipline centre. */
export const GROUND_FOUL_P = 0.01;
/** EV penalty on a wall pass outside a Wall-and-go call. */
export const WALL_PASS_EV_PENALTY = 0.15;
/**
 * Share of deliberate releases (3.4) the releasing side gets back.
 *
 * MEASURED: 53.8% over 10 matches, seed "gyre", 2026-09-07 -- a released ball is
 * a loose ball and the floor does not care who put it there. The option was
 * priced at a flat -0.05, which is what it costs to bend down, not what it costs
 * to lose the ball half the time. Before AI 2 gave every carrier an assigned
 * marker the gate (`nearestDef < 1.2`) almost never opened and the price never
 * mattered: 1.4 releases a match at a326b33 against 50.7 now.
 */
export const RELEASE_KEEP_P = 0.54;

// --- Shot model (design 12.5) ------------------------------------------------------
/**
 * Player intelligence (AI 2). Every lever below is the identity at the
 * population centre of the attribute that drives it, so the population
 * effect is symmetric; see docs/superpowers/specs/2026-09-06-ai-tactics-2-design.md.
 */
/** Marker drift toward the leading edge at the shadowing centre, deg (10.3: "defenders naturally drift toward where the Window is going"). */
export const MARK_DRIFT_DEG = 4;
/** Drift swing per unit z50(shadowing); a good shadower does not drift, a poor one drifts more. */
export const MARK_DRIFT_SWING = 1.5;
/** Share of the drift that applies when the mark is not on the trailing half of the cone. */
export const MARK_DRIFT_OUTSIDE = 0.3;
/** Seconds a marker leads (or, below centre, lags) a moving mark per unit z50(shadowing). */
export const MARK_LEAD_SEC = 0.6;
/** Cost of a cross-role mark (a Pivot on a shooter) in the assignment, threat units: shooters mark shooters by default (10.2). */
export const MARK_MISMATCH_COST = 2;
/** Threat gain of a hot hand and of the coach's exploit target, rating points. */
export const HOT_THREAT_GAIN = 20;
export const EXPLOIT_THREAT = 15;
/** Getting open: cut size along the arc, deg; the marker range that triggers a cut; how often a cut is re-evaluated, s. */
export const CUT_DEG = 12;
export const CUT_TRIGGER_M = 0.4;
export const CUT_EVAL_SEC = 1.0;
/** Seconds a shooter at windowTiming 0 cuts early; mean-zero at the centre. */
export const CUT_EARLY_SEC = 3;
/** A new cut must beat the current target by this much of its value. */
export const CUT_HYSTERESIS = 0.06;
/** Value bonus on a cut by the shooter marked by the coach's exploit target. */
export const EXPLOIT_CUT_BONUS = 0.1;
/** Help defence: the carrier's nearest defender is beyond this, m, before a helper closes; reaction time at the laneReading centre, s. */
export const HELP_TRIGGER_M = 1.6;
export const HELP_REACT_SEC = 0.6;
/** Warden shade per unit of the shooter's edge tendency, deg. */
export const EDGE_SHADE_DEG = 8;
/** Reacquire after the attacking side switches bands (10.3): duration at the laneReading centre, s, its swing, and the block logit penalty. */
export const REACQUIRE_SEC = 3;
export const REACQUIRE_SWING = 1.0;
export const BLOCK_REACQUIRE = 0.8;
/** An eager coach switches bands when the shelf opens within this many seconds. */
export const BAND_TIMING_SEC = 6;
/** Clock management: window before a Turn end, s; seconds the opponent needs to answer; EV terms at full posture. */
export const CLOCK_WINDOW_SEC = 40;
export const OPP_ANSWER_SEC = 12;
export const CLOCK_HOLD_EV = 0.12;
export const CLOCK_HURRY_EV = 0.12;
/** Foul trouble: contest damping for a defender on one major at foulDiscipline 1; the attack's drive and receiver bonuses against him. */
export const FOUL_TROUBLE_DAMP = 0.5;
export const FOUL_BAIT_EV = 0.08;
export const FOUL_BAIT_RECEIVER = 0.1;
/** Two-beat lookahead: discount on the receiver's best next pass at the vision centre and its swing per unit z50. */
export const LOOKAHEAD_BASE = 0.6;
export const VISION_LOOKAHEAD = 0.5;
/** Exploit target: receiver bias on the man marked by the coach's exploit slot. */
export const EXPLOIT_RECEIVER_BIAS = 0.12;
/** Impose cost of a mid-Turn formation change: extra rush lead, s, and the botch multiplier on procedures, for two possessions. */
export const REORGANISE_LEAD_SEC = 4;
export const REORGANISE_BOTCH_MULT = 1.5;
export const REORGANISE_POSSESSIONS = 2;

/**
 * Angular placement error, radians, at shotAccuracy centre: placement sd in
 * metres is this times the distance, so a 4 m jab is far more forgiving than
 * a 12 m lob (8.4: "the two-point shot is a lob and the one-point shot a jab").
 */
export const AIM_SIGMA_RAD = 0.025;
export const AIM_SIGMA_SWING = 0.011;
/** Aim error grows by this extra fraction per metre beyond the comfortable range (the lob gets wild). */
export const AIM_SD_DISTANCE_GROWTH = 0.04;
/** Comfortable range, m: RANGE_BASE + RANGE_GAIN * shotRange/100. */
export const RANGE_BASE = 6;
export const RANGE_GAIN = 8;
/** Warden reach over the Collar, m: REACH_BASE + REACH_GAIN * reach/100. */
export const REACH_BASE = 0.9;
export const REACH_GAIN = 0.5;
/** A defender within this distance of the shot line near the shooter is a candidate blocker. */
export const BLOCK_OTHER_RANGE = 1.5;
/** The defending Warden rests when the carrier is further than this from the heading (the accordion, 10.2). */
export const WARDEN_REST_OFFSET_DEG = 70;
/** The defending Warden retargets only when the wanted bearing moves by more than this. */
export const WARDEN_TARGET_HYSTERESIS_DEG = 6;
/** A shot below this make probability is not considered unless the carrier must release. */
export const SHOT_MIN_P = 0.12;
/** Shot decisions consider only positions this far inside the limit cone. */
export const SHOT_CONE_MARGIN_DEG = 4;

// --- Pass model --------------------------------------------------------------------
/** Passes beyond this distance carry growing release error (PASS_DISTANCE_GROWTH). */
export const PASS_DISTANCE_FREE = 6;
/** Lane corridor half-width, m. */
export const LANE_HALF_WIDTH = 1.6;
/** Passes longer than this are not considered (a throw across the pitch is a turnover waiting to happen). */
export const PASS_MAX_M = 16;
/** A lane passing closer than this to the axis hits the drum (4.1: 2 m tall, no lob over it). */
export const KEEP_LANE_CLEARANCE = 1.1;
/** Pass release speed, m/s. */
export const PASS_SPEED = 12;

// --- Contests ----------------------------------------------------------------------
/** Strip hazard per second while a defender is within STRIP_RANGE of the carrier. */
export const STRIP_RATE = 0.06;
export const STRIP_RANGE = 1.0;
export const STRIP_SKILL = 0.12;
/** Share of strip attempts that come away with the ball (the rest are pure contact). */
export const STRIP_SUCCESS = 0.4;
/** Foul probability per strip attempt at discipline centre. */
export const STRIP_FOUL_P = 0.08;
/** Ground-ball pickup radius, m, at groundBall centre, plus its skill swing. */
export const PICKUP_RADIUS = 0.7;
export const PICKUP_RADIUS_SWING = 1.5;
/**
 * Two arrivals "within a beat" contest a ground ball (7.2). The beat is a
 * physical window: a player who reaches pickup range within it at his
 * current velocity is a contestant. Before the fixed step the window was
 * implicitly one tick (0.1 s with a ball on the ground), and at 0.02 s the
 * first body across the line took every loose ball uncontested, which
 * amplified pace and positioning over ground-ball skill and strength.
 */
export const PICKUP_BEAT_SEC = 0.1;
/** Contested Spout: an opponent within this distance of the collector at pickup. */
export const SPOUT_CONTEST_RANGE = 1.5;
/** Ground-ball rolling deceleration for dropped balls, m/s^2 (the Spout roll uses SPOUT_DECEL). */
export const GROUND_DECEL = 1.5;
/** Spout roll deceleration so the ball stops about 3.5 m out (section 5 requires >= 3 m). */
export const SPOUT_DECEL = 0.32;
/** Dead rebound off the drum exterior retains this fraction of speed (4.1 matte finish). */
export const DRUM_REBOUND = 0.25;

// --- Fouls -------------------------------------------------------------------------
/** Marking hazard per second while within MARK_FOUL_RANGE of an attacker inside the cone. */
export const MARK_FOUL_RATE = 0.0007;
export const MARK_FOUL_RANGE = 1.0;
/** Warden-contact hazard per second while an opponent is within WARDEN_CONTACT_RANGE of the Warden. */
export const WARDEN_CONTACT_RATE = 0.002;
export const WARDEN_CONTACT_RANGE = 0.6;
/** Plugging probability per Warden reach-block at discipline centre. */
export const PLUG_P = 0.03;
/** Crowding: probability a rushed player crosses an over-occupied line at discipline centre. */
export const CROWD_CROSS_P = 0.04;
/** High contact per strip attempt. */
export const HIGH_CONTACT_P = 0.002;
/** Discipline swing on every foul probability. */
export const FOUL_DISCIPLINE_SWING = 2.0;
/** Aggression multiplier range on contest fouls. */
export const FOUL_AGGRESSION_GAIN = 1.0;

// --- Spout and restarts ------------------------------------------------------------
export const TRANSIT_SD = 0.12;
/** Free pass: opponents at least this far away (9.1). */
export const FREE_PASS_CLEARANCE = 3.0;
/** Occupancy suspension after a Still Shot or contested Spout, s (9.3, 9.4). */
export const OCCUPANCY_SUSPENSION = 3.0;
/** Still Shot make logit at stillShot centre (about 0.75). */
export const STILL_BASE = 1.1;
export const STILL_SKILL = 0.08;
/**
 * Still Shot procedure floor, s (9.4: the shooter has five seconds from the whistle
 * to throw). It does not advance the match clock, and it is a floor rather than the
 * cost of the whole procedure: everything in a Still Shot that takes real time --
 * the walk out to the Cinder line, the Keep turning its Window onto the shooter, an
 * excluded athlete leaving the pitch -- already gates the restart on its own. A floor
 * longer than that setup is not procedure, it is dead air, and it is spent with every
 * athlete parked on a mark: at twenty this stopped the broadcast for fifteen seconds
 * of standing still on every major foul.
 */
export const STILL_SHOT_WALL_SEC = 5;
/** Advantage window, s (8.2). */
export const ADVANTAGE_SEC = 4;
/** Clutch composure swing on shot logits in the last 3 minutes within 3 points. */
export const CLUTCH_SWING = 0.25;
export const CLUTCH_SECONDS = 180;
export const CLUTCH_MARGIN = 3;

// --- Restart geometry --------------------------------------------------------------
/** Spin lineup radius (2.2: on or outside the Verge line). */
export const SPIN_RADIUS = 15.5;
/** Substitution gate arc half-angle, deg, at the coping (3.1: 4 m arc at 18 m). */
export const GATE_HALF_ANGLE = 6.4;
/** Seconds after a botched hand-off or sub before the state machine gives up. */
export const PROCEDURE_TIMEOUT = 8;

// --- Calibration anchors (design 12.5) -----------------------------------------------
/**
 * Reference make probabilities of the shot model, at the fixture population's
 * attributes, dead centre on the heading, the Warden on the shot line at the
 * Ring. MEASURED: engine 0.3.0, `node --run probe:physics -- --n 600`,
 * 2026-09-06 -- these are readings of the flight resolver, not inputs to it.
 * `probePhysics.test.ts` pins them.
 */
export const ANCHOR_P_9M_OPEN = 0.43;
export const ANCHOR_P_9M_WARDEN = 0.185;
export const ANCHOR_P_4M_JAB = 0.31;

/**
 * Execution and hands (engine 0.3, physics-first ball).
 *
 * Randomness lives only where a human executes: the release (yaw, pitch,
 * speed) and the quality of a hand on a ball. Everything between is geometry.
 * Every lever below is the identity at the measured centre of the attribute
 * that drives it (invariant 8); the base values are the ones calibration
 * re-centres. Angles in radians, speeds as fractions, times in seconds.
 */
/** Shot pitch (elevation) error sd at the jab/lob skill centre and its swing per unit z50. */
export const SHOT_PITCH_SD = 0.009;
export const SHOT_PITCH_SWING = 0.005;
/** Shot speed error sd as a fraction of the release speed, and its swing on lobShot. */
export const SHOT_SPEED_SD = 0.02;
export const SHOT_SPEED_SWING = 0.012;
/** Pitch and speed error growth per metre beyond the comfortable range (8.4: the lob gets wild). */
export const SHOT_RANGE_GROWTH = 0.06;
/** Share of the required Window lead a shooter compensates at the windowTiming centre, and its swing (8.3). */
export const LEAD_COMP = 0.85;
export const LEAD_COMP_SWING = 0.5;
/** Pass yaw error sd at the passAccuracy centre, its swing, and its growth per metre beyond PASS_DISTANCE_FREE. */
export const PASS_YAW_SD = 0.026;
export const PASS_YAW_SWING = 0.012;
export const PASS_DISTANCE_GROWTH = 0.05;
/** Pass pitch and speed error sd, and the swing of both on passAccuracy (throwTouch reaches it through the passing composite). */
export const PASS_PITCH_SD = 0.02;
export const PASS_SPEED_SD = 0.04;
export const TOUCH_SWING = 0.4;
/** Extra yaw error per m/s of the receiver's speed: leading a runner is harder than hitting a standing man. */
export const PASS_LEAD_ERR = 0.003;
/** A receiver this close to the coping is passed to low, at PASS_VERGE_AIM rather than hand height: a miss at hand height by the Verge clears the 0.9 m wall. */
export const PASS_VERGE_BAND = 2;
export const PASS_VERGE_AIM = 1.2;
/** Wall pass: yaw error multiplier at the wallPass centre and its swing; the coping is aimed at this height. */
export const WALL_YAW_MULT = 1.6;
export const WALL_SKILL_SWING = 0.5;
export const WALL_AIM_HEIGHT = 0.55;
/** Share of the tangential velocity a coping bounce keeps (the normal share is BALL_COR, section 5). */
export const WALL_TANGENT = 0.85;
/** Still Shot yaw error sd at the stillShot centre and its swing; pitch and speed use the shot terms at range. */
export const STILL_YAW_SD = 0.012;
export const STILL_YAW_SWING = 0.005;
/** Warden reaction to a release at the blockTiming centre, its swing, and the shooter's wind-up the Warden reads before release at the quickRelease centre. */
export const REACT_BLOCK = 0.32;
export const REACT_BLOCK_SWING = 0.12;
export const WINDUP_SEC = 0.12;
export const WINDUP_SWING = 0.1;
/** Other defenders' reaction to a shot near them. */
export const REACT_BLOCK_OTHER = 0.42;
/** Lane reaction to a pass release at the laneReading centre and its swing. */
export const REACT_LANE = 0.35;
export const REACT_LANE_SWING = 0.15;
/** Hand travel speed toward the crossing point, m/s, and how far out the hands already are when a player is set. */
export const HAND_SPEED = 5;
export const HAND_UP_M = 0.5;
/** A defender within this range of the shooter has his hands up already and reacts in ENGAGED_REACT rather than REACT_BLOCK_OTHER. */
export const ENGAGED_RANGE = 1.5;
export const ENGAGED_REACT = 0.05;
/** Hand placement error at the crossing point, m: base at the blockTiming centre, swing, and the extra for a rushed hand. */
export const HAND_SD = 0.27;
export const HAND_SD_SWING = 0.08;
export const HAND_LATE_SD = 0.35;
/** A hand thrust into a passing lane lands less precisely than a set Warden's: its base placement error, m. */
export const LANE_HAND_SD = 0.45;
/** A hand with this much spare time is settled; less is rushed in proportion. */
export const HAND_SETTLE_SEC = 0.2;
/** A Warden with a shooter inside this range (the Cinder) is set: arm out over the Collar and moving on the release, not after a read (5.4). */
export const WARDEN_SET_RANGE = 8;
/** Extra share of hand placement error while a Warden is reacquiring after a band switch (10.3). A set Warden's reaction is already zero, so REACQUIRE_SEC could not reach him through blockReactionSec; the cost of not knowing who he is on has to land on the hand, not the clock. */
export const REACQUIRE_HAND = 0.5;
/** Floor bounces a pass may take before it is a ground ball; the horizontal share a bounce keeps (section 5). */
export const PASS_BOUNCES = 2;
export const BOUNCE_TANGENT = 0.8;
/** Palm radius (a block or a deflection) and fingertip radius (a tip) about the hand's centre, m. */
export const PALM_R = 0.11;
export const FINGER_R = 0.24;
/** Restitution of a palmed ball and the tangential share it keeps; a tip adds this much random deflection, rad. */
export const BLOCK_COR = 0.35;
export const BLOCK_TANGENT = 0.6;
export const TIP_DEFLECT_RAD = 0.15;
/** A fumbled ball comes off the hands at this share of its speed. */
export const FUMBLE_COR = 0.3;
/** Catch quality logit: base at the catching centre, skill per rating point, cost per m/s of ball speed above CATCH_EASY_SPEED relative to the hands, per metre outside the comfortable height band about CATCH_IDEAL_HEIGHT, for a moving receiver, and for a marker within MARKED_RANGE. */
export const CATCH_BASE = 3.9;
export const CATCH_SKILL = 0.04;
export const CATCH_SPEED = 0.12;
export const CATCH_EASY_SPEED = 9;
export const CATCH_HEIGHT = 1.5;
export const CATCH_IDEAL_HEIGHT = 1.5;
export const CATCH_BAND = 0.45;
export const CATCH_MOVING = 0.3;
export const CATCH_MARKED = 0.5;
/**
 * The catch, read off the hands.
 *
 * Until this banner a catch was one draw at the first instant the ball touched the
 * reach cylinder: every catch was taken at the fingertips, a receiver had no front,
 * one marker counted, and a ball either stayed cleanly or was gone. The terms below
 * price the posture the contact instant implies and grade what the hands did with it.
 */
/** The receiver's speed at which the moving penalty is whole, m/s. Below it the penalty
 * is proportional: a receiver drifting onto his point at a metre a second is not a
 * receiver at full stride, and the old flag charged them the same. */
export const CATCH_STRIDE_SPEED = 4;
/** Logit cost of a ball arriving from behind the eyes (blind 1): the over-the-shoulder
 * catch. A standing receiver faces the ball and is never blind. */
export const CATCH_BLIND = 0.9;
/** Logit cost of a full-stretch, one-handed ball (extension 1) over a two-handed one, and
 * the extension (share of the reach radius) inside which both hands get to the ball. */
export const CATCH_STRETCH = 1.2;
export const CATCH_TWO_HAND = 0.6;
/** Traffic is the sum of every marker's closeness inside MARKED_RANGE, capped here: a
 * third body adds less than the second. */
export const CATCH_TRAFFIC_CAP = 1.6;
/** Logit cost of a ball nobody threw to him: a rebound, a knock-down, a bobble, taken in
 * the air off a read rather than a route. */
export const CATCH_LOOSE = 0.8;
/** How far below the hold logit the clean logit sits: the share of held balls that are
 * bobbled. At the centre and an easy ball one held catch in thirty; over a match, with
 * the posture terms in, about one in ten (probe:catching, 20 matches: 18% at 1.6). */
export const CATCH_CLEAN_MARGIN = 1.1;
/** A bobbled ball's gather, s, against BALL_GATHER_SECONDS for a clean one; and the extra
 * gather per unit of extension, s, for bringing a one-handed ball in to the body. */
export const CATCH_BOBBLE_GATHER = 0.55;
export const CATCH_STRETCH_GATHER = 0.12;
/** The strip hazard multiplier while the carrier is still bobbling the ball. */
export const CATCH_BOBBLE_STRIP = 2.5;
/** How high a bobbled ball leaves the hands over the gather, m: what the picture draws. */
export const CATCH_BOBBLE_POP = 0.22;
/** Seconds before the athlete a ball just came off may go for it again: the juggle. */
export const CATCH_JUGGLE_REACT = 0.12;
/** Intercept quality: logit of a clean take at the interception centre, per rating point, and the share of failed takes that knock the ball down. */
export const INTERCEPT_BASE = -1.1;
export const INTERCEPT_SKILL = 0.04;
export const INTERCEPT_KNOCK = 0.5;
/** Softness of the estimator's reach races, s: the physics is a step, the price is a logistic. */
export const RACE_SOFT = 0.05;

/**
 * The leap (TDD 6.5).
 *
 * The engine had no vertical at all. A ball above BALL_CONTACT_HEIGHT passed
 * over every athlete standing under it -- sixteen per cent of all flight time,
 * about thirty-five balls a match with a player already in the right place --
 * and section 6.5, a law entirely about jumping, had nothing to rule on.
 *
 * A leap here is one commitment and one price. The commitment is made a half
 * airtime before the hands are wanted, off a read the athlete has already had
 * to make, and it cannot be taken back: an athlete in the air steers nothing.
 * The price is the beat owed on landing and a hand that places worse at full
 * stretch than it does over a planted foot. Nobody leaps for a ball they could
 * have taken standing, which is what keeps the layer off the ninety-eight per
 * cent of contests that were already right.
 */
/** How far off the floor a leap takes the hands, m, at a zero and a full
 * acceleration rating. A game leap is a timed one, not a maximal one: an
 * athlete's standing vertical is higher than the top of this range. */
export const LEAP_REACH_BASE = 0.26;
export const LEAP_REACH_GAIN = 0.34;
/** The crouch a leap is loaded out of, s. A hand does not go up through the
 * ceiling on the same instant it decides to, and below this much warning the
 * ball is simply over the athlete. */
export const LEAP_LOAD_SEC = 0.1;
/** The least warning a leap is worth taking on, s: a decision made later than
 * this before the ball arrives is a leap that leaves the floor after the play. */
export const LEAP_MIN_NOTICE = 0.07;
/** How finely the arc is walked when deciding, s. The hands rise and fall through
 * it, so the question "is the ball ever inside them" is asked step by step; one
 * simulation tick is finer than any hand moves. */
export const LEAP_ARC_STEP = 0.04;
/** What a hand at the top of a leap costs, as a share added to its placement
 * spread. Nobody catches as cleanly off the floor as over a planted foot. */
export const LEAP_HAND_PENALTY = 0.35;
/** The beat owed on landing, s, over which the athlete cannot drive off the
 * floor again. The price of a leap is not the leap, it is the ground given up
 * coming down from it. */
export const LEAP_ROOT_SEC = 0.22;
/** Gravity, m/s^2. The arc is the real parabola for the height: airtime and
 * peak are one number, not two, and pretending otherwise would put an athlete
 * at the top of a jump for as long as the model found convenient. */
export const LEAP_GRAVITY = 9.81;
