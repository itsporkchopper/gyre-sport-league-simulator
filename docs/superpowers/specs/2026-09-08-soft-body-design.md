# Soft bodies in the picture: the ball, the flesh and the contacts

Date: 8 September 2026. Branch `soft-body`, worktree `../gyre-softbody`.
Presentation only: `gyre3d/`, plus two TDD numbers added to the engine's
constants table. The engine's output, the golden fingerprint and every
calibration band are untouched by this work.

## 1. What is wrong

Everything solid in the picture is rigid, and nothing in it has volume.

- The ball is a 0.4 bar butyl bladder (TDD 5) drawn as a perfect sphere. It
  meets the floor, the coping, the drum and a Warden's palm at up to 15 m/s
  and leaves each of them the same shape it arrived. A rebound with no
  compression reads as a billiard ball, and in the slow-motion replay package
  the director runs after every score the missing squash is the first thing
  the eye finds.
- The engine keeps athletes apart as 0.68 m discs (`movement.ts:433`,
  `separateBodies`), which is the right law for a match resolver and the
  wrong shape for a body. Shoulders are 0.34 m across and an arm reaches 0.62
  m, so two athletes the engine considers separated swing their arms through
  each other's ribs, and a marker leaning on a Verge player passes his elbow
  through a jersey. The rig's only collision terms are three analytic
  clearances in the pose solver (head against ball, hand against skull,
  carried ball against skull; `pose.ts:118-124`, `carry.ts:60-66`). There is
  no body-against-body, body-against-ball or body-against-wall term anywhere.
- A ball the engine rules a miss can pass through the trunk of the defender
  who failed to reach it. The engine models a hand as a reach cylinder and a
  body as a disc in plan (`reach.ts:17-25`); it has no notion of a torso in
  the ball's way. The presentation draws the torso and then draws the ball
  through it.
- The skin is rings of a rigid profile rotated per frame (`skin.ts:1-15`).
  Nothing on the athlete has inertia of its own: a sprinter's thigh, belly
  and upper arm arrive exactly when the bone does, and a footfall that the
  gait curves carry to the hips (`gait.ts` compress/sunk) never reaches the
  flesh on them. Only the kit hem answers the athlete's motion (`Pose.drape`).

## 2. Principle

**The engine rules every contact; the presentation gives the contact a
body.** Every instant, normal and impulse this layer needs is already
published: the trajectory's segment boundaries are the contacts
(`state.ts:190-198`), the per-tick ball velocity is analytic
(`ballMotion.ts:36-51`), a gather carries its own start time, a touch its
own instant and hand, and every athlete their position, velocity, facing,
lift and fatigue at 50 Hz. The layer reads these and deforms meshes. It never
moves the ball, never moves an athlete's feet, never claims a touch the
engine did not rule, and never draws a random number.

Two constraints from the existing picture shape everything below.

1. **A frame is a pure function of the snapshot.** The viewer binds the same
   meshes twice per frame at two different match times -- the live feed and
   the replay inset (`viewer.ts:24-25`, `BindPass`). The one piece of history
   the picture keeps, the ball trail, is kept per pass and reset when time
   goes backward (`viewer.ts:53`, `viewer.ts:267-280`). This layer follows
   that rule exactly: every deformation is either a closed-form function of
   the snapshot and its time, or reads a per-pass ledger with the trail's
   own reset law. No integrator carries state from one frame to the next.
2. **Presence-gated and byte-identical when off.** With the layer off the
   vertex buffers the rig writes are the buffers it wrote before this work
   existed, and every pose term this adds is an exact no-op at zero input.
   The toggle is a `Viewer` field like `showTrail`, a settings checkbox like
   "Ball trail", and a `?soft=0` query override like `?render=`.

## 3. The physics that is actually in the sport

TDD 5 specifies the ball: diameter 180 mm, mass 400 g, inflation 0.40 bar,
coefficient of restitution 0.58 from a 1.8 m drop. That is enough to derive
the soft body without inventing a stiffness.

A pneumatic ball pressed a depth `d` into a plane has a contact patch of
radius `a` with `a^2 ~ 2 R d`, and the pressure over it gives a restoring
force `F = p * pi * a^2 = 2 pi p R * d`: a linear spring of stiffness

    k = 2 pi p R = 2 pi * 40000 Pa * 0.09 m ~ 22.6 kN/m.

