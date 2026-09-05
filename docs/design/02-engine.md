# Gyre engine — Core positional engine design

Extracted from the approved implementation plan (section 12). Companion to 01-infrastructure.md and 03-attributes-tactics.md.

## 12. Core positional engine — `src/engine/positional/`

### 12.1 State (`state.ts`) and write authority (`scheduler.ts`)

```ts
interface MatchState {
	t: number; turn: TurnNumber; clock: number; dir: 1 | -1;          // §7.1 laws 1.1, 1.2
	keep: { heading: number; omegaDegPerSec: number; stopped: boolean }; // 6·dir, 0 when stopped (Still Shot, stoppage)
	ball: BallState;
	players: Map<PlayerId, PlayerLive>; teams: Record<Side, TeamLive>;
	possession: { side: Side | null; startT: number; startHeading: number; index: number };
	stoppage: null | { reason: ClockStopReason; procedure: "stillShot" | "spoutRestart" | "contestedSpout" | "freePass" };
	advantage: null | { side: Side; sinceT: number; foul: PendingFoul };  // §7.8.2
	score: [number, number];
}
type BallState =
	| { kind: "held"; by: PlayerId; heldSinceT: number; steps: number; releaseUsed: boolean }   // §7.3.3–3.4
	| { kind: "flight"; by: PlayerId; purpose: "pass" | "wallPass" | "shot"; origin: Pos; target: Pos; releaseT: number; arriveT: number; intended?: PlayerId; copingPoint?: Pos; speedMps: number }
	| { kind: "ground"; pos: Pos; velMps: Vec; lastTouch: PlayerId; lastTouchSide: Side }
	| { kind: "transit"; enteredT: number; exitT: number; entryHeading: number; scoredBy: Side }  // dead, §7.4.5
	| { kind: "dead"; reason: ClockStopReason };
interface PlayerLive {
	id: PlayerId; side: Side; slot: SlotId | null; onPitch: boolean;
	pos: Pos /* {r, bearing} */; vel: Vec; target: { r: number; bearing: number } | null; mode: "track" | "hold" | "mark" | "ball" | "gate";
	attrs: GyreAttributes;            // FROZEN at match start (fatigue applies through multipliers, never here)
	fatigue: number; orbitLoadRevs: number; orbitLoadTotalRevs: number;
	isWarden: boolean; excludedUntilT?: number; foulsMinor: number; foulsMajor: number; dismissed: boolean;
	secondsPlayed: number; secondsAsWarden: number; distanceM: number; zoneSec: Record<Zone, number>;
}
```

`WRITE_AUTHORITY` (one owner per field, mma `scheduler.ts` pattern): `keep.heading` → clock integrator; `players.pos/vel` → movement integrator; `ball` → ball integrator + action resolvers; `fatigue/orbitLoad` → fatigue module (`tactics/fatigue.ts`); `score/possession` → resolvers; `fouls/exclusions` → fouls module; `attrs` → match start only; `stoppage/keep.stopped` → restarts module; `target/mode` → tactics (via PlayCall) and sub/band state machines; telemetry → `observe` only.

Timekeeping: `t` advances only in the running clock; stoppage procedures (Still Shot setup, Spout restart) advance a separate `wallSec` counter that never touches `t` or `heading`. Each Turn's last dt is clamped so `turnEnd.t === n·900` exactly.

### 12.2 The loop (`loop.ts`)

Variable-dt event loop. Per tick:

1. **Next instant** = min of: carrier's current action end; ball `arriveT`/`exitT`; carrier's cone-edge crossing time (±30°, ±36.5°, computed analytically from omega and carrier velocity); possession clock expiry (`heldSinceT + 4`); ground-ball first-arrival time; Turn end; exclusion ends; advantage lapse (4 s); sub/band state-machine step; `DT_MAX = 0.5 s`. `DT_MIN = 0.05 s`.
2. **Integrate dt**: `heading += omega·dt` (wrapped); movement for all on-pitch players (12.3); ball ground roll; fatigue accrual; per-player seconds/distance/zone/orbit integrals; `clock −= dt`, `t += dt`.
3. **Resolve the instant**: dispatch on what fired (action end → resolve action; ball arrival → catch/intercept/shot resolution; ground arrival → pickup contest; transit exit → Spout roll; clock expiry → violation roll; cone edge → carrier re-decides; Turn end → `turnEnd`).
4. **Continuous hazards** evaluated over the dt with rates × dt (strip attempts, marking fouls, Warden-contact, occupancy violations) — Bernoulli on `rate·dt` so the draw count depends on ticks but is deterministic given the seed.
5. `observe(telemetry, state, dt)` after all draws. Guard: `MAX_TICKS_PER_TURN = 40_000` (throws with diagnostics; termination test asserts < 200k ticks per match).

