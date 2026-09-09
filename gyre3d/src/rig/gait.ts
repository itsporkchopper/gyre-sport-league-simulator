import { MathUtils as M } from "three";
import { RIG } from "./dimensions";

/** How far a foot may sit from directly under the hips, in plan. Neither of these is a
 * taste: a leg is a fixed length, so what a foot may spend on going forwards is
 * whatever is left of it once the hips are at the height that phase of the stride puts
 * them and the ankle at the height the foot's own pitch puts it -- which is what the
 * argument to `reachFrom` is, the hip above the ankle. The step planner used to carry
 * .48 and .60, numbers chosen when the legs were ten centimetres longer than the
 * stance they were ever stood in; against the leg they asked for a foot somewhere no
 * leg reaches, and the solver paid for it by dragging planted feet across the floor. */
const LEG = RIG.thigh + RIG.shin;
const reachFrom = (hip: number) => Math.sqrt(Math.max(0, LEG ** 2 - hip ** 2));
/** Where a foot may land. A walk and a run come down from nearly the same height, so
 * one number covers both. */
export const STEP_REACH = reachFrom(.855);
/** How far behind a foot may be left before the planner brings it home, which the two
 * gaits do not share at all: a runner is sunk onto the support leg and well up on the
 * toe, and has half a metre of floor behind them to push against; a walker is riding
 * high over a straighter leg and has a good deal less. Given one number, a walker was
 * allowed a runner's trailing foot, could not span it, and answered by ending each
 * stance early -- which gave a walk a flight phase, the one thing a walk is defined by
 * not having. Both sit a centimetre or two past what the hip curves comfortably reach,
 * so this bounds the gait rather than fighting it; `HIP_GIVE` covers the difference. */
export const stepLimit = (run: number) => M.lerp(reachFrom(.763), reachFrom(.734), run);
/** The most stance a leg can span, given how the gait splits it front and back.
 *
 * A stance is a distance the foot covers against the hips, and it is `stride * duty`.
 * Nothing checked that the leg could span it, and between about a metre and a half a
 * second and two the gait asks for a stance it cannot: `run` has not begun to open the
 * duty cycle down off a walk's .62 while the stride is already growing past a walk's
 * own, so the trailing foot was asked for fifty-six centimetres where the leg reaches
 * forty-nine. The planner put it there, the hips gave the three centimetres they have,
 * and the leg spent the last frames of every stance locked dead straight -- which is
 * where a knee's position is decided by rounding rather than by the leg, and where the
 * relief has to switch from the hips to the foot in a single frame.
 *
 * `footLead` splits the stance, so each end has its own bound: the front by how far a
 * foot may land from under high hips, the back by how far one may be left behind low
 * ones. Whichever bites first is the span. At a walking pace it comes out at very
 * nearly the .62 a walk was authored with -- the leg was sized against that stance --
 * and above a jog the authored duty is already well inside it, so this changes nothing
 * anywhere but the hole. */
const stanceSpan = (run: number, posture: Posture) => {
 const lead = footLead(run, posture);
 return Math.min(STEP_REACH / Math.max(.05, lead), stepLimit(run) / Math.max(.05, 1 - lead));
};

const hashOf = (id: string) => {
 let hash = 2166136261;
 for (const char of id) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
 return (hash >>> 0) / 4294967296;
};
/** The hashes, once per string. A pose solve asks for a dozen traits of the same
 * athlete on every frame, and hashing the id character by character each time was a
 * measurable slice of the frame for a value that never changes. */
const hashes = new Map<string, number>();
export const phaseOffset = (id: string) => {
 let hash = hashes.get(id);
 if (hash === undefined) { hash = hashOf(id); hashes.set(id, hash); }
 return hash;
};
/** A second, independent hash of the same id. `phaseOffset` is spoken for by the gait,
 * and reusing it would tie how an athlete is built to where they happen to be in a
 * stride. A squad of fourteen standing in one identical stance is the clearest tell
 * that a floor is instanced geometry rather than people. */
export const traitOf = (id: string, salt: string) => phaseOffset(`${salt}:${id}`);

/** Which way the athlete is travelling relative to the way they are facing.
 *
 * A stride is only one of the ways a body covers ground, and it is the only one this
 * rig used to know. A defender holding an angle on a carrier travels sideways with
 * their chest still square to him, and a marker giving ground travels backwards the
 * same way: both are gaits in their own right, with their own step length, their own
 * support rhythm and their own feet. Posing either of them as a run laid along the
 * line of travel is what put one leg through the other -- when the line of travel is
 * the line between the feet, a swing foot that passes its partner passes through it.
 *
 * Both numbers are zero for an athlete running where they look, and every term keyed
 * on them is an exact no-op there, so a forward gait is bit-identical to the gait
 * before this existed. */