With `m = 0.4 kg`, `sqrt(m / k) = 4.2 ms`, so an impact at normal speed `v`
compresses the ball by `d_max = v * sqrt(m / k) = 4.2 mm per m/s` over a
contact of duration `pi * sqrt(m / k) = 13 ms`. A 1.8 m drop arrives at 5.94
m/s and compresses 25 mm of a 180 mm ball; a 12 m/s shot into the drum
compresses 50 mm. Restitution 0.58 on a damped half-cycle gives a damping
ratio `zeta = -ln(e) / sqrt(pi^2 + ln(e)^2) = 0.17`, which is the same ratio
the ringing after the contact decays with. All four constants
(`BALL_MASS_KG`, `BALL_PRESSURE_PA`, `BALL_DIAMETER_M`, `BALL_COR`) live in
`src/geometry/constants.ts` with section 5 beside them; the first two are
added by this work, the other two are already there.

A contact of 13 ms is shorter than a frame at any playback speed above a
tenth. At full speed the picture shows the squash for the one frame whose
window covers the contact instant and the ringing after it; in the director's
slow-motion package (`camera.ts`, replay requests) it shows the whole
compression. Both fall out of one closed form evaluated at the frame's time.

Flesh has no TDD number. Its constants are declared like the rig's (a
`/** */` that justifies the number) and kept inside the band the eye reads:
a footfall jiggle of a few millimetres decaying over one stance, and a
static lag under acceleration of `m a / k` that at the accelerations
`rig/motion.ts` measures (clamped at 26 m/s^2) is under two centimetres.

## 4. Architecture

New directory `gyre3d/src/soft/`, one concern per module, every module pure
and unit-tested without a renderer.

```
soft/constants.ts   the numbers, derived from TDD 5 and declared for flesh
soft/pneumatic.ts   the ball as a spring: compression and ringing, closed form
soft/contacts.ts    reading contacts off the snapshot; the per-pass ledger
soft/collide.ts     sphere/capsule/plane closest points and penetration
soft/bodies.ts      an athlete as capsules read off the solved Pose
soft/crowd.ts       neighbours, the wall and the ball's line: pose yield inputs
soft/tissue.ts      flesh lag and footfall jiggle per ring band, closed form
soft/deform.ts      vertex push-out and ball squash on a BufferGeometry
soft/world.ts       the per-frame orchestration the viewer calls
```

Existing modules gain small, presence-gated seams:

- `rig/skin.ts`: `Skin.update` unchanged. New `Skin.deform(colliders, tissue)`
  runs after `update`, in the athlete's local frame, and is skipped entirely
  when given nothing (the buffer stays byte-identical). `SkinOptions.soft?`
  names the ring band's tissue class (`"firm" | "soft" | "cloth"`); absent is
  rigid, which is what every skin is today.
- `rig/pose.ts`: `PoseInput.crowd?: { left: number; right: number; yield: V }`.
  `left`/`right` in [0,1] draw that arm's swing in toward the trunk;
  `yield` is a lean, in athlete space, the trunk gives to a press or a ball
  on its line. Both exact no-ops at zero. This is the one pose term, so a
  body that is being leaned on or dodging a ball reads as a body, not a
  dented mannequin.
- `rig/model.ts`: `PlayerModel.update` accepts an optional `SoftFrame` and,
  when given one, calls `deform` on each skin after threading it. It also
  exposes `PlayerModel.capsules(pose)` -- the capsule set `bodies.ts` builds.
- `athlete.ts`: passes `crowd` from `world.ts` into the `PoseInput`, and
  the `SoftFrame` into the model.
- `viewer.ts`: owns a `SoftWorld`, calls it once per `bind` between the
  athletes' pose solve and the ball placement, keeps its ledger per
  `BindPass`, and exposes `softBody = true`.
- `broadcast/shell.ts`: a "Soft bodies" checkbox beside "Ball trail", and
  `?soft=0`.
- `playerlab/main.ts` and `stage.ts`: `?soft=0` and a `?colliders=1` overlay
  drawing the capsules, the pattern `?skeleton=1` set.
