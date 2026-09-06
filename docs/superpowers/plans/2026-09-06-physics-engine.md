# Physics-first ball Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ball outcomes (score, rim, miss, block, tip, deflection, catch, drop, interception, over the coping) emerge from an integrated flight meeting hands, the rotating aperture and the venue, with randomness only in execution.

**Architecture:** A pure `src/engine/physics/` layer (launch solve, execution noise, aperture crossing, surfaces, reach envelopes, analytic estimator) under the positional loop; `releaseShot`/`releasePass` sample a release velocity and build the flight; a per-tick resolver in `positional/flight.ts` evaluates contacts on the tick's sub-segment; `actions/shot.ts` and `actions/pass.ts` become adapters over the estimator so `select.ts`/`values.ts` are untouched.

**Tech Stack:** TypeScript (tabs, double quotes, `import type`, `noUncheckedIndexedAccess`), vitest, zero runtime dependencies.

**Spec:** `docs/superpowers/specs/2026-09-06-physics-engine-design.md`

## Global Constraints

- Every stochastic function takes `Rng` first; nothing in `src/engine/physics/` draws (add the directory to the RNG-free allowlist in `tests/gates.test.ts`).
- Events are the single source of truth: the same kinds and payloads as today are emitted, only later (at contact).
- Every engine knob in `src/engine/positional/constants.ts` under a banner with its rationale; every TDD number cites its section; levers mean-zero at `centerOf(key)`.
- `simulateDetailed` stays bit-identical to `simulate`; presence-gated layers stay byte-identical.
- The seam changes only in `engineVersion` (`0.2.0` -> `0.3.0`).
- No drag. Gravity-only analytic segments (`BallTrajectorySegment`) remain the flight representation.
- Do not touch `resolveHeld`, `contestFoul`, the chase multiplier at `movement.ts:461`, `roster.ts`, `calibrate/measure.ts`, `calibrate/sample.ts` (owned by `engine-laws`).

---

## File map

| File | Responsibility |
|---|---|
| `src/engine/physics/launch.ts` (new) | `solveLaunch`, `perturbLaunch`, `segmentFromVelocity` |
| `src/engine/physics/execution.ts` (new) | `shotError`, `passError`, `stillShotError`, `handPlacementSd`, `reactionSec` |
| `src/engine/physics/aperture.ts` (new) | `windowCrossing` (incremental, ruleset-driven) |
| `src/engine/physics/surfaces.ts` (new) | `firstSurfaceHit`, `reflect` (drum, roof/halo, coping, floor) |
| `src/engine/physics/reach.ts` (new) | `reachOf`, `contactWindow`, `interceptPoint` |
| `src/engine/physics/estimate.ts` (new) | `pLateral`, `pVertical`, `pHandRace`, `pReachInTime` |
| `src/engine/positional/flight.ts` (new) | Per-tick flight resolver: contacts, aperture, surfaces, floor |
| `src/engine/positional/ballMotion.ts` | `constrainFlight` -> `surfaces.ts`; `canEnterWindow` -> `aperture.ts` |
| `src/engine/positional/actions/shot.ts` | Adapter: `shotProbabilities` from `estimate.ts`; `sampleShot` deleted; `releaseVelocity` helper |
| `src/engine/positional/actions/pass.ts` | Adapter: `passProbabilities` from `estimate.ts`; `samplePass` deleted |
| `src/engine/positional/state.ts` | `FlightPlan` replaces the pre-decided `FlightResolution`; `contacts` on the flight |
| `src/engine/positional/loop.ts` | `releaseShot`/`releasePass` build flights from a sampled release; arrival switch trimmed to loose/recover/stillShot; per-tick call into `flight.ts` |
| `src/engine/positional/movement.ts` | Receiver/interceptor/Warden targets from `reach.interceptPoint` |
| `src/engine/positional/restarts.ts` | Still Shot throws through the release model |
| `src/engine/positional/constants.ts` | New banner "Execution and hands"; dead constants removed |
| `src/calibrate/probePhysics.ts` (new) | Estimator vs Monte Carlo grid |
| `tests/physicsScenarios.test.ts` (new), `tests/ballRealism.test.ts` (rewrite) | Scenario coverage |