Match structure: `for turn in 1..3` (Spin at start: Window 12, Spout to 6, players outside the Verge in their semicircles, §7.2) → if level, Sudden Turn (CW, first score wins, ≤ 600 s) → if still level, shootout on `fork("shootout:<id>")`: alternating Still Shots from `stillShotOrder`, best of 3, then sudden death (§7.1 law 1.4). Benches/gates swap after Turn 1 (law 1.3). Turn break: `onTurnBreak` (tactics adjust, fatigue recovery).

### 12.3 Movement (`movement.ts`)

Targets come from the PlayCall formation: `bearing = heading + dir·offsetDeg` recomputed every tick in `track` mode; `hold` keeps the absolute bearing until the play trigger fires. Marking mode: defender target = point on the segment shooter→Keep at a role-specific stand-off (Warden: on the axis line between live shooter and Window at r 2.25; S markers: 1.2 m goal-side of their mark). Ball mode: carrier target chosen by the carry action. Gate mode: sub walking to the gate.

Kinematics in Cartesian then re-polarised: `vmax = speedCap(fatigue) · (0.55 + 0.45·speed/100)` (7.5 m/s at speed 100, fresh), `amax = 3 + 4·acceleration/100` m/s², lateral movement inside the Ring capped by `lateral` (`vmax_ring = 2.5 + 2.0·lateral/100`), arrival tolerance 0.3 m / `tolDeg`. Wardens orbit: their target bearing tracks the heading so their path length is `r·Δθ` and feeds orbit load.

Occupancy gate (§7.6): before moving a player across the 8 m or 3 m line inward, `ruleOccupancy` is consulted; a disciplined player waits at the line (`positioning`), a rushed one (play trigger fired, or `discipline` low) crosses with probability `CROWD_CROSS_BASE 0.04·(1 − z50(discipline))` and is then a Crowding foul if they play the ball while a fourth (§11.3 convention). Collar is impassable for movement (law 6.1); the only Collar violation is the Warden reach-block (Plugging, 12.6).

### 12.4 Carrier decision (`select.ts`, `values.ts`)