export interface Posture {
 /** How much of the travel is across the athlete, 0 straight ahead or behind, 1 straight sideways. */
 sideways: number;
 /** How much of the travel is behind the athlete, 0 forward or sideways, 1 straight back. */
 backward: number;
}
/** Travelling where you are facing: the gait every curve here was authored against. */
export const ALIGNED: Posture = { sideways: 0, backward: 0 };
/** `x` is the athlete's right and `-z` their forward, which is the rig's own frame. */
export const postureOf = (x: number, z: number): Posture => {
 const length = Math.hypot(x, z);
 if (length < 1e-6) return ALIGNED;
 return { sideways: Math.abs(x) / length, backward: Math.max(0, z / length) };
};
/** The margin kept between the feet of a slide at the closest point of its cycle. */
const FOOT_CLEARANCE = .11;
/** How far one foot of a slide may travel against the hips in a single support, m.
 *
 * A slide's step length and its base are the same measurement -- the feet are on the
 * line of travel, so a longer push is a wider stance -- and past about a metre and a
 * quarter between them an athlete has stopped sliding and is turning to run. Held to
 * this, a slide answers more speed with cadence rather than with a base no hip opens
 * that far, and the gait degrades into a very fast shuffle instead of into a split. */
const SLIDE_STEP = .52;

/** The last profile asked for, by its inputs. A pose solve asks for the same
 * athlete's profile many times over -- every foot sample recomputes it -- and the
 * inputs hold for the whole solve, so the second and later asks are answered from the
 * first. Callers read the profile and never write to it. */
let lastSpeed = Number.NaN, lastSideways = Number.NaN, lastBackward = Number.NaN;
let lastProfile: ReturnType<typeof computeGaitProfile> | null = null;
export function gaitProfile(speed: number, posture: Posture = ALIGNED) {
 if (lastProfile && speed === lastSpeed && posture.sideways === lastSideways && posture.backward === lastBackward) return lastProfile;
 lastSpeed = speed; lastSideways = posture.sideways; lastBackward = posture.backward;
 return lastProfile = computeGaitProfile(speed, posture);
}
/** Full strides, not steps. Values are authoring choices guided by locomotion references. */
function computeGaitProfile(speed: number, posture: Posture) {
 const run = M.smoothstep(speed, 1.8, 2.8);
 const sprint = M.smoothstep(speed, 4, 8);
 // Below a walk the stride goes as the ROOT of the speed, not as the speed. Linear
 // there makes the cadence a constant -- 120 * speed / (speed * k) has no speed left in
 // it -- so an athlete strolling to a restart at six tenths of a metre a second took
 // mincing half-steps at a full walking tempo, which is a shuffle and not a walk. A
 // person slowing down gives up step length and turnover together, in about equal
 // measure; the root does that, and it meets the branch above it exactly at 1.4.
 //
 // A slide and a backpedal keep the constant cadence, and it is not an oversight there:
 // a defender who has slowed down chops the feet rather than lengthening the step, which
 // is the whole point of the gait -- and their base is derived from the step length, so
 // a step that grows as the slide slows opens the stance past what the leg can span.
 const walk = speed / 1.4;
 const strolling = M.lerp(Math.sqrt(walk), walk, Math.max(posture.sideways, posture.backward));
 const base = speed < 1.4 ? Math.max(.12, 1.45 * strolling) : speed < 4 ? M.lerp(1.45, 2.5, (speed - 1.4) / 2.6) : M.lerp(2.5, 3.6, M.clamp((speed - 4) / 4, 0, 1));
 const dutyRun = M.lerp(.62, M.lerp(.34, .24, sprint), run);
 // Neither gait has a flight phase. A slide always has a foot down -- that is what
 // makes it a slide and not a run -- and a backpedal keeps one down nearly as long.
 const asked = M.lerp(M.lerp(dutyRun, .62, posture.sideways * .92), .55, posture.backward * .62);
 // A slide and a backpedal both take shorter steps than a run covering the same
 // ground, so both turn the feet over faster: a defender sliding is not reaching.
 const shorter = base * M.lerp(1, .80, posture.sideways) * M.lerp(1, .84, posture.backward);
 const stride = M.lerp(shorter, Math.min(shorter, SLIDE_STEP / asked), posture.sideways);
 // And no longer a stance than the leg spans; see `stanceSpan`.
 const duty = Math.min(asked, stanceSpan(run, posture) / Math.max(.05, stride));
 return { stride, run, sprint, duty, cadence: speed > .01 ? 120 * speed / stride : 0 };
}
// Cubic Hermite preserves backward contact velocity into and out of swing.
const hermite = (a: number, b: number, tangent: number, u: number) => (2*u**3-3*u*u+1)*a + (u**3-2*u*u+u)*tangent + (-2*u**3+3*u*u)*b + (u**3-u*u)*tangent;
/** An ease whose FIRST AND SECOND derivatives are both zero at each end. A cubic
 * smoothstep only flattens the slope; a curve joined to a flat one by a cubic still
 * hands the body a step in acceleration at the join, and for a foot leaving the floor
 * that step is a kick. */
