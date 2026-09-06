/**
 * Positional engine calibration knobs.
 *
 * One flat file, banner-organised, every value with the TDD section or the
 * measurement that motivated it. Anchors flagged MEASURED false are the first
 * numbers `calibrate:match` re-centres. Geometry constants live in
 * geometry/constants.ts and are never duplicated here.
 */

// --- Clock and loop structure -------------------------------------------------
/** Smallest and largest tick, s. The loop advances to the next instant of interest, clamped to these. */
export const DT_MIN = 0.05;
// Ten physical updates per second keep sampled paths outside the padded Collar/Ring
// and retain short catches/throws for a visual consumer. Movement substeps run at 60 Hz.
export const DT_MAX = 0.1;
/** Hard guard per Turn: a livelock throws with diagnostics rather than spinning. */
export const MAX_TICKS_PER_TURN = 40_000;

// --- Renderable ball motion -------------------------------------------------------
/** Earth gravity, m/s^2; flight heights follow the ballistic model in TDD 8.4. */
export const BALL_GRAVITY = 9.81;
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
export const WORKRATE_CHASE = 0.3;
/** Ground-ball skill swing on chase speed. */
/**
 * Halved from 2.0 when the clamp below was made symmetric.
 *
 * 2.0 was tuned while only the lever's downside was live, so restoring the
 * upper half at the same gain double-counted it: calibration went from 88.5%
 * to 96.2% stronger-roster win share, past the 95% talent-respect ceiling.
 * At 1.0 with [0.75, 1.25] the applied spread matches what the truncated lever
 * actually produced (sd 0.130 against 0.134) while the mean is restored to
 * 0.986 from 0.893 -- the same amount of talent, without the standing penalty.
 */
export const GROUNDBALL_CHASE = 1.0;
/**
 * Bounds on the chase multiplier, SYMMETRIC about 1.
 *
 * The term inside is mean-zero by construction (`z50` against the measured
 * centres) and measures mean 0.967 over starting sevens, so a clamp of
 * [0.65, 1] did not bound a lever, it deleted its upper half: 48% of on-pitch
 * players sat exactly on the ceiling, indistinguishable from one another and
 * never quicker than baseline, and the multiplier ACTUALLY APPLIED averaged
 * 0.893 -- an 11% slowdown on every loose-ball chase that no constant asked
 * for, and GROUNDBALL_CHASE could only ever penalise.
 *
 * Widening the ceiling alone is not the fix: it doubles the applied spread and
 * talent respect goes out of band. The gain is halved to compensate, so what
 * changes is the CENTRE and not how much a good chaser is worth.
 */
export const CHASE_MULT_MIN = 0.75;
export const CHASE_MULT_MAX = 1.25;
/** Fixed EV cost of any pass: a pass is a risk and a beat, not free. */
export const PASS_EV_COST = 0.35;
/** Ground-contest pushing foul probability at discipline centre. */
export const GROUND_FOUL_P = 0.01;
/** EV penalty on a wall pass outside a Wall-and-go call. */
export const WALL_PASS_EV_PENALTY = 0.15;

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

/** Aim error grows by this extra fraction per metre beyond 12 m (the lob gets wild). */
export const AIM_SD_DISTANCE_GROWTH = 0.04;
/** Fraction of the required lead a shooter compensates at windowTiming 0 and 100. */
export const LEAD_COMP_FLOOR = 0.5;
/** Vertical gate logit terms. */
export const VERT_BASE = 1.7;
export const VERT_SKILL = 0.05;
export const VERT_RANGE_PENALTY = 0.25;
/** Comfortable range, m: RANGE_BASE + RANGE_GAIN * shotRange/100. */
export const RANGE_BASE = 6;
export const RANGE_GAIN = 8;
/** Warden block logit terms. */
export const BLOCK_BASE = -0.8;
export const BLOCK_SKILL = 0.04;
export const BLOCK_GAP = 2.0;
export const BLOCK_EARLY = 0.8;
/** Warden reach over the Collar, m: REACH_BASE + REACH_GAIN * reach/100. */
export const REACH_BASE = 0.9;
export const REACH_GAIN = 0.5;
/** Other-blocker logit terms (a defender within BLOCK_OTHER_RANGE m of the shot line near the shooter). */
export const BLOCK_OTHER_BASE = -2.4;
export const BLOCK_OTHER_SKILL = 0.04;
export const BLOCK_OTHER_RANGE = 1.5;
/** Probability a wide miss from >= 12 m clears the coping (3.8; section 14 wants <= 3 per match). */
export const OVER_COPING_P = 0.04;
/** A Warden palm that redirects the ball into the Window (4.4, B.2). */
export const DEFLECT_IN_P = 0.05;
/** A fingertip touch that does not redirect (4.3, B.1). */
export const TIP_P = 0.08;
/** Rebound of a missed ball off the matte drum lands this far out, m. */
export const MISS_REBOUND_MIN = 1.8;
export const MISS_REBOUND_MAX = 3.6;
/** The defending Warden rests when the carrier is further than this from the heading (the accordion, 10.2). */
export const WARDEN_REST_OFFSET_DEG = 70;
/** The defending Warden retargets only when the wanted bearing moves by more than this. */
export const WARDEN_TARGET_HYSTERESIS_DEG = 6;
/** A shot below this make probability is not considered unless the carrier must release. */
export const SHOT_MIN_P = 0.12;
/** Shot decisions consider only positions this far inside the limit cone. */
export const SHOT_CONE_MARGIN_DEG = 4;

// --- Pass model --------------------------------------------------------------------
export const PASS_BASE = 3.8;
export const PASS_ACC = 0.04;
export const PASS_CATCH = 0.02;
export const PASS_DISTANCE = 0.14;
export const PASS_DISTANCE_FREE = 6;
export const PASS_MOVING = 0.5;
export const PASS_WALL_PENALTY = 0.4;
/** Interception logit terms per defender in the lane corridor. */
export const INT_BASE = -4.2;
export const INT_SKILL = 0.04;
export const INT_PERP = 1.6;
export const INT_ANTICIPATION = 0.5;
/** Passer vision lowers the interception logit per rating point. */
export const INT_VISION = 0.06;
/** Lane corridor half-width, m. */
export const LANE_HALF_WIDTH = 1.6;
/** Long passes that fail may clear the coping. */
export const PASS_OVER_COPING_P = 0.02;
export const PASS_LONG_M = 12;
/** Passes longer than this are not considered (a throw across the pitch is a turnover waiting to happen). */
export const PASS_MAX_M = 16;
/** A lane passing closer than this to the axis hits the drum (4.1: 2 m tall, no lob over it). */
export const KEEP_LANE_CLEARANCE = 1.1;
/** Wall-pass landing error, m: WALL_ERR_BASE - WALL_ERR_SKILL * z50(wallPass). */
export const WALL_ERR_BASE = 0.9;
export const WALL_ERR_SKILL = 0.5;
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
export const GROUND_REACTION = 0.3;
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
/** Still Shot procedure wall-clock cost, s (does not advance the match clock). */
export const STILL_SHOT_WALL_SEC = 20;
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
/** Reference make probabilities the shot model is tuned to; MEASURED: false. */
export const ANCHOR_P_9M_OPEN = 0.45;
export const ANCHOR_P_9M_WARDEN = 0.3;
export const ANCHOR_P_4M_JAB = 0.4;