- `src/geometry/constants.ts`: `BALL_MASS_KG = 0.4` and
  `BALL_PRESSURE_PA = 40_000`, section 5. Nothing in the engine reads them.

### 4.1 `pneumatic.ts` -- the ball as a spring

```ts
export interface BallContact { t: number; normal: V3; speed: number }   // normal speed into the surface, m/s
export interface Squash { axis: V3; depth: number }                    // m along axis; positive oblate, negative the prolate overshoot
export const squashAt = (contacts: readonly BallContact[], t: number): Squash
```

For each contact with `t_c <= t`: inside the contact (`t - t_c < tau`,
`tau = pi sqrt(m/k)`), `depth = d_max sin(pi (t - t_c) / tau)`; after it,
a damped ring `depth = d_max e^{-zeta w (t - t_c)} sin(w (t - t_c))` with
`w = sqrt(k/m) sqrt(1 - zeta^2)`, taken as a signed squash so the ball
overshoots into a prolate shape on the half-cycles between. Contacts
older than `RING_MEMORY` (five time constants, about 90 ms) contribute
nothing and the ledger drops them. Contributions sum; the axis is the
depth-weighted mean normal. A sustained contact (the rolling ball, a
gripped ball) is a static squash, `depth = F / k`, supplied by the caller as
a contact with `speed` zero and a `force`.

### 4.2 `contacts.ts` -- reading contacts off the snapshot

Pure function of `(snapshot, previousLedger) -> ledger`, one ledger per
`BindPass`, with the trail's reset law (time backward or a jump over 1 s
empties it).

- **Trajectory boundaries.** For a flight, every segment end `endT` with a
  following segment is a contact at that instant; the normal is the
  direction of the velocity change between the two segments' analytic
  velocities at the boundary, the speed its normal component. The last
  segment's `endT` is a contact too once `t` has passed it: the floor, a
  hand or the drum face. Exact and stateless; the ledger only caches them
  by `(releaseT, index)` so a flight that has ended (the record is gone
  once the ball is on the ground or held) still rings.
- **The gather.** `ball.gather.startedT` is the catch: a contact whose normal
  is the reversed arrival velocity and whose speed is the arrival speed
  against the hand's `BLOCK_COR`-style loss. The engine publishes this so
  the rig can close the hands; it is the same instant.
- **The touch.** `flight.touch.atT` for a palm or a tip is already a segment
  boundary; it is not double-counted.
- **Rolling.** `ball.kind === "ground"` is a sustained floor contact of the
  ball's own weight: `F = m g`, a static squash of 0.17 mm, which is
  correctly invisible but keeps the model honest at rest.
- **Held.** A ball in `Pose.carry` with `handCurl` above the grip threshold is
  a sustained contact along the palm axis with a grip force declared in
  `constants.ts` (a firm one-handed grip flattens a 0.4 bar ball by a few
  millimetres).

### 4.3 `collide.ts` -- primitives

Closest points and signed distance for sphere/capsule, capsule/capsule,
sphere/plane and capsule/plane, in local frames. `pushOut(point, collider,
margin)` returns the displaced point and its depth. Nothing here allocates
per call; it writes into scratch vectors the caller owns.

### 4.4 `bodies.ts` -- an athlete as capsules

Read off the solved `Pose` in athlete space (its joints are already there):
trunk (pelvis-chest, radius from `JERSEY` at the ribs), head (sphere at
`head`, skull radius), upper arms, forearms (`ARM` radii), thighs, shins
(`LEG` radii), each a capsule between two joints. Fourteen capsules per
athlete. World placement is the athlete's `root` transform. This is what
crowding, the ball's line and the dents are all tested against, and what
the Player Lab overlay draws.

### 4.5 `crowd.ts` -- what a body yields to

Pure function of the snapshot's players, the ball and the previous frame's
capsules, producing a `crowd` input per athlete:

- **Neighbours.** Each other athlete within `CROWD_RANGE` (1.1 m, a bit over
  the reach of an arm from a trunk) contributes crowding on the side they
  are on, rising smoothly from zero at range to one at disc contact (0.68
  m), and a yield away from them scaled by how much the two are closing.
  The engine already ruled the bodies apart; this is the arms and the
  shoulders answering it.
