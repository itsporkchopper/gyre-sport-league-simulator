# Physics-first engine (0.3): handoff

Written 6 September 2026, evening, for whoever continues the rework. Read
this with `docs/superpowers/specs/2026-09-06-physics-engine-design.md` (the
design) and `docs/superpowers/plans/2026-09-06-physics-engine.md` (the plan).
`CLAUDE.md` invariants still apply; determinism and the RNG rules are the
ones most easily broken here.

## Where the work is

- Worktree `~/misc-repos/gyre-physics`, branch `engine-physics`, cut from
  `league-gm` at `b2909fe`. Commits so far: the fixed 50 Hz step (carried in
  as a patch; the same changes sit **uncommitted** in the main checkout
  `~/misc-repos/gyre-sport-league-simulator`, do not lose them), the spec,
  the plan, the physics modules, and `5fbbf3b` "Engine 0.3 WIP: the flight
  resolver replaces the drawn outcome". Anything after that is uncommitted
  tuning in the worktree; check `git status`.
- `node_modules` in the worktree is a symlink to the main checkout's.
- Other sessions: `engine-laws` (worktree `~/misc-repos/gyre-laws`) edits
  `loop.ts` (`resolveHeld`, `contestFoul`), `contest.ts`, `constants.ts`
  (`GROUNDBALL_CHASE` 2.0 -> 1.0 with `CHASE_MULT_MIN/MAX`), `movement.ts:461`,
  `roster.ts`, `calibrate/{targets,measure,sample}.ts`. Merge those as a pair
  of values, not one. `gyre3d/` is owned by another session; its
  `tests/camera.test.ts` pacing bound reads the engine stream and will move.

## What is done

The principle is inverted: sample the execution, integrate the ball, read
the outcome. Nothing about a shot or pass is decided at release.

- `src/engine/physics/` (RNG-free, on the gates allowlist), each with tests:
  `launch.ts` (ballistic solve, `perturbLaunch`, `flatThrow`, `solveWallAim`,
  `timeToHeight`), `surfaces.ts` (`firstSurfaceHit`, `reflect`; a
  bit-identical extraction of the old `constrainFlight` geometry),
  `aperture.ts` (`windowCrossing`: the drum face at the crossing instant,
  heading evaluated then, lateral acceptance as TDD 8.1's projected slot,
  `score | throat | drum | null`), `reach.ts` (`reachOf`, `contactAt`,
  `interceptPoint`), `execution.ts` (release spreads, reactions, hand
  placement, catch and intercept quality, all mean-zero at `centerOf`),
  `estimate.ts` (`pLateral` with a lead bias, `pVertical`, `pHandRace`,
  `pReachInTime`).
- `src/engine/positional/flight.ts`: `stepFlight(s, rng, t0, t1)` resolves a
  tick's slice: hands (earliest first, id order), then the drum face, coping,
  roof, floor. Returns a `FlightOutcome`; the loop's `onFlightOutcome` emits
  the events. Draws happen only at contacts. Passes may bounce on the floor
  up to `PASS_BOUNCES` times while still heading to the receiver.
- `state.ts`: `FlightState` has `hands` (id -> react instant) and `contacts`;
  `FlightResolution` is `shot | pass | loose (with an optional blocked shot
  carried for a deflected score, 4.4) | recover | stillShot`. Shot outcomes
  are emitted when the fate is known, so a blocked shot's `shot` event waits
  for its rebound to land or score.
- `loop.ts`: `releaseShot` aims through the Throat centre at the heading
  predicted for the arrival (`LEAD_COMP`), `releasePass` aims at the
  receiver's hands or the coping (`solveWallAim`, capped at the coping
  height) and builds legs with `throwLegs`; `resolveBall` calls
  `stepFlightAndRecord`; the shootout uses the same call on elapsed time.
  Plugging is drawn at the Warden's contact.
- `restarts.ts`: the Still Shot throws through `stillShotError`;
  `finishStillShot(state, sink, rng, made, entryHeading)` takes the read.
- `actions/shot.ts` and `actions/pass.ts` are price adapters over the
  estimator; `select.ts`/`values.ts` are unchanged apart from
  `wallReflection(..., WALL_TANGENT / BALL_COR)` and `wallPoint` in the wall
  pass options. `geometry/coping.ts` gained the `tangentOverNormal` law.
- `movement.ts`: receivers and reacting defenders target
  `interceptPoint` of the actual flight.