const ease = (t: number) => t*t*t*(t*(t*6-15)+10);
/** The height a swing foot carries, as a fraction of its own arch's peak, against how
 * far through the swing it is.
 *
 * It used to be a sine of `u^(1/k)`. A power below one has an unbounded slope at zero,
 * so the arch went up like a struck match, and a gate over the first six per cent of
 * the swing was there to cover for it. It did not cover for it: measured, a foot at
 * four metres a second spent fifty-six per cent of the arch's height inside the first
 * six per cent of the swing -- ten metres a second of foot and seventeen hundred metres
 * per second squared of it, on the frames just after toe-off, where the knee above
 * multiplies whatever the ankle does by three. At a sprint it was twenty-eight metres a
 * second, which is not a stride, it is a flick.
 *
 * Two eases either side of the peak do the same job honestly: the same peak, in the
 * same place, the same low foot before the landing, at a third of the speed and a
 * twentieth of the acceleration. `peak` is where the arch tops out -- a walk carries
 * the foot up late and a sprint early -- and `tail` is how long it spends coming down,
 * which is what keeps a foot from hovering into its own footfall. */
export const archOf = (u: number, run: number, sprint: number) => {
 const peak = M.lerp(.44, M.lerp(.34, .29, sprint), run), tail = M.lerp(1.42, 1.45, run);
 return u < peak ? ease(u/peak) : 1 - ease(((u-peak)/(1-peak)) ** tail);
};
/** How much of the stance lies ahead of the hips at contact. Splitting it evenly
 * plants a running foot forty centimetres out in front on a nearly straight leg,
 * which is an overstride: a walker does reach the heel out, but a runner lands much
 * closer to underneath and spends the rest of the stance pushing behind. A walk was
 * still splitting it evenly, and evenly is past what a leg reaches in front: the hips
 * are high at a footfall and low at the drive, so the half of the stance the foot may
 * spend in front is the smaller one in every gait, not just in a run. The stance
 * travel itself is unchanged, so the planted foot still holds still in the world.
 * A slide is symmetric about the hips by construction -- there is no "in front" on
 * an axis the body does not face down -- and a backpedal reaches back for the same
 * reason it cannot reach forward. */
export const footLead = (run: number, posture: Posture = ALIGNED) =>
 M.lerp(M.lerp(.42, .36, run), .50, Math.max(posture.sideways, posture.backward));