- **The coping.** The wall at `PITCH_RADIUS_M` crowds the side it is on the
  same way, from `CROWD_RANGE` down to a shoulder's half-width. A Verge
  player leaning on it is the TDD's own picture (3.3).
- **The ball's line.** For an athlete who is not the carrier, the thrower,
  the ruled touch or gathering, and whose reaction time in `flight.hands`
  has passed: sample the published trajectory over the next `AVOID_AHEAD`
  (0.35 s) and, if it passes inside the trunk or head capsule, yield the
  trunk perpendicular to the line, away from it, by enough to clear plus
  `AVOID_MARGIN`. The path is untouched and no contact is claimed; the
  athlete is drawn getting out of the way of a ball the engine says they
  do not touch, which is what a body does. Once the ball is past, the term
  fades over `AVOID_RECOVER`. This reuses `rig/contest.ts`'s sampling and
  gating (the `hands` reaction time) so the two never disagree about when an
  athlete has read the ball.

Every term is continuous in time; the contest test's sweep at 1/120 s with
a maximum step is the acceptance for each.

### 4.6 `tissue.ts` -- flesh with inertia, in closed form

Per ring band, a displacement in the ring's own frame:

- **Lag under acceleration.** `-a * m_b / k_b`, with `a` the athlete's
  measured ground acceleration (`MotionSample.accel`, already settled with
  `ACCEL_TAU`) rotated into the ring frame, scaled by the band's class
  (`soft` full, `firm` a third, `cloth` handled by drape already so zero).
- **Footfall jiggle.** Each foot's `phase` from the planner is the time since
  its footfall; the landing impulse is the foot's `step` velocity at contact.
  Displacement `A e^{-phase T / tau_b} sin(w_b phase T)` along the ring's
  own up, with `T` the stance duration the gait profile gives at that speed.
  Nearer bands (the thigh over the landing foot) take the full impulse; the
  belly and the upper arms take it through the trunk, attenuated.
- **Leap absorption.** `liftRate` on landing (negative, large) adds one more
  impulse on every soft band.

Nothing is integrated: the jiggle is the impulse response written out, so
scrubbing, replay and the inset all agree with the live feed.

### 4.7 `deform.ts` -- writing it into vertices

Two operations on a `BufferGeometry` whose rest positions are kept:

- **Ball squash.** For `Squash { axis, depth }` with `s = depth / R`: scale
  along `axis` by `1 - s`, across it by `1 / sqrt(1 - s)` (volume held),
  plus a flat spot: vertices whose rest position lies within the contact
  patch `a = sqrt(2 R d)` on the contact side are pressed onto the plane
  at `R - d`. Then dents from colliders (the gripping fingers, a chest the
  engine's ball is passing) by push-out. Normals recomputed.
- **Skin dent.** For each vertex of a skin whose bounds meet a collider,
  `pushOut` with a `SKIN_GIVE` margin so the dent is a smooth dimple rather
  than a hard clip; the normal blends toward the push direction by the
  push fraction. Tissue displacement is added first, then the dent, so a
  pressed belly is pressed where it is.

Cost: the dent pass runs only for skin/collider pairs whose declared
bounding spheres intersect, which on a normal frame is a handful of pairs
among fourteen athletes. The tissue pass is a per-ring offset, cheaper than
the quaternion rotation `Skin.update` already does per ring.

### 4.8 `world.ts` -- the frame

```ts
export class SoftWorld {
	crowd(snapshot, pass): Map<id, CrowdInput>      // before the pose solve; from the previous frame's capsules
	frame(snapshot, pass, athletes, ballPose): { athletes: Map<id, SoftFrame>; ball: Squash; ballColliders }   // after the pose solve
	reset(pass)
}
```

The viewer's `bind` becomes: crowd -> athletes update (pose, thread skins)
-> `world.frame` (capsules, contacts, tissue, dents) -> ball placement and
squash. The one-frame lag on the capsules feeding `crowd` is invisible and
is what keeps the frame a single pass.

## 5. Data flow, in one frame

```
MatchSnapshot (+ MotionSample)
   |-- players: pos, vel, facing, lift, fatigue --> crowd.ts --> PoseInput.crowd
   |-- ball.flight.trajectory / gather / touch --> contacts.ts --> ledger[pass]
   |                                                        |
   v                                                        v
Athlete.update -> solvePose -> Skin.update  ...  pneumatic.squashAt(ledger, t)
   |                                                        |
   v                                                        v
bodies.capsules(pose)  --> deform.dentSkin  <-- ball sphere / other capsules / wall
                       --> deform.squashBall(squash, colliders)
```

## 6. Error handling

Nothing here can fail the frame. A snapshot without a trajectory, a gather or
a touch simply yields no contacts; an athlete with no motion sample yields
no tissue; a collider pair that does not intersect costs one sphere test.
Degenerate geometry (a capsule of zero length when two joints coincide,
a ball exactly on a capsule axis) falls back to the sphere case, and every
division is guarded the way `pose.ts` guards its own (`Math.max(x, 1e-9)`).
NaN cannot enter: every input is clamped at the module boundary, and a test
feeds each module `NaN` and `Infinity` inputs and asserts finite output.

## 7. Testing

Unit (vitest, `gyre3d/tests/soft.test.ts`, split by module if it grows):

- `pneumatic`: stiffness and contact time from the constants; a 1.8 m drop
  compresses 25 mm within 1 mm; ringing decays below 1% of `d_max` within
  `RING_MEMORY`; no contacts is zero; a 1/120 s sweep across a contact has no
  step above `MAX_STEP`; volume of the squashed sphere within 2% of rest.
- `contacts`: a two-segment bounce yields one contact at the boundary with
  the floor normal and the right normal speed; a gather yields the catch at
  `startedT`; a touch is not double-counted; a backward time step empties the
  ledger; a flight that has ended still rings from the ledger.
- `collide`: closest points against hand-computed cases; `pushOut` leaves an
  outside point bit-identical and puts an inside point on the surface.
- `bodies`: an idle pose gives fourteen capsules with finite ends and radii
  inside the profile bounds; capsules track the joints of a running pose.
- `crowd`: two athletes 0.7 m apart, one on the other's right, crowd the
  right arm and not the left; 3 m apart, nothing; the coping crowds an
  athlete at 17.8 m and not at 16.5 m; a trajectory through the trunk within
  0.3 s yields away from the line; the same trajectory with this athlete as
  the ruled touch yields nothing; after the ball is past, the yield fades.
- `tissue`: at rest zero; a fresh footfall displaces the thigh band and the
  displacement decays to under 5% by the end of the stance; the `firm` band
  is a third of `soft`; a rigid band is exactly zero.
- `pose`: `solvePose` with `crowd` absent is byte-identical (JSON) to today;
  with `right: 1` the right hand's swing amplitude is below the left's; with
  a `yield`, the chest moves in its direction.
- `skin`: `deform` with nothing leaves the position attribute byte-identical;
  a sphere pressed into the jersey moves only vertices inside its bounds and
  moves them out of it.
- `world`: a frame bound for `live` at t and then `inset` at an earlier t
  produces the same vertices for the inset as binding `inset` alone.

Integration and headless (Playwright, extend `tests/browser.mjs` and the
Player Lab check): the "Soft bodies" checkbox exists and toggles without a
console error; `broadcast.html?soft=0` starts unchecked; `playerlab.html?colliders=1`
draws the overlay. `node --run typecheck` in both packages, the root suite
(the golden and the gates are the proof the engine is untouched), and
`gyre3d`'s existing suite, including the locomotion self-intersection tests,
which the crowd term must not regress.

## 8. Out of scope

- Any change to what the engine rules: no deflection, no new touch, no moved
  athlete. A ball the engine sends through a body is drawn with the body
  yielding, not with the ball diverted.
- A general cloth or tetrahedral solver. The kit's drape stays `Pose.drape`.
- Hair, beards and shoes: rigid as today.
- Collision with the Keep, the Collar and the crowd: the engine keeps every
  athlete outside the Collar, and the roof, the Halo and the seating are out
  of reach.
- Sound for contacts (`sound.ts` is a separate concern with its own toggle).