Action set (`ActionKind = shot1 | shot2 | shotTrail | pass | wallPass | dumpToWarden | hold | carry | releaseRecover`), instantiated per candidate: one `pass` per teammate with an open-enough lane, `wallPass` per teammate where a coping reflection point exists (12.5) and the receiver is moving, `shot1/shot2` by release radius (`shotTrail` = shot from offset < −10°), `carry` toward 2–3 candidate points (meet the leading edge at the shelf, step out for two, drive in for one), `hold` (duration up to remaining possession seconds), `releaseRecover` once (§7.3.4, beats a shadowing defender: after success the defender's stand-off resets), `dumpToWarden`.

`EV = pEst·value(success) + (1 − pEst)·value(failure) − fatigueCost − risk·riskPosture·(1 − z50(decision)·0.3) + play.evBias[kind] + receiverBias`. Values (`values.ts`): shot success = points; pass/carry success = `locationValue(r, offsetDeg, timeUntilOpen, defendersNear) = points(r) · pScoreEstimate(r, offset, warden) · openness(timeUntilOpen)` mirroring §8.5 with `openness = 1` when open now, decaying to 0.35 at 20 s; turnover = `−PPR_ANCHOR` (measured opponent expectation). `objectiveWeights` warp by score/time (protect lead late: hold/meet ×1.5, shot2 ×0.6; trailing late: shot2 ×1.6, hold ×0.4; Sudden Turn: shot1 ×1.4).

Subjective probability: `pEst = clamp(pTrue + gauss(0, 0.2·(1 − windowTiming/100)), 0.02, 0.98)`; temperature `T = clamp(0.16 + 0.4·(1 − composure/100) + 0.25·fatigue² + 0.6·max(0, 1.5 − secondsLeftInPossession)/1.5 + 0.22·deficitPressure, 0.12, 1.8)`; softmax pick on the main stream. The engine resolves with `pTrue`.

Forced decisions: at possession expiry − 0.3 s only `pass`/`shot`/`dumpToWarden` remain; on expiry a steps/seconds violation is charged (`turnover` cause `seconds` or `steps` by which limit hit first) with probability `1 − (release completed)`; the §14 band checks these are ≥ 5% of turnovers.

### 12.5 Resolution (`resolve.ts`, `actions/*.ts`)

Common core: `p = clamp(sigmoid(baseLogit + K_SKILL·(attSkill − defSkill) + Σ context), 0.01, 0.99)` with `K_SKILL = 0.04`; `sampleOutcomeDetailed` returns `{ succeeded, margin }` from one draw; margin tilts the failure branch (mma pattern).

**Shot (`actions/shot.ts`)** — geometric, three gates then blockers:
- Lateral aim sd in degrees `σ = (4.5 − 2.5·z50(shotAccuracy)) · (1 + 0.05·max(0, d − 8)) / outputMult`; arrival offset `α = offsetDeg + leadError` where `leadError = omega·flightTime(d)` signed against the rotation (§8.3) minus the shooter's compensation `(0.5 + 0.5·windowTiming/100)·omega·flightTime`.
- `pLateral = P(|α + N(0, σ)| ≤ 36.5) · P(placement within projectedWidth(α) − d_ball)` with placement sd `d·tan(σ)` (§8.1 formula `w·cos α − t·sin α`).
- `pVertical = sigmoid(2.2 + 0.03·z50(d ≤ 6 ? jabShot : lobShot)·50 − 0.25·max(0, d − (8 + 8·shotRange/100)))` (§8.4).
- Warden block if the Warden is within `reachDeg = atan(reach_m / r_w)` of the shot line at the Collar and not out of position: `pBlock = sigmoid(−1.3 + 0.04·(blockTiming − quickRelease) − 2.0·angularGap/reachDeg + 0.8·(1 − lateness)) · reachMult(fatigue)`; other blockers within 1.5 m of the line near the shooter: `pBlockOther = sigmoid(−2.4 + 0.04·(reach − quickRelease))`.
- `pScore = (1 − pBlock)(1 − pBlockOther) · pLateral · pVertical · (1 + nightForm + clutchAdj)`; outcome by which gate failed: block → `blocked_warden`/`blocked_other`; lateral fail with |α| > 36.5 → `miss_wide`, inside cone but placement clipped → `rim` (margin small); vertical fail → `miss_short`. Deflected-in on a Warden palm → `score` with `deflected: true`, value 1 (§7.4.4, B.2); fingertip → `tipped`, value unchanged (B.1). Kicked ground ball → value 1 (§7.3.2).
- Ball after a miss: dead rebound off the matte drum (§4.1) landing 1–3 m from the Keep on a bearing within ±40° of the shooter's, ground; after a block, ground within 1 m of the blocker; `miss_wide` from ≥ 12 m at high power has `pOverCoping = 0.04` → dead, free pass (§7.3.8; ≤ 3 per match band).
- Calibration anchors (constants, to be re-measured): 9 m dead-centre, attributes 50, no Warden ⇒ ≈ 0.45; Warden on axis ⇒ ≈ 0.30; 4 m jab vs Warden ⇒ ≈ 0.40.

**Pass (`actions/pass.ts`)**: `pComplete = sigmoid(2.3 + 0.04·(passAccuracy − 50) + 0.02·(catching − 50) − 0.12·max(0, d − 6) − 0.8·receiverMoving − laneCongestion)`; interception per defender in the lane corridor: `pInt = sigmoid(−2.6 + 0.04·(interception − passAccuracy) − 1.6·perpDist + 0.5·(1 − anticipationDelay))`, first success wins; failure without interception → `drop` (ground near receiver) or `coping_out` (long passes, p 0.02). Wall pass: reflection point on the r = 18 circle solved from passer and receiver's predicted position at arrival; rebound speed × COR 0.58 (§5); extra landing error `σ_wall = 0.9 − 0.5·z50(wallPass)` m; `pComplete` uses the same formula with `d = leg1 + leg2` and −0.4 wall penalty; band `wallPassCompletion ≤ 0.90`.

**Contests (`actions/contest.ts`)**: strip hazard while a defender is within 1.2 m of the carrier: `λ = 0.35/s · sigmoid(0.04·(stripping − security)) · (0.7 + 0.6·aggression/100) · mistakeGain(carrier)`; each attempt also rolls a holding/pushing foul `pFoul = 0.12·(1 − z50(discipline))·(1 + 0.5·aggression/100)`, classified by `classifyFoul` (major if the victim was shooting or in the Cinder with the Window open on them, §7.8). Ground ball: arrival time per nearby player `dist/vmax + 0.3·(1 − anticipation/100)`; earliest wins unless within 0.4 s of another, then `sigmoid(0.04·(groundBall + 0.5·strength − opp))`; shoulder contests have a pushing-foul hazard.

### 12.6 Spout, restarts, fouls, Still Shot (`spout.ts`, `restarts.ts`, `fouls.ts`, `stillShot.ts`)

- **Score → transit**: ball dead; `exitT = t + clamp(gauss(1.5, 0.12), 1.2, 1.8)`; `exitHeading = entryHeading + 180 + dir·9` (§4.2); at exit the ball is `ground` at r 0.8 rolling outward along `exitHeading` at 1.5 m/s with deceleration 0.32 m/s² (stops ≈ 3.5 m, ≥ 3 m per §5); the ground-ball contest resolves the pickup; emit `spout` with `contested = |arrival gap| < 0.5 s` and `secondsLipToFirstTouch`. Spout press and anchoring are entirely emergent from formation targets.
- **Free pass** (§7.9.1): taker at the spot (nearest Cinder-line point if inside), opponents pushed to ≥ 3 m, 4 s possession clock, `shot` actions removed from the set, Keep keeps rotating.
- **Spout restart / contested Spout** (§7.9.2–9.3): Keep set to the indicated heading; players reset to formation outside the Cinder; occupancy suspended 3 s for the contested variant.
- **Still Shot** (§7.9.4): clock stopped; Keep stops facing the shooter (chosen from `stillShotOrder`, healthy, on pitch) at the Cinder line; `pStill = sigmoid(1.1 + 0.04·(stillShot − 50) + clutchAdj)` (≈ 0.75 at centre, one point); rotation restarts, ball live (score → transit; miss → ground near the drum), occupancy suspended 3 s; clock restarts on the throw.
- **Fouls** (`fouls.ts`): hazards attached to contests (above), marking inside the cone (`0.02/s·(1 − z50(discipline))` while within 1 m of an attacker in the cone), Warden contact (`0.05/s` while an opponent is within 0.8 m of the Warden, always major, §7.5.5), Plugging on a Warden reach-block (`0.03·(1 − z50(discipline))·(1 + 2·lateness)`, always major, §7.8/B.7), dead-ball interference (only if a player's target crosses the Collar during transit; effectively zero), Crowding (12.3), high contact (`0.002` per contact, may dismiss). Advantage: minor foul on a team still in possession is held for 4 s or until the ball changes hands (§7.8.2); majors always sanctioned. Minor → `freePass`; major → `clockStop`, `stillShot`, `exclusionStart` 120 s running clock with the team at 6 (formation `sixSweep`), second major → `dismissal` (§7.8.1).

### 12.7 Fatigue coupling, telemetry, determinism

Fatigue accrual/recovery and `fatigueEffects` come from `tactics/fatigue.ts` and are applied through `outputMult` (aim sd, pass logit), `mistakeGain` (violations, strips conceded, temperature), `speedCap`, `reachMult`. The loop draws only from the passed `rng` (one stream) except the labelled forks in §7; tactics decisions draw on their own forks. `observe` is the only writer of telemetry. `simulateDetailed` and `simulate` are byte-identical (gate test).

### 12.8 Constants (`constants.ts`, banner sections, each knob with its TDD § and the measurement that motivated it)

Clock & structure · Geometry-derived (from `geometry/constants.ts`, never duplicated) · Movement (SPRINT 7.5, ring lateral cap, accel) · Decision (temperature terms, pEst noise, openness decay, objective warps) · Shot model (aim sd base 4.5°, distance growth 0.05/m, vertical logit, block logits, over-coping p) · Pass model · Contest hazards · Foul hazards · Spout (transit gauss, decel, contested gap) · Restarts (clearances, suspension windows) · Anti-livelock (DT_MIN/MAX, MAX_TICKS) · Calibration anchors (the 9 m / 4 m reference probabilities and `PPR_ANCHOR`, flagged `MEASURED: false` until `calibrate:match` runs).

### 12.9 Anti-livelock mechanisms

Possession clock (4 s hard, violation at expiry); `hold` bounded by remaining possession seconds; `DT_MIN`; per-Turn tick cap with diagnostic throw; ground balls always have a nearest player forced to `ball` mode within 3 s; the Spout roll always stops ≥ 3 m out and inside the Cinder where a pivot can reach it; sub and band state machines time out (botch after 8 s); "no Warden" windows bounded by the hand-off duration; Sudden Turn capped at 600 s then shootout; the last dt of every Turn is clamped to the Turn end.

### 12.10 Files and budgets

`state.ts` 300 · `scheduler.ts` 100 · `loop.ts` 500 · `movement.ts` 300 · `occupancy.ts` 120 · `ball.ts` 220 · `select.ts` 350 · `values.ts` 200 · `resolve.ts` 180 · `actions/shot.ts` 350 · `actions/pass.ts` 260 · `actions/carry.ts` 140 · `actions/contest.ts` 260 · `spout.ts` 180 · `restarts.ts` 280 · `stillShot.ts` 120 · `shootout.ts` 100 · `fouls.ts` 260 · `observe.ts` 120 · `constants.ts` 420. RNG-free by construction: `state.ts`, `scheduler.ts`, `movement.ts`, `occupancy.ts`, `values.ts`, `observe.ts`, `constants.ts`, plus all of `geometry/` and `rules/`.

---