---

### Task 1: launch solve and perturbation

**Files:** Create `src/engine/physics/launch.ts`, `src/engine/physics/launch.test.ts`.

**Interfaces (produces):**
```ts
export interface Vec3 { x: number; y: number; z: number }
/** Initial velocity through `to` at height `toZ` from `from` at `fromZ` with speed `speed`, the flat (lower) solution; null if unreachable. */
export const solveLaunch = (from: Vec2, fromZ: number, to: Vec2, toZ: number, speed: number, gravity?: number): Vec3 | null;
/** Rotate by yaw (rad, about z) and pitch (rad, about the horizontal normal) and scale speed by (1 + speedFrac). */
export const perturbLaunch = (v: Vec3, err: { yaw: number; pitch: number; speedFrac: number }): Vec3;
/** The gravity-only segment from a velocity until `endT`. */
export const segmentFromVelocity = (from: Vec2, fromZ: number, v: Vec3, startT: number, endT: number, gravity?: number): BallTrajectorySegment;
/** Time for a ballistic segment to reach height `z` on the way down, or null. */
export const timeToHeight = (fromZ: number, vz: number, z: number, gravity?: number): number | null;
```

- [ ] Test: `solveLaunch({x:0,y:9},1.7,{x:0,y:0.8},1.5,14.3)` gives a velocity whose segment (via `segmentFromVelocity` and `sampleTrajectory` at the arrival time) passes within 1 mm of `(0, 0.8)` at height 1.5 and has speed 14.3; `solveLaunch` to a point 40 m away at 10 m/s is null; `perturbLaunch` with zero error is identity, yaw of 0.1 rad rotates the horizontal component by 0.1 rad and keeps speed, `speedFrac` 0.1 scales speed by 1.1.
- [ ] Implement; run `npx vitest run src/engine/physics/launch.test.ts`; commit.

### Task 2: surfaces

**Files:** Create `src/engine/physics/surfaces.ts`, `surfaces.test.ts`; modify `ballMotion.ts` so `constrainFlight` calls `firstSurfaceHit`.

**Interfaces:**
```ts
export type SurfaceKind = "drum" | "roof" | "coping" | "floor";
export interface SurfaceHit { kind: SurfaceKind; u: number; t: number; pos: Vec2; height: number; normal: Vec3; overCoping: boolean }
export const firstSurfaceHit = (seg: BallTrajectorySegment, rs: Pick<ResolvedRuleset, "pitchRadiusM" | "ballDiameterM">): SurfaceHit | null;
export const reflect = (v: Vec3, normal: Vec3, corNormal: number, keepTangent: number): Vec3;
```
Drum hits count only below `KEEP_HALO_HEIGHT_M`; the coping hit is at `pitchRadiusM - r` outward-moving and `overCoping` when `height - r > COPING_HEIGHT_M`; the floor hit is the segment's own end when `endHeight <= r`.

- [ ] Test: a segment from (0,12) to (0,0.5) at height 1.5 hits the drum at r = 0.89; the same at height 2.5 does not (roof: a descending segment over the drum hits the roof at 2.09); a segment from (0,10) to (0,19) at height 0.5 hits the coping with `overCoping` false, at 1.5 true; `reflect((0,-10,0),(0,1,0),0.58,0.8)` is (0,5.8,0).
- [ ] Implement; `constrainFlight` keeps its behaviour (existing `ballRealism` cases 101, 163, 214, 227 pass); commit.

### Task 3: aperture

**Files:** Create `src/engine/physics/aperture.ts`, `aperture.test.ts`; `canEnterWindow` delegates.

**Interfaces:**
```ts
export type Crossing = { kind: "score"; t: number; entryHeading: number } | { kind: "throat"; t: number } | null;
/** The first inward crossing of the drum cylinder on `seg` between `t0` and `t1`, judged against the Window at the heading it has at the crossing instant. */
export const windowCrossing = (seg: BallTrajectorySegment, t0: number, t1: number, headingAtT: (t: number) => number, rs: Pick<ResolvedRuleset, "windowWidthM" | "throatDepthM" | "ballDiameterM">): Crossing;
```
Checks: inward normal velocity; whole-ball lateral clearance and height band at the plane and at the throat depth; a lateral miss of less than one ball radius is `"throat"`.