export function sampleFoot(phase: number, speed: number, posture: Posture = ALIGNED) {
 const { stride, duty, run, sprint } = gaitProfile(speed, posture);
 const contact = phase < duty || speed < .01;
 const u = M.clamp((phase-duty)/(1-duty),0,1), stance = phase/duty;
 const lead = footLead(run, posture), ahead = stride*duty*lead, behind = stride*duty*(1-lead);
 const travel = speed < .01 ? 0 : contact ? stride*(duty*lead-phase) : hermite(-behind,ahead,-stride*(1-duty),u);
 // A swing foot leaves the ground behind the hip, peaks early while the knee is
 // still folded under the body, and is back down before it reaches the landing
 // point. A symmetric arch instead holds the foot near its highest point while the
 // leg is already reaching forward, which is the silhouette of a marching step.
 // The peak moves earlier and the arch narrows with speed, as the swing shortens.
 const recovery = archOf(u, run, sprint);
 // A slid foot skims and a backpedalling one barely leaves the floor at all. Lifting
 // either of them to running height is the clearest tell that a defender is playing
 // a run animation sideways.
 const clear = M.lerp(1, .34, posture.sideways) * M.lerp(1, .58, posture.backward);
 // A sprint's swing knee is a hundred and fifteen degrees at its peak, and the height
 // the foot is carried at is what sets it. It went down when the swing ankle stopped
 // being held in a point -- a neutral ankle sits lower, so the leg comes out straighter
 // -- and three centimetres of clearance puts it back inside its band.
 const lift = contact ? 0 : recovery * M.lerp(.115, M.lerp(.30,.42,sprint),run) * M.smoothstep(speed,0,1.2) * clear;
 // Positive pitch raises the toe. The render transform keeps the lowest sole corner on its target plane.
 // Only a stride lands on its heel. A slide lands on the outside of the foot and a
 // backpedal on the ball of it, so the heel strike is taken out of both and the
 // push-off that answers it goes with it.
 const strike = M.lerp(.20,.08,run) * M.lerp(1, -.35, posture.sideways) * M.lerp(1, -.85, posture.backward);
 // A walk used to leave the floor at twenty-three degrees, which is not a push-off, it
 // is a foot being picked up: a walker rolls the whole way onto the toe and leaves at
 // fifty. It is also where a walk's reach comes from -- the ankle finishes a hand's
 // width off the floor, and that is the height the hips need if the trailing leg is to
 // span the step without the hips having to sit down for it.
 const push = M.lerp(.85,.95,run) * M.lerp(1, .45, posture.sideways) * M.lerp(1, .40, posture.backward);
 // Heel-off. Waiting until two thirds of the stance is not a push-off, it is a foot
 // being picked up at the end: a walker's heel leaves the floor a little before
 // mid-stance and a runner's earlier still, and the whole back half of the stance is
 // spent rolling onto the toe. It is also the only thing holding the hips up over a
 // trailing leg -- the ankle rises as the heel does, and a flat foot half a metre
 // behind is one the leg cannot reach from any height a walker's hips are ever at.
 const heelOff = M.lerp(.42, .55, run);
 // A swing foot leaves the floor pushed off and comes back to the ankle it will land on
 // early, not at the last moment. Taken to the strike over the whole swing, the ankle is
 // still forty degrees of point at the middle of it -- both feet of a flight phase
 // held like a dancer's -- when what an ankle does is recover to neutral while the knee
 // is still coming through, and spend the rest of the swing carrying the toe up.
 const pitch = speed < .01 ? 0 : contact ? strike*(1-M.smoothstep(stance,0,.22)) - push*M.smoothstep(stance,heelOff,1)
  : M.lerp(-push,strike,M.smoothstep(u,.08,.60));
 // Positive is inversion: the outside edge of the foot goes down. A stride lands on the
 // lateral border and pronates flat over the first third of the stance, and leaves off
 // the inside of the forefoot, which is a small inversion again at toe-off. A foot that
 // arrives, stands and leaves perfectly flat is a foot on the end of a stick.
 // A backpedal barely rolls at all -- it is played square on the ball of the foot -- and
 // a slide's roll is not a phase of the cycle but a fact about which way the athlete is
 // travelling, so it is added where that direction is known rather than here.
 const land = M.lerp(.050,.105,run) * M.lerp(1,.30,posture.backward) * M.lerp(1,.55,posture.sideways);
 const off = M.lerp(.018,.045,run) * M.lerp(1,.40,posture.backward);
 const roll = contact ? land*(1-M.smoothstep(stance,.02,.34)) + off*M.smoothstep(stance,.52,1)
  : M.lerp(off,land,M.smoothstep(u,.22,.95));
 return { travel, lift, pitch: pitch * M.smoothstep(speed,0,.4), roll: roll * M.smoothstep(speed,0,.5), contact };
}
/** The widest the foot travel of one cycle gets against the hips, which is not
 * `stride * duty`: the swing overshoots its landing point and comes back to it, so
 * the peak has to be measured rather than assumed. Every athlete on the floor asks
 * for this every frame and the answer only depends on three numbers, so it is
 * memoised on them rather than swept ninety-six times a body. */
