# Physics-first engine (0.3): what landed

Opened 6 September 2026 as a handoff mid-rework; closed the same day when the
rework finished. Read it with
`docs/superpowers/specs/2026-09-06-physics-engine-design.md` (the design) and
`docs/superpowers/plans/2026-09-06-physics-engine.md` (the plan). The
architecture itself is documented where it belongs: `docs/design/02-engine.md`
12.5 and 12.10, the README's Architecture and Calibration sections, and
`docs/design/04-visual-match-contract.md`.

## The principle

Sample the execution, integrate the ball, read the outcome. Nothing about a
shot or a pass is decided at release. `src/engine/physics/` is RNG-free
(launch solve, surfaces, the rotating aperture, reach envelopes, the execution
spreads, the analytic estimator); `src/engine/positional/flight.ts` resolves a
tick's slice of a flight and draws only at a contact; `actions/shot.ts` and
`actions/pass.ts` stopped resolving anything and became price adapters over
the estimator.

## Where it landed

- Engine `0.3.0`. Golden `c611716c` -> `0374e3d7` (`tests/golden.test.ts`
  carries the change-log line).
- Calibration: `node --run calibrate:match -- gyre 400 --shards=8` passes all
  twenty strict bands and every liveness band. The report is pasted in the
  README. No target was relaxed; Spout retention came in at 61.3%, clear of
  its knife-edge bound for once.
- `node --run probe:physics` is new: it Monte Carlos the resolver on a grid of
  shot and pass postures and prints it beside the closed forms that price
  them. `src/calibrate/probePhysics.test.ts` pins the cells.
- Full suite and typecheck pass.

## The calibration that got it there

The blocking item when this document was opened was a scoring mix that had
collapsed onto the jab: 25.7 scores a match at 1.05 points each, two-point
conversion 8.6% against a floor of 15%. Two changes fixed the shape, and
neither was a tuning constant:

1. **A set Warden is not rushed.** `HAND_SETTLE_SEC` models a hand still
   travelling to the crossing point. A Warden with the shooter inside
   `WARDEN_SET_RANGE` has his arm out over the Collar before the release, so
   the rushed term never applied to him; it was, and the physics said a 4 m
   jab beat him 55% of the time. Clamping his spare time at `HAND_SETTLE_SEC`
   took that to 25% and the AI stopped living in the Cinder.
2. **The vertical gate is the lever that separates a lob from a jab.**
   `SHOT_PITCH_SD` 0.012 -> 0.009 and `SHOT_SPEED_SD` 0.03 -> 0.02: at 4 m the
   vertical acceptance is 1.0 either way, at 12 m it moved 0.59 -> 0.76. That
   is the only lever in the model that reaches long shots and not short ones.

The rest was ordinary: `AIM_SIGMA_RAD` 0.034 -> 0.025, `LEAD_COMP` 0.75 ->
0.85, `HAND_SD` 0.22 -> 0.27, `INTERCEPT_BASE` -0.6 -> -1.1, `LANE_HAND_SD`
0.35 -> 0.45, `PASS_LEAD_ERR` 0.004 -> 0.003, and a low pass to a receiver
against the Verge (`PASS_VERGE_BAND`, `PASS_VERGE_AIM`) for the balls that
were clearing the coping.

## What is still open

1. **The price ignores the fingertip.** `shotProbabilities` subtracts the
   Warden's palm and not his tip, so it prices a contested 4 m jab about
   twenty points above what the resolver delivers (31% measured, 53% priced);
   at 9 m the gap is seven points. `probePhysics.test.ts` asserts the size of
   the gap rather than accepting it. The fix is to carry the deflected flight
   into the lateral gate -- a tip is `TIP_DEFLECT_RAD` over what is left of
   the run to the drum face, about twice the half-slack, so it is close to a
   loss. It is a few lines, and it re-opens the whole calibration, which is
   why it was measured and left rather than done in the same pass.
2. **Wall passes.** 9.7 attempts a match against 55 on the 0.2 engine, just
   above the liveness floor of 8. `solveWallAim` says most coping rebounds
   arrive low, the estimator prices them honestly and the AI stopped taking
   them. If the coping is meant to be busier, `WALL_TANGENT` (0.85) or
   `CATCH_BAND` are the levers; the band passes as it stands.
3. **Lane intercepts never fire in the probe.** At the probed postures a lane
   defender 0.3-0.8 m off a 5 or 10 m pass intercepts 0% of the time while
   the estimator prices 9%: `laneReactionSec` plus hand travel is about 0.45 s
   and the ball is past him before that. Match intercepts are 50 a match, so
   they come from somewhere else (deeper in the lane, or slower balls). Worth
   understanding before anyone tunes `REACT_LANE`.
4. **`blocking` is dead at 60 games an arm.** The attribute the whole rework
   revolves around cannot move `wardenBlockRate` out of the noise (claim t
   1.11), because a set Warden's only channel is `HAND_SD_SWING` (0.08)
   against a base `HAND_SD` of 0.27. `catching` (14.86) and `windowReading`
   (6.26) are LIVE; `throwAccuracy` moves matches but not `coneConversion`.
   The README carries the table. Widening the swing is a calibration change.
5. **Warden-contact majors still never occur** (`WARDEN_CONTACT_RANGE` 0.6 m
   is inside `BODY_DIAMETER_M` 0.68 m and `separateBodies` runs first). That
   is a dead law, tracked with the others in
   `docs/design/02-engine.md`, and untouched by 0.3.

## Traps that still apply

- `constrainFlight` truncates at the first surface; the resolver reads the
  outcome where the flight stops. A hand-built segment that ends mid-air is
  treated as reaching the floor.
- `contactAt` reports `t0` for a ball already inside a reach cylinder;
  `contacts` on the flight is what stops a player touching twice. A knock or
  fumble creates a new loose flight with empty `contacts`.
- A set Warden has no hand travel, no reaction and no rushed term; everything
  about his blocking is `HAND_SD`, `HAND_SD_SWING`, `PALM_R` and `FINGER_R`,
  plus `REACQUIRE_HAND` while he is reacquiring after a band switch.
- `wallReflection` takes a `tangentOverNormal` ratio; the default 1 keeps the
  geometry tests. The engine passes `WALL_TANGENT / BALL_COR`.
- A rejected pass or shot over the coping is judged by ball bottom above 0.9 m
  at the coping face (`surfaces.ts`).