- [ ] Test: a segment aimed at the Window centre with heading 0 scores; with the heading function advancing 6 deg/s and a 1 s flight from 12 m the crossing at heading 6 still scores (12 m, 6 deg offset in cone); at 40 deg offset it is a throat clip or null; a ball at height 1.0 does not score; `acceptanceHalfAngle` agreement: a dead-centre ball at 36 deg scores, at 38 deg does not.
- [ ] Implement; commit.

### Task 4: reach and intercept points

**Files:** Create `src/engine/physics/reach.ts`, `reach.test.ts`.

**Interfaces:**
```ts
export interface Reach { radiusM: number; heightM: number }
export const reachOf = (attrs: Pick<GyreAttributes, "reach">): Reach;
/** Earliest instant in [t0, t1] at which the ball on `seg` is inside the envelope of a body at `pos`, or null. */
export const contactAt = (seg: BallTrajectorySegment, t0: number, t1: number, pos: Vec2, reach: Reach): number | null;
/** Earliest point on the flight the runner can reach (at `vmax`, starting at `reactAt`) before the ball, or null. */
export const interceptPoint = (segments: readonly BallTrajectorySegment[], runner: { pos: Vec2; vmax: number; reach: Reach }, reactAt: number): { pos: Vec2; t: number } | null;
```
- [ ] Test: a body at (0,5) with reach 1 m contacts a segment along x=0 from y=9 to y=0.8 at the time the ball is at y=6; a runner at (3,5) with vmax 6 m/s reacting at 0 reaches the flight; at vmax 1 does not; height above `heightM` never contacts.
- [ ] Implement; commit.

### Task 5: execution noise and estimator

**Files:** Create `src/engine/physics/execution.ts`, `estimate.ts`, `estimate.test.ts`; constants banner "Execution and hands".

**Interfaces:**
```ts
export interface LaunchError { yawSd: number; pitchSd: number; speedSdFrac: number }
export const shotError = (attrs, fatigue: number, distanceM: number, ctx: { nightForm: number; clutchAdj: number }): LaunchError;
export const passError = (attrs, fatigue: number, distanceM: number, receiverSpeed: number, wall: boolean): LaunchError;
export const stillShotError = (attrs, clutchAdj: number): LaunchError;
export const blockReactionSec = (attrs, reacquiring: boolean): number;
export const laneReactionSec = (attrs): number;
export const handPlacementSd = (attrs, lateness: number): number;
// estimate.ts
export const pLateral = (yawSd: number, d: number, arrivalOffsetDeg: number, cone: ConeSpec, ballDiameterM: number): { pIn: number; pRim: number };
export const pVertical = (err: LaunchError, d: number, speed: number, launch: Vec3, sillM: number, headM: number, ballDiameterM: number): number;
export const pHandRace = (marginSec: number, placementSd: number, palmR: number, fingerR: number): { pPalm: number; pTip: number };
export const pReachInTime = (distanceM: number, vmax: number, reactSec: number, ballSec: number, reach: number): number;
```
Constants (initial values, all to be re-centred by calibration): `SHOT_PITCH_SD = 0.012`, `SHOT_PITCH_SWING = 0.005`, `SHOT_SPEED_SD = 0.03`, `SHOT_SPEED_SWING = 0.012`, `SHOT_RANGE_GROWTH = 0.06` (per m beyond range), `PASS_PITCH_SD = 0.02`, `PASS_SPEED_SD = 0.04`, `TOUCH_SWING = 0.4`, `PASS_LEAD_ERR = 0.06` (rad per m/s of receiver speed), `REACT_BLOCK = 0.32`, `REACT_BLOCK_SWING = 0.12`, `REACT_LANE = 0.35`, `REACT_LANE_SWING = 0.15`, `HAND_SPEED = 5`, `HAND_SD = 0.32`, `HAND_SD_SWING = 0.1`, `HAND_LATE_SD = 0.5`, `PALM_R = 0.11`, `FINGER_R = 0.24`, `BLOCK_COR = 0.35`, `TIP_DEFLECT_RAD = 0.06`, `FUMBLE_COR = 0.3`, `CATCH_BASE = 2.6`, `CATCH_SKILL = 0.04`, `CATCH_SPEED = 0.08`, `CATCH_HEIGHT = 1.2`, `CATCH_MOVING = 0.4`, `INTERCEPT_BASE = 0.4`, `INTERCEPT_SKILL = 0.04`, `INTERCEPT_KNOCK = 0.5`, `WALL_AIM_HEIGHT = 0.55`, `WALL_TANGENT = 0.85`, `LEAD_COMP_SWING = 0.5`.