const excursions = new Map<string, number>();
export const excursionOf = (speed: number, posture: Posture = ALIGNED) => {
 const key = `${Math.round(speed * 50)}:${Math.round(posture.sideways * 64)}:${Math.round(posture.backward * 64)}`;
 const known = excursions.get(key);
 if (known !== undefined) return known;
 let worst = 0;
 for (let i = 0; i < 96; i++) worst = Math.max(worst, Math.abs(sampleFoot(i / 96, speed, posture).travel));
 if (excursions.size > 4096) excursions.clear();
 excursions.set(key, worst);
 return worst;
};
/** The widest the two feet ever get from each other along the line of travel over one
 * cycle, swept once and remembered.
 *
 * It is not `stride * duty`. That is one stance, and both feet are moving: measured, the
 * separation reaches 1.04 stances at a walk, 1.27 at a run and 1.45 at a sprint. The
 * trunk's counter-rotation was normalised on the stance and then clamped to a unit,
 * which on a quantity that overshoots by a quarter is not a limit -- it is a square
 * wave, holding full rotation for a fifth of every cycle and crossing between the two
 * extremes in three frames.
 *
 * Every athlete on the floor asks for this every frame and the answer only depends on
 * three numbers, so it is memoised on them rather than swept ninety-six times a body. */
const separations = new Map<string, number>();
export const separationOf = (speed: number, posture: Posture = ALIGNED) => {
 const key = `${Math.round(speed * 50)}:${Math.round(posture.sideways * 64)}:${Math.round(posture.backward * 64)}`;
 const known = separations.get(key);
 if (known !== undefined) return known;
 let worst = 0;
 for (let i = 0; i < 96; i++) worst = Math.max(worst,
  Math.abs(sampleFoot(i / 96, speed, posture).travel - sampleFoot((i / 96 + .5) % 1, speed, posture).travel));
 if (separations.size > 4096) separations.clear();
 separations.set(key, Math.max(.05, worst));
 return separations.get(key)!;
};
/** Half the distance between the feet, measured across the athlete.
 *
 * A run keeps them a hand's width either side of the line of travel and swings them
 * straight past each other. A slide cannot: there the line of travel IS the line
 * between the feet, so a foot that swung past its partner would swing through it.
 * The base widens instead, to the whole excursion each foot makes against the hips
 * plus a margin -- which is why a defender sliding hard finishes in a wide base and
 * a slow one does not, and why the feet never meet at any speed. */
/** The widest a slide's base may open, m. A slid foot reaches the base plus its own
 * excursion against the hips, and the base IS that excursion plus a margin, so a base of
 * `a` puts a foot `2a - .11` from the body. A leg is a fixed length: at the hip height a
 * slide is played from, it spans about .56 m of floor, and past that the pose cannot
 * reach the foot the planner asked for and drags it -- thirteen centimetres of planted
 * foot across the floor through every hard reversal, which is the one artefact a gait
 * does not survive. The bound is what leaves the leg able to span its own base. */
const SLIDE_BASE = .33;
export const stanceHalfOf = (speed: number, posture: Posture = ALIGNED, base: number) =>
 posture.sideways < 1e-6 ? base
  : M.lerp(base, M.clamp(excursionOf(speed, posture) + FOOT_CLEARANCE, base, SLIDE_BASE), posture.sideways);

/** The hip rise at which the drive foot finally leaves the floor. An athlete extends
 * through the ankle and knee with the foot still planted, so a leap does not begin
 * airborne, and cutting the foot loose the instant the hips move would drop the
 * take-off entirely. */
export const TAKEOFF_LIFT = .05;
/** How far a leaping athlete folds the feet up under the hips at the top of the arc,
 * and the vertical rate by which that fold has fully given way to a leg extended for
 * the floor. */
const TUCK = .20, TUCK_RATE = 2.6;
/** Where a leaping athlete's feet go, given how far the hips have risen SINCE the foot
 * left the floor. A leap has no cycle to sample: the feet leave the floor with the
 * hips, fold up under them as the arc flattens out, and reach back down for the
 * landing -- so the fold is read off how fast the hips are still moving, which is zero
 * exactly at the top and largest at both ends.
 *
 * Both terms are measured from the take-off rather than from the floor, and both are
 * zero at `rise` zero. That is what makes the foot leave the ground and come back to
 * it continuously: a fold that depended on the rate alone would be a tenth of a metre
 * deep on the frame the foot lifts, and the foot would jump to meet it. */
export const leapFoot = (rise: number, liftRate: number) => ({
 lift: rise + TUCK * (1 - M.clamp(Math.abs(liftRate) / TUCK_RATE, 0, 1)) * M.smoothstep(rise, 0, .10),
 // Toes down off the floor, relaxed at the top, reaching for the floor on the way back.
 pitch: M.lerp(.02, -.35, M.clamp(liftRate / TUCK_RATE, -1, 1) * .5 + .5) * M.smoothstep(rise, 0, .06),
});