- Tests: `src/engine/physics/*.test.ts`, `tests/ballRealism.test.ts`
  (rewritten, 23 cases), `film`, `realtime`, `movementRealism` patched.
  `tests/gates.test.ts` allowlists `src/engine/physics`.

## Calibration state (the blocking item)

`node --run calibrate:match -- gyre 40 --shards=8` (about 75 s) after the last
retune (uncommitted constants: `HAND_SD 0.22`, `HAND_LATE_SD 0.35`,
`HAND_SETTLE_SEC 0.2`, `WARDEN_SET_RANGE 8`, set Warden reaction 0,
`TIP_DEFLECT_RAD 0.15`, `LANE_HAND_SD 0.35`, `CATCH_BASE 3.9`,
`CATCH_MOVING 0.3`, `PASS_YAW_SD 0.026`, `INTERCEPT_BASE -0.6`):

| band | value | band | note |
|---|---|---|---|
| scores per match | 25.7 | 15..25 | just over |
| points per score | 1.05 | 1.2..1.6 | too few two-pointers |
| two-point conversion | 8.6% | 15..40% | too low |
| two-point makes | 1.3 | >= 2 | too low |
| one-point conversion | 46% | >= 25% | high but in band |
| one-point makes | 24.4 | <= 26 | on the edge |
| balls over the coping | 3.3 | <= 3 | just over |
| intercepts | 56 | 12..90 | centre was 38 |
| possessions | 208 | <= 300 | centre was 135 |
| turnovers | 84 | <= 130 | centre was 60 |
| Warden blocks | 14.2 | 4..35 | good (old 14.5) |
| wall-pass completion | 36% | <= 90% | old 68%; attempts 13 vs old 55 |

Everything else passes. The previous retune step (set range 5, reaction
0.05) had two-point conversion 16.7% and one-point 54%, scores 33: the set
Warden with zero reaction is now too strong on shelf shots and the AI has
responded by taking jabs. Diagnosis and levers, in order:

1. **Two-point conversion.** `WARDEN_SET_RANGE` is 8 (the Cinder); a shelf
   shooter at 9 m sits just outside it, so the Warden reacts in
   `REACT_BLOCK` (0.32 s) and the ball (14.3 m/s) reaches the Ring in about
   0.48 s: spare 0.03 s, rushed hand, palm about 15%. That is not the
   problem. The lateral gate is: yaw sd 0.034 rad times 9 m is 0.31 m against
   a half slack of 0.135 m, giving about 34% before the lead bias
   (`LEAD_COMP 0.75` leaves a quarter of the rotation lead as a bias, about
   0.1 m at 9 m). Try `AIM_SIGMA_RAD 0.034 -> 0.028` and `LEAD_COMP 0.85`,
   and check `probe:physics` style: shoot 2000 centred 9 m shots with no
   Warden through `stepFlight` and count scores; the old anchor was 0.45 open
   and 0.30 with the Warden on axis (`ANCHOR_P_9M_*` in constants, still
   `MEASURED: false`).
2. **One-point conversion.** Jabs face a set Warden with reaction 0 and
   `HAND_SD 0.22` (palm 38% settled). If lowering yaw sd pushes one-pointers
   over 26 makes, raise the jab's vertical spread (`SHOT_PITCH_SD` applies to
   both; add a jab-specific term) or widen `HAND_SD_SWING`. The AI picks
   jabs because `pScoreFrom` says so; fix the physics and the estimator
   follows, do not bias the decision layer.
3. **Over the coping (3.3 vs 3).** Passes to receivers near the Verge miss
   at hand height and clear the 0.9 m wall. `PASS_YAW_SD` is already 0.026.
   Options: passers aim lower for a receiver within 2 m of the coping
   (aim height 1.2 in `releasePass` when `radiusOf(target) > pitchRadius - 2`),
   or `PASS_LEAD_ERR 0.004 -> 0.003`.
4. **Intercepts and possessions.** Still about 50% above the old centres.
   `LANE_HAND_SD 0.35 -> 0.45` and `INTERCEPT_BASE -0.6 -> -1.0` cut clean
   takes; `REACT_LANE 0.35 -> 0.4` cuts hands in the lane. Passes per match
   (1154) and completion (about 0.87) are close to the old 1086.
5. **Wall passes.** 13 attempts against the old 55, because the estimator's
   `solveWallAim` says most rebounds arrive low. If the liveness band
   (>= 8) holds, leave it; if the user wants the old volume, raise
   `WALL_TANGENT` (0.85) or let `catchQuality` accept 0.3 m balls more
   cheaply (`CATCH_BAND`).