- [ ] Test: `pLateral` reproduces the old `shotProbabilities.pLateral` within 1e-6 for yawSd = old sigma/d; `pVertical` for a centred 9 m shot is between 0.7 and 0.9 and falls with distance; `pHandRace` at margin -1 s gives ~0 palm and at +1 s gives `P(|N(0,sd)|<palmR)`; every `*Error` at `centerOf` equals its base constant.
- [ ] Implement; commit.

### Task 6: state and the per-tick flight resolver

**Files:** Modify `state.ts` (`FlightPlan`, `contacts`), create `positional/flight.ts`, `flight.test.ts`.

**Interfaces:**
```ts
export type FlightPlan =
	| { kind: "shot"; releaseRadiusM: number; offsetDeg: number; value: number; assist: string | null; wall: boolean; blocker: string | null; deflected: boolean; tipped: boolean }
	| { kind: "pass"; intended: string; wall: boolean; copingBearing: number | null }
	| { kind: "loose"; origin: GroundOrigin }
	| { kind: "recover"; player: string }
	| { kind: "stillShot"; side: Side; shooter: string; context: "major" | "shootout"; bearing: number };
export interface FlightContact { by: string; atT: number; kind: "palm" | "tip" | "catch" | "fumble" | "intercept" | "knock" | "miss" }
export type FlightOutcome =
	| { kind: "score"; entryHeading: number }
	| { kind: "rim" } | { kind: "surface"; hit: SurfaceHit } | { kind: "floor" } | { kind: "overCoping" }
	| { kind: "caught"; by: string } | { kind: "intercepted"; by: string } | { kind: "fumbled"; by: string; velocity: Vec3 } | { kind: "blocked"; by: string; velocity: Vec3 } | { kind: "tipped"; by: string; velocity: Vec3 }
	| null;
/** Advance the flight over (t0, t1]: player contacts first (earliest, id order), then the aperture, then surfaces, then the floor. Draws only at contacts. */
export const stepFlight = (s: MatchState, rng: Rng, t0: number, t1: number, hands: readonly HandState[]): FlightOutcome;
```
`HandState` is per-player transient state kept on `PlayerLive` (`hand: { reactAt: number; targetPos: Vec2 | null } | null`) written at release by the loop.

- [ ] Test (state built with `createMatchState`, players placed with `placeAt`): a zero-error 9 m shot with no defenders returns `score` on the tick the ball crosses r = 0.8; a Warden at r 2.2 on the axis with `reactAt` far in the past and an rng seeded to a palm returns `blocked` before the crossing; a pass whose receiver stands on the arrival point returns `caught`; a pass to a receiver 6 m away from the arrival point returns `floor`.
- [ ] Implement; commit.

### Task 7: shots through the physics

**Files:** Modify `loop.ts` (`releaseShot`, `resolveBall`, `resolveArrival`), `actions/shot.ts` (adapter, delete `sampleShot`), `movement.ts` (Warden hand target), `constants.ts` (delete `DEFLECT_IN_P`, `TIP_P`, `OVER_COPING_P`, `VERT_*`, `BLOCK_BASE`, `BLOCK_GAP`, `BLOCK_EARLY`, `BLOCK_OTHER_BASE/SKILL`, `RING_BLOCK_*`, `MISS_REBOUND_*`, `LEAD_COMP_FLOOR`), `tests/ballRealism.test.ts`, `ai.test.ts`.