Loop: edit `src/engine/positional/constants.ts` (banner "Execution and
hands"), run `gyre 40 --shards=8`, then confirm at `gyre 400 --shards=8`
(about 15 min). Every band must pass, including liveness. The
`spoutRetention` bound sits at 65% and cannot be tightened by tuning; see
`targets.ts` header.

## Remaining tasks after calibration

1. `src/engine/positional/ai.test.ts` "blocks less while reacquiring" fails:
   a set Warden's reaction is 0 whether or not he is reacquiring. Make
   reacquiring widen the placement (`handPlacementSd` times
   `1 + REACQUIRE_HAND` when `reacquiring`) in both `flight.ts` (the
   `resolveContact` warden branch; it needs `reacquireUntilT`) and
   `actions/shot.ts`, so the price and the physics both fall.
2. Remove dead constants and their imports: `VERT_*`, `BLOCK_BASE`,
   `BLOCK_GAP`, `BLOCK_EARLY`, `BLOCK_OTHER_BASE/SKILL`, `RING_*` (gone with
   the old shot.ts), `DEFLECT_IN_P`, `TIP_P`, `OVER_COPING_P`,
   `MISS_REBOUND_*`, `LEAD_COMP_FLOOR`, `PASS_BASE/ACC/CATCH/MOVING/
   WALL_PENALTY`, `INT_*`, `PASS_OVER_COPING_P`, `PASS_LONG_M`,
   `WALL_ERR_*`, `GROUND_REACTION`, `ENGAGED_RANGE` if unused,
   `WALL_AIM_HEIGHT` if `solveWallAim` always succeeds. `grep -rn` each.
3. `src/calibrate/probePhysics.ts` + `package.json` script `probe:physics`:
   Monte Carlo the physical model on a grid (shot distance 4/9/14 m, offset
   0/20 deg, Warden gap 0/10 deg; pass 5/10 m with a lane defender at
   perp 0.3/0.8 m) through `stepFlight` on a bare `createMatchState`, print
   against `shotProbabilities`/`passProbabilities`, and pin a few cells
   within 0.08 in a test. The spec section 4.5 describes it.
4. Bump `engineVersion` to `0.3.0` (grep `engineVersion` under `src/engine`),
   run `node --run probe:fingerprint`, paste into `tests/golden.test.ts` with
   a change-log line, explain in the commit (invariant 9).
5. Full suite `node --run test` (about 15 min) and `node --run typecheck`.
   `tests/calibration.test.ts` runs 60 matches against the loose bands.
6. Docs: rewrite `docs/design/02-engine.md` 12.5 (shot, pass, contests) and
   12.10 file list around `flight.ts` and `physics/`; add the 0.3 paragraph
   to `docs/design/04-visual-match-contract.md` (the renderer contract is
   unchanged: `pos/height/velocity/visible/carrier/gather/flight.trajectory/
   touch`); update the README architecture bullet and paste the 400-match
   calibration block. Delete `scratch_tally.ts` at the worktree root.
7. `probe:attributes --only` for throwAccuracy, throwTouch, catching,
   blocking, anticipation, windowReading (sharded, see
   `~/.claude/.../memory/gyre-attribute-wiring.md`); report which are LIVE.
8. Memory: add a `gyre-physics-engine` note (golden, constants that matter,
   the set-Warden model, the merge with `engine-laws`).

## Traps

- `constrainFlight` truncates at the first surface; the resolver reads the
  outcome where the flight stops. A hand-built segment that ends mid-air
  (old tests did this) is treated as reaching the floor.
- `contactAt` reports `t0` for a ball already inside a reach cylinder;
  `contacts` on the flight is what stops a player touching twice. A knock or
  fumble creates a new loose flight with empty `contacts`.
- The set Warden (`WARDEN_SET_RANGE`) has no hand travel and no reaction;
  everything about his blocking is `HAND_SD`, `HAND_SD_SWING`,
  `HAND_SETTLE_SEC`, `HAND_LATE_SD`, `PALM_R`, `FINGER_R`.
- `wallReflection` takes a `tangentOverNormal` ratio; the default 1 keeps
  the geometry tests. The engine passes `WALL_TANGENT / BALL_COR`.
- A rejected pass or shot over the coping is judged by ball bottom above
  0.9 m at the coping face (`surfaces.ts`).
- Never sleep-wait in the shell for background jobs; run them with
  `run_in_background` and read the output file.