- [ ] `releaseShot`: geometry as today; `shotProbabilities` still computed (telemetry `wardenOnAxisShotsFaced`, intel); release = `solveLaunch` to the Window centre at the compensated heading, `perturbLaunch` with three `gauss` draws; flight with `plan.kind = "shot"`, outcome fields null; `constrainFlight`; set `hand` on the Warden and on other defenders within `BLOCK_OTHER_RANGE` of the line with their reaction times. Plugging draw moves to the contact.
- [ ] `resolveBall` case flight: `stepFlight` each tick; on an outcome, the existing emit code (score / shot with outcome mapped: `rim` -> `"rim"`, `surface`/`floor` after no hand -> `"miss_wide"` or `"miss_short"` by whether the ball was inside the cone laterally at the drum, `blocked` -> `blocked_warden`/`blocked_other`, `overCoping` -> `miss_wide` + `overCoping`).
- [ ] Tests: `physicsScenarios.test.ts` shot cases from the spec section 7; `ai.test.ts` reacquiring case passes via the adapter; run the suite (except calibration) and `calibrate:match gyre 100 --shards=8`; tune the shot constants until `conversion1`, `conversion2`, `scoresPerMatch`, `Warden blocks` and `one/two-point makes` are inside their bands; commit.

### Task 8: passes through the physics

**Files:** Modify `loop.ts` (`releasePass`, arrival), `actions/pass.ts` (adapter, delete `samplePass`, `laneDefenders` kept for the estimator), `movement.ts` (receiver and interceptor targets from `interceptPoint`), `constants.ts` (delete `INT_*`, `PASS_OVER_COPING_P`, `WALL_ERR_*`, `PASS_BASE/ACC/CATCH/DISTANCE*/MOVING/WALL_PENALTY` where superseded), `tests/ballRealism.test.ts`, `tests/realtime.test.ts` wall-pass case.

- [ ] `releasePass`: aim at the receiver's predicted position (lead by the estimated flight time) at `HAND_HEIGHT`; wall pass aims at the reflection point at `WALL_AIM_HEIGHT` and the bounce is `reflect` with `BALL_COR`/`WALL_TANGENT`, second segment solved from the reflected velocity; three `gauss` draws; flight `plan.kind = "pass"`; receiver `hand.reactAt = t`, every opponent `hand.reactAt = t + laneReactionSec`.
- [ ] Contacts: receiver -> catch quality draw (`catch` + `hold`, or `fumbled` -> `drop` + loose); opponent -> intercept quality (`intercepted` -> `turnover intercept`; `knock` -> loose with `origin: "drop"`, so the existing ground pickup credits the turnover; `miss` -> flight continues, contact recorded).
- [ ] Tests: pass cases from the spec; `calibrate:match gyre 100`; tune `CATCH_*`, `INTERCEPT_*`, `REACT_LANE*`, `PASS_*` until passes, intercepts, wall passes, wall-pass completion and over-the-top are in band; commit.

### Task 9: Still Shot, recover, version, golden, docs

**Files:** `restarts.ts` (`advanceProcedure`, `finishStillShot`), `loop.ts` (release-and-recover flight: the roll is a `loose` flight with `plan.kind = "recover"`, arrival unchanged), `engine.ts` / wherever `engineVersion` lives, `tests/golden.test.ts`, `docs/design/02-engine.md` 12.5, `docs/design/04-visual-match-contract.md`, `README.md`, `tests/gates.test.ts` allowlist, `src/calibrate/probePhysics.ts` + `package.json` script `probe:physics`.

- [ ] Still Shot: `stillShotError` release from the Cinder line at heading = shooter bearing; `made` read from `stepFlight` (the Keep is stopped, so `headingAtT` is constant); event payloads unchanged.
- [ ] Full suite green; `calibrate:match gyre 400 --shards=8` PASS; `probe:fingerprint` pasted with the change log entry; `probe:physics` output quoted in `02-engine.md`.
- [ ] Commit per item; final commit explains the golden.
