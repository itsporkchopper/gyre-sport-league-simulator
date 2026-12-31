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

Timekeeping: `t` advances only in the running clock; stoppage procedures (Still Shot setup, Spout restart) advance `elapsedSec` and `stoppedSec` and never touch `t` or `heading`. Each Turn's last dt is clamped so `turnEnd.t === n·900` exactly.

### 12.2 The loop (`loop.ts`)

Fixed-timestep loop at `SIM_HZ = 50` (`DT = 0.02 s`, `constants.ts`). Play, stoppage procedures, the interval and the shootout all step by the same `DT`; nothing shortens a tick to land on an instant of interest. Per tick:

1. **Integrate DT**: `heading += omega·dt` (wrapped); movement for all on-pitch players (12.3); ball ground roll; fatigue accrual; per-player seconds/distance/zone/orbit integrals; `clock −= dt`, `t += dt`. The only shortened tick is the last of a Turn (`min(DT, clock)`), so the Turn ends on its length exactly.
2. **Resolve what the tick reached**: every instant of interest (action end, ball `arriveT`/`exitT`, possession clock expiry at `heldSinceT + 4`, reaction end, release-and-recover, exclusion end, advantage lapse at 4 s) is a `t >= instant − ε` test, so it resolves on the first tick at or past it, at most one tick late. Dispatch: action end → resolve action; ball arrival → catch/intercept/shot resolution; ground arrival → pickup contest; transit exit → Spout roll; clock expiry → violation roll; Turn end → `turnEnd`.
3. **Continuous hazards** evaluated over the dt with rates × dt (strip attempts, marking fouls, Warden-contact, occupancy violations) — Bernoulli on `rate·dt` so the draw count depends on ticks but is deterministic given the seed.
4. `observe(telemetry, state, dt)` after all draws. Guard: `MAX_TICKS_PER_TURN = 120_000` (throws with diagnostics; termination test asserts < 400k ticks per match).

The loop is a generator that yields each tick's length. `MatchLoop.run` drains it headless at full speed (the batch `simulate`); `advanceTo(timeSec)` consumes whole ticks while `elapsedSec + DT <= timeSec` (the live API). `createRealtimeMatch` accumulates wall time × speed into that target, carries the remainder to the next update and reports `alpha`, the fraction of the next tick already elapsed, for interpolating renderers. Pause and speed changes only alter how wall time maps to match time; the physics step is `DT` in every mode, which is why batch, live, paced and film runs are bit-identical.

Match structure: `for turn in 1..3` (Spin at start: Window 12, Spout to 6, players outside the Verge in their semicircles, §7.2) → if level, Sudden Turn (CW, first score wins, ≤ 600 s) → if still level, shootout on `fork("shootout:<id>")`: alternating Still Shots from `stillShotOrder`, best of 3, then sudden death (§7.1 law 1.4). Benches/gates swap after Turn 1 (law 1.3). Turn break: `onTurnBreak` (tactics adjust, fatigue recovery).

### 12.3 Movement (`movement.ts`)

Targets come from the PlayCall formation: `bearing = heading + dir·offsetDeg` recomputed every tick in `track` mode; `hold` keeps the absolute bearing until the play trigger fires. Marking mode: defender target = point on the segment shooter→Keep at a role-specific stand-off (Warden: on the axis line between live shooter and Window at r 2.25; S markers: 1.2 m goal-side of their mark). Ball mode: carrier target chosen by the carry action. Gate mode: sub walking to the gate.

Kinematics in Cartesian then re-polarised: `vmax = speedCap(fatigue) · (0.55 + 0.45·speed/100)` (7.5 m/s at speed 100, fresh), `amax = 3 + 4·acceleration/100` m/s², lateral movement inside the Ring capped by `lateral` (`vmax_ring = 2.5 + 2.0·lateral/100`), arrival tolerance 0.3 m / `tolDeg` (what the presentation calls "on his point"). The wanted speed toward a point is continuous in the gap: `min(vmax, sqrt(2·amax·gap), gap / ARRIVE_EASE_SEC)` with `gap = d - ARRIVE_SETTLE_M` (0.08 m, 0.25 s). It used to be zero inside the tolerance and about 1.2 m/s just outside it, so a drifting point was followed by stopping and lunging and two neighbours hunted the edge; a point moving at u is now tracked at u, `ARRIVE_SETTLE_M + u·ARRIVE_EASE_SEC` behind. The Warden's rest and the closing Pivot each carry a hysteresis band (`WARDEN_WAKE_BAND_DEG`, `CLOSE_SWAP_M`/`CLOSE_HOLD_M`), and while an opponent's pass is in the air the Warden and the closing Pivot play its landing point rather than dropping to the formation for the flight. Wardens orbit: their target bearing tracks the heading so their path length is `r·Δθ` and feeds orbit load.

Occupancy gate (§7.6): before moving a player across the 8 m or 3 m line inward, `ruleOccupancy` is consulted; a disciplined player waits at the line (`positioning`), a rushed one (play trigger fired, or `discipline` low) crosses with probability `CROWD_CROSS_BASE 0.04·(1 − z50(discipline))` and is then a Crowding foul if they play the ball while a fourth (§11.3 convention). Collar is impassable for movement (law 6.1); the only Collar violation is the Warden reach-block (Plugging, 12.6).

**The leap (§6.5).** `PlayerLive.air` is the one piece of vertical the engine
carries: when the athlete left the floor, from where, how high the arc goes and
how long it lasts — peak and duration being one number under gravity, not two.
`leapHeightAt` is that parabola and is zero for anyone on the floor, which is
almost everyone on almost every tick. `commitLeaps` (in `flight.ts`, called once
per tick before any hand is asked about the ball) walks a candidate leap step by
step and takes it only when the ball is inside the hands the arc would give and
inside the standing ones at no point of it: nobody leaps for a ball they could
have taken with their feet down, and nobody leaps for one a leap does not reach
either. It draws nothing — the trajectory is analytic and the airborne athlete's
own velocity is what he will still be carrying. In the air he steers nothing:
the integrator skips targets, yielding and acceleration entirely and coasts him
at his take-off velocity, still clamped to the pitch. He places worse at full
stretch (`LEAP_HAND_PENALTY` on every hand quality), owes `LEAP_ROOT_SEC` of
reduced acceleration on landing, and comes down the instant the running clock
stops — a restart that waited for a player who was never going to land would
never come. About 115 leaps a match and 0.14% of player-time off the floor
(`node --run probe:motion`, 2 matches at 20 Hz, 2026-09-06); before this a ball
above `BALL_CONTACT_HEIGHT` passed over every athlete standing under it,
sixteen per cent of all flight time, with nobody able to do anything about it.

**The spatial pass (8 September 2026, spec
`docs/superpowers/specs/2026-09-08-spatial-movement-design.md`).** Until this
pass every off-ball attacker walked to his formation point whoever was standing
on it, a defender closed where his man stood rather than where he was going,
the sidestep chose its side from the parity of a player id, and every line was
a clamp that a runner hit at sprint speed. Four things changed, all RNG-free
and all in `movement.ts` and the new `spacing.ts`:

- *Spacing.* An attacker who reaches the plain formation branch (not the
  carrier, a chaser, a receiver on a flight, the Spout collector, shot support
  or a marked shooter cutting on the rush) chooses among five points along his
  arc at the formation radius — the formation point and half and full
  tolerance either way — scored by the quadratic pull of the formation, the
  room from his teammates (`SPACING_M`, quadratic in the shortfall), a clear
  lane from the carrier (`laneOccluded`: through the drum, or an opponent
  within `LANE_WIDTH_M` of the segment) and the nearest opponent. The
  crowding weight swings on `laneReading` and the lane weight on `vision`,
  both the base weight at the measured role centre. Hysteresis and a
  re-evaluation beat (`SPACING_HYSTERESIS`, `SPACING_EVAL_SEC`) keep a still
  formation still; the offset lives in `PlayerLive.cut`, the same field a
  shooter's rush cut uses, because it is the same thing.
- *The lead point.* The nearer Pivot closing an inside carrier and the helper
  closing the ball close `leadPoint`: the man led on his velocity by
  `CLOSE_LEAD_SEC` (swung by `laneReading`) and scaled down by contact so a
  defender already on his man does not overshoot one about to stop. Marks
  (shelf markers, P2 on the Runner) keep `believedPosition`.
- *Predictive avoidance.* For each body ahead that can close to the clearance
  within `AVOID_HORIZON_SEC`, the integrator computes the time and offset of
  the closest approach against the desired velocity and steers away from
  where the body will be, not where it is: a body crossing the line faster
  than `AVOID_CROSSING_SPEED` is passed behind, otherwise on the side away
  from the closest approach, and only a still body dead ahead falls back to
  the pair's id convention. The short-range repulsion and `separateBodies`
  are unchanged.
- *Line awareness.* The radial component of the desired velocity is capped by
  the braking distance to the line the player cannot cross — outward to the
  coping (`COPING_MARGIN_M`), inward to the Ring or to a full Cinder line
  (`cinderClosed`, shared with `routeTarget`) — so a runner decelerates into
  a line at `amax` and arrives walking; the clamp absorbs only the one-tick
  residual of a discrete brake.

The stray knobs (`BODY_DIAMETER_M`, `ROUTE_CLEARANCE_M`, `GATE_CLEARANCE_M`,
`ROOTED_ACCEL`, the repulsion numbers) moved into `constants.ts` under the
Movement banner with the new ones. Pins: `tests/movementRealism.test.ts`
(crossing runners, the lead point, braking into the coping, a crowded
formation point) and `src/engine/positional/spacing.test.ts`.

**The defence, named (8 September 2026).** The presentation's action vocabulary
(`PlayerAction` in `live.ts`) had one defensive word, `block`, and it fired for
a quarter of a second after a ruled touch. A shelf marker holding his stance,
the Pivot closing the carrier, the helper, the defender inside a stride of the
carrier being charged the strip hazard and the Warden set on the axis all
published as `run` or `idle` -- the same words as an attacker standing on a
formation point -- so the rig posed all of them as a bystander. Five words were
added, none of which the engine decides on: `mark`, `close` (a Pivot or a
helper closing the carrier), `press` (whoever `pressingDefender` finds inside
`STRIP_RANGE` plus a fade, the same search the hazard uses, factored out of
`stripHazard` without moving a draw), `guard` (the Warden with the carrier
inside the cone) and `strip` (the thief, for the window after `takePossession`
stamps `stripT`). The duty itself is recorded on `PlayerLive.duty` where
`assignTargets` decides the target, one line per branch, and cleared at the top
of every player's turn. The snapshot carries `engage: { at, weight }` beside the
action: the man or the ball the action is played against, and how much of the
body is on it, faded over the metres of approach (the stand-off plus 0.6 m to
the stand-off plus 3 m; the cone half-angle to `WARDEN_REST_OFFSET_DEG` for the
Warden; what is left of the window for a strip) so a marker still running to
his man is a runner and takes the stance as he arrives. `film.ts` samples both
across frames. Nothing here reaches the stream: the golden is untouched and
`tests/defence.test.ts` pins every word against a constructed state.

Half of §6.5 remains unmodelled and deliberately so. Shot value by take-off
point needs a *shooter* who leaps, and a leaping shot re-opens the shot model
and its measured anchors; only defenders, receivers and interceptors leave the
floor today, so the take-off clause has nothing to rule on and the shot value is
the shooter's own position, which is the same answer. The zone-on-landing clause
is likewise inert by construction: an airborne athlete is still clamped to every
line he could not cross on foot, so no leap carries anyone over an occupied
Cinder line and there is no landing for the clause to rule on. Both come back
the day a shooter leaps, and neither should be half-wired before then.

**The attack, named (8 September 2026).** The mirror of the defence. With the
five defensive words in, the attacking side of the same snapshot was still
`hold`, `carry`, `run` and `idle`: a carrier with a defender inside a stride of
him -- the one the strip hazard is charging -- cradled the ball at his chest
with the presser's hand at it; a carrier the loop had decided to hold, priced at
the value of where the ball is when the Window arrives, watched his own hands;
and every one of his teammates on a route stood on his point exactly as a
bystander stands. Four words, none of which the engine decides on: `shield` (the
carrier, with the presser `presserOf` already found, the same search and the same
fade the `press` reads, so the two athletes engage on the same frame; it outranks
the hold and the carry, since the rig poses the carry off the ball and not off
the word, and sits behind the strip's own window), `set` (a carrier whose
`ball.action` is a `hold`; the hold now records `sinceT`, the tick it was
decided, and the weight rises over half a second from it and fades with the
carrier's own speed, because a set is a standing thing and a running hold is a
carry), and `show` and `cut` (a formation-mode teammate of the carrier, standing
on his point or running to it -- the word changes with the gait at 1.2 m/s so
the broadcast can say which, and the rig draws one share for both, so nothing on
the athlete switches at the speed the word does; the weight fades over the last
four metres of `PASS_MAX_M`, since a receiver a pass cannot reach is not asking
for one). `engage` carries the presser, the Keep and the carrier respectively.
Nothing here reaches the stream: `sinceT` is read by `live.ts` alone, the golden
is untouched, and `tests/attack.test.ts` pins every word against a constructed
state. Two things the words do not cover are read off what the snapshot already
publishes: a `shot` is a four-metre jab or a thirteen-metre lob (8.4) by the
range of the first leg of its trajectory, and a `releaseRecover` is a roll.

**The seams the metres cannot see (8 September 2026, later).** Every weight
above faded over metres of approach and switched at the instants the ball
changed hands: a receiver's hands went up on the frame a teammate caught the
ball and down on the frame he threw it, a carrier answered a presser already on
him in one tick, a set carrier's cocked ball dropped to the cradle on the frame
the carry was decided, a marker already at his stand-off took the stance on the
tick the possession began, and every throw started from a chest cradle whatever
the carry had been doing. `positional/play.ts` now owns the carrier's play --
`carrierPlay` returns how set and how shielded he is, off the hold's `sinceT`,
the carry's new `sinceT` and `fromSet`, the possession's `heldSinceT` and the
press's own search -- and the loop stamps it as `releasePlay` on every flight it
makes and as `fromSet` on every carry it starts, read by the presentation alone.
`live.ts` fades a show over the first beat of a possession and the beat after a
release (played against where the ball left from, off the flight's own
`releaseT`), a shield over the beat after the catch, a set into the carry
decided out of it, and every defensive duty over the first beat of a possession.
The golden is untouched; `tests/attack.test.ts` and `tests/defence.test.ts` pin
each fade, and one test drives the real loop and finds a throw that left a set.

### 12.4 Carrier decision (`select.ts`, `values.ts`)

Action set (`ActionKind = shot1 | shot2 | shotTrail | pass | wallPass | dumpToWarden | hold | carry | releaseRecover`), instantiated per candidate: one `pass` per teammate with an open-enough lane, `wallPass` per teammate where a coping reflection point exists (12.5) and the receiver is moving, `shot1/shot2` by release radius (`shotTrail` = shot from offset < −10°), `carry` toward 2–3 candidate points (meet the leading edge at the shelf, step out for two, drive in for one), `hold` (duration up to remaining possession seconds), `releaseRecover` once (§7.3.4, beats a shadowing defender: after success the defender's stand-off resets), `dumpToWarden`.

Every action is priced in points on one scale (2026-12-24). A shot is `shotValue = pScore·points − (1 − pScore)·½·PPR_ANCHOR`, with the Warden's fingertip priced through the same lateral and vertical gates as a clean ball. Keeping the ball, wherever it ends up, is `ballValue(player, pos, inSec)`: the larger of the best shot he will have there in the seconds he may hold it (the Keep turned and the Warden slid as far as his feet allow, discounted `LOOK_KEEP` a step) and `KEEP_BASE + KEEP_LOOK·min(look, KEEP_LOOK_CAP) + KEEP_SPACE·space`. A hold and a carry are `ballValue` of the carrier, less a charge for walking into the four-second deadline (`FREEZE_P`); a pass is `pComplete·receiverValue − turnover − cost`, where the cost is `PASS_EV_COST` on the catch, fades to nothing over the last `PASS_COST_FADE_SEC` before the deadline and is waived for a ball that finds a shot (`KEEP_CEILING`, `PASS_LOOK_SPAN`); `receiverValue` is `ballValue` at the catch plus the discounted gain of the best next pass, and a ball straight back to the man it came from costs `RETURN_PASS_EV` more. `KEEP_BASE` is the standard a look must beat, and the knob that holds §9.1. Play, tempo, clock and exploit leans apply at `LEAN_SCALE`; a called Wall and go keeps `CALLED_WALL_LEAN`.

The choice is two softmaxes: which throw and which carry (at `TARGET_TEMP·T`), then between the kinds of action, each misread once by `gauss(0, P_EST_NOISE·(1 − windowTiming/100))`. `T = clamp(TEMP_BASE + TEMP_COMPOSURE·(1 − composure/100) + TEMP_FATIGUE·fatigue² + TEMP_CLOCK·max(0, 1.5 − secondsLeft)/1.5 + TEMP_DEFICIT·deficitPressure, TEMP_MIN, TEMP_MAX)`. The engine resolves with the true probabilities.

Forced decisions: at possession expiry − 0.3 s only `pass`/`shot`/`dumpToWarden` remain; on expiry a steps/seconds violation is charged (`turnover` cause `seconds` or `steps` by which limit hit first) with probability `1 − (release completed)`; the §14 band checks these are ≥ 5% of turnovers.

**A contested release** (`contest.ts`, 2026-12-24). `releaseContest` reads the nearest defender who is not behind the shooter: distance (`CONTEST_FULL_M` to `CONTEST_RANGE_M`), how squarely he stands in the line, his reach, the shooter's composure. It widens every spread of the shot by up to `CONTEST_SPREAD`. `releaseShot` and `pScoreFrom` call the same function, so an open man is worth finding; ahead of time the price lets the defender close. Before it, a shelf shot with a man inside 0.8 m went in 25% of the time against 28% open, and taking both marking shooters off the pitch cost the defence nothing.

**Guarding.** A marker stays with his man when his man has the ball (`BALL_STANDOFF` inside the Cinder, `SHELF_STANDOFF` outside); he used to return to his formation point. The Pivot who is not closing stands in the lane to the opposing Warden (`denySpot`, section 10.1). The defending Warden takes the opposing Warden while the ball is too wide to shoot and cheats `WARDEN_CHEAT` toward him otherwise; he rests only when that man is no threat.

**Movement off the ball** (`runs.ts`). Three jobs, re-read every `RUN_READ_SEC`:

- *Break*: up to `RUN_BREAKS` men go for a spot in front of the Window. The spot is priced through the pass that would find it: the throw timed to meet the man, the Warden on the carrier until he has read the throw, the runner's own marker with him all the way, the lane as it stands, and what the defender he brings along does to his own Warden's look (`dragOf`). It must be worth `RUN_LOOK_MIN`. A break the defence has met is turned or dropped, the carrier's hold is worth what is coming and ends when the throw is on, and a man who broke for the ball is set for it (`BREAK_READY`).
- *Clear*: a teammate whose marker is standing where the break ends goes round his arc and takes him along.
- *Show*: a carrier who is pressed or short of time, with no throw safer than `SHOW_SAFE_P`, gets the nearest useful man coming to him.

There is no screen: 7.2 forbids obstructing a man without the ball. The defence answers with `pickUps`: a man breaking with no marker of his own is taken by the nearest free defender after `PICKUP_SEC`.

**Reading a pass.** The Warden and the closing Pivots go with a pass `laneReactionSec` after it leaves the hand, to where the receiver will be. They used to set off on the same tick, for the point where the ball would land if nobody caught it, 30 degrees past the catch on average. `wardenPost` is the one rule for where the defending Warden stands, read by his movement and by `pScoreFrom`. A receiver keeps his momentum when he picks where to meet the ball (`interceptPoint` with `motion`); without it throws to men at a run were priced at 95% and came off 80 to 85%. `node --run probe:offball` measures all of this.

### 12.5 Resolution (`flight.ts`, `physics/*`, `actions/*.ts`)

Engine 0.3 inverted the principle. Until 0.2 a shot's or a pass's fate was
drawn at release from a logit and the flight was bent to match it; the physics
could only veto. Now nothing is decided at release: the throw is executed with
error, the ball is integrated, and the outcome is read off where the flight
stops. Draws happen at exactly two places — the release spread and the quality
of a hand on a ball — and `physics/` is RNG-free (on the `tests/gates.test.ts`
allowlist).

**The release.** `execution.ts` turns skill into spreads, every lever mean-zero
at the measured centre of its attribute (invariant 8) and widened by
`fatigueEffects`: `shotError` (yaw, pitch, speed-fraction), `passError` (plus
`PASS_LEAD_ERR` per m/s of the receiver's speed and a wall multiplier),
`stillShotError`. `launch.ts` solves the ballistic launch to an aim point and
height (`solveLaunch`, `flatThrow` as the fallback), perturbs it
(`perturbLaunch`), and solves a coping aim for a wall pass (`solveWallAim`).
A shot aims through the Throat centre at the heading predicted for the arrival,
compensating `LEAD_COMP + LEAD_COMP_SWING·z50(windowTiming)` of the rotation
lead (§8.3); a pass aims at the receiver's hands, or at `PASS_VERGE_AIM` when
the receiver is within `PASS_VERGE_BAND` of the coping, since a miss at hand
height by the Verge clears the 0.9 m wall.

**The flight.** `stepFlight(s, rng, t0, t1)` resolves the slice of the flight
this tick covers, in physical order: hands first (earliest contact, id order on
a tie), then the drum face, the coping, the roof, the floor. `reach.ts` gives
each player a reach cylinder (`reachOf`) and the instant the ball enters it
(`contactAt`), plus the `interceptPoint` movement steers to. `surfaces.ts`
(`firstSurfaceHit`, `reflect`) is the venue. `aperture.ts` reads the drum face
at the crossing instant — the heading evaluated *then*, lateral acceptance as
§8.1's projected slot — and returns `score | throat | drum | null`. A pass may
bounce on the floor up to `PASS_BOUNCES` times and still be caught.

**A hand on the ball.** At a contact the resolver draws a placement error
`N(0, handPlacementSd)` about the crossing point: inside `PALM_R` is a palm
(the ball comes off the hand, loose, and a blocked shot's fate waits for its
rebound to land or score, §4.4), inside `FINGER_R` a fingertip (a small
`TIP_DEFLECT_RAD` deflection, the flight goes on, B.1), beyond it a miss. The
placement sd is `HAND_SD − HAND_SD_SWING·z50(blockTiming) + HAND_LATE_SD·rushed`,
where `rushed` is how far inside `HAND_SETTLE_SEC` the hand's spare time fell.
A Warden with the shooter inside `WARDEN_SET_RANGE` is *set*: his arm is
already out over the Collar, so he neither reacts (`REACT_BLOCK` does not apply)
nor is rushed, and everything about his blocking is `HAND_SD`, `HAND_SD_SWING`,
`PALM_R` and `FINGER_R`. A Warden still reacquiring after a band switch (10.3)
widens his placement by `REACQUIRE_HAND`: a set Warden's reaction is already
zero, so the cost of not knowing whose hands to read has to land on the hand,
not the clock. A receiver draws `catchQuality`; a lane defender draws
`interceptQuality` (a clean take, else `INTERCEPT_KNOCK` of the failures knock
it down); Plugging is drawn at the Warden's contact (§7.8, B.7).

**The catch (`physics/catch.ts`).** A receiver is ruled at the closest approach
of the ball to his body inside his reach, not at the first touch of his
fingertips (an interceptor or a scavenger still takes the first touch: he wants
it now), so a pass thrown at the chest is caught at the chest and a defender's
hand between the entry and the body is resolved first, which is what a
deflection is. The instant is turned into a posture -- `extension` (0 at the
body, 1 at the fingertips), `side`, `blind` (0 into the face, 1 from behind the
eyes; the front is the run past 1 m/s and the ball's own approach below it),
`hands` (two inside `CATCH_TWO_HAND` and a shoulder's width of the axis, else
one), the closing speed, the receiver's own speed, and `traffic` (every marker
inside `MARKED_RANGE` by closeness, capped at `CATCH_TRAFFIC_CAP`) -- and
`catchQuality` prices it on one logit: `CATCH_BASE + CATCH_SKILL·(catching −
centre) − CATCH_SPEED·max(0, rel − CATCH_EASY_SPEED) − CATCH_HEIGHT·(band) −
CATCH_MOVING·clamp(speed/CATCH_STRIDE_SPEED) − CATCH_MARKED·traffic −
CATCH_BLIND·blind − CATCH_STRETCH·(extension past the two-hand band) −
CATCH_LOOSE (a ball nobody threw to him)`. `hold = sigmoid(logit)` is the
number the old model drew; `clean = sigmoid(logit − CATCH_CLEAN_MARGIN)`, and
one uniform draw grades the contact clean, bobble or fumble. The grade sets the
gather (`CATCH_BOBBLE_GATHER` for a bobble, plus `CATCH_STRETCH_GATHER` per unit
of extension), the gather sets `reactUntilT` and multiplies the strip hazard by
`CATCH_BOBBLE_STRIP` while a bobble lasts, and `sampleGather` pops a bobbled ball
`CATCH_BOBBLE_POP` on a half sine so the picture draws the juggle. A loose
flight (a rebound, a knock-down, a bobble, a blocked shot; not a recover or a
Still Shot) carries a `hands` map of everyone who has read it after his lane
reaction, the man it came off after `CATCH_JUGGLE_REACT`; `roleOf` names them
scavengers and a scavenged ball is the ground pickup's bookkeeping in the air
(the `catch` with `loose` and `air`, the turnover when a dropped ball changes
sides, a blocked or missed shot's waiting `shot` event). The `catch` event
carries `grade` and `hands`, an incomplete pass `brokenBy`, and the gather
carries the whole posture (`CatchRecord`) for the presentation.
`probe:catching` reads completion, drops, break-ups, bobbles, one-handed
catches and aerial loose catches off the stream.

**The price.** `actions/shot.ts` and `actions/pass.ts` no longer resolve
anything; they are adapters that price the same model with the closed forms of
`estimate.ts`, so `select.ts` and `values.ts` read the shapes they always did.
`pLateral` is the erf of the projected slot against `d·yawSd` with the
uncompensated lead as a bias; `pVertical` puts pitch and speed sd through the
ballistic partials against the sill and head band; `pHandRace` and
`pReachInTime` are the reach race, softened by `RACE_SOFT` because the physics
is a step and the price is a logistic. `passProbabilities` builds the posture
the passer expects -- the ball at the hands, `blind` from the receiver's run
against the lane, `traffic` from the defenders standing at the target now. `probe:physics` Monte Carlos the
resolver on a grid of postures and prints it beside these forms
(`probePhysics.test.ts` pins cells): the estimator is a different code path,
and nothing but that probe keeps the two honest.

**Contests (`contest.ts`)**: strip hazard while a defender is within 1.2 m of the carrier: `λ = 0.35/s · sigmoid(0.04·(stripping − security)) · (0.7 + 0.6·aggression/100) · mistakeGain(carrier)`; each attempt also rolls a holding/pushing foul `pFoul = 0.12·(1 − z50(discipline))·(1 + 0.5·aggression/100)`, classified by `classifyFoul` (major if the victim was shooting or in the Cinder with the Window open on them, §7.8). Ground ball: nobody picks up until a player is inside pickup range (`PICKUP_RADIUS` widened by ground-ball skill); once one is, every player who reaches range within `PICKUP_BEAT_SEC` (0.1 s) at his current velocity is a contestant and the picker is a weighted draw on `exp(0.06·(groundBall + strength − 100))`. The beat is a physical window, not a tick: at the fixed 0.02 s step a same-tick rule let the first body across the line take every loose ball uncontested, and the calibration's talent-respect band moved from 93% to 100%. Shoulder contests have a pushing-foul hazard.

### 12.6 Spout, restarts, fouls, Still Shot (`spout.ts`, `restarts.ts`, `fouls.ts`, `stillShot.ts`)

- **Score → transit**: ball dead; `exitT = t + clamp(gauss(1.5, 0.12), 1.2, 1.8)`; `exitHeading = entryHeading + 180 + dir·9` (§4.2); at exit the ball is `ground` at r 0.8 rolling outward along `exitHeading` at 1.5 m/s with deceleration 0.32 m/s² (stops ≈ 3.5 m, ≥ 3 m per §5); the ground-ball contest resolves the pickup; emit `spout` with `contested = |arrival gap| < 0.5 s` and `secondsLipToFirstTouch`. Spout press and anchoring are entirely emergent from formation targets.
- **Free pass** (§7.9.1): taker at the spot (nearest Cinder-line point if inside), opponents pushed to ≥ 3 m, 4 s possession clock, `shot` actions removed from the set, Keep keeps rotating.
- **Spout restart / contested Spout** (§7.9.2–9.3): Keep set to the indicated heading; players reset to formation outside the Cinder; occupancy suspended 3 s for the contested variant.
- **Still Shot** (§7.9.4): clock stopped; Keep stops facing the shooter (chosen from `stillShotOrder`, healthy, on pitch) at the Cinder line; `pStill = sigmoid(1.1 + 0.04·(stillShot − 50) + clutchAdj)` (≈ 0.75 at centre, one point); rotation restarts, ball live (score → transit; miss → ground near the drum), occupancy suspended 3 s; clock restarts on the throw.
- **Fouls** (`fouls.ts`): hazards attached to contests (above), marking inside the cone (`0.02/s·(1 − z50(discipline))` while within 1 m of an attacker in the cone), Warden contact (`0.05/s` while an opponent is within 0.8 m of the Warden, always major, §7.5.5), Plugging on a Warden reach-block (`0.03·(1 − z50(discipline))·(1 + 2·lateness)`, always major, §7.8/B.7), dead-ball interference (only if a player's target crosses the Collar during transit; effectively zero), Crowding (12.3), high contact (`0.002` per contact, may dismiss). Advantage: minor foul on a team still in possession is held for 4 s or until the ball changes hands (§7.8.2); majors always sanctioned. Minor → `freePass`; major → `clockStop`, `stillShot`, `exclusionStart` 120 s running clock with the team at 6 (formation `sixSweep`), second major → `dismissal` (§7.8.1).

### 12.7 Fatigue coupling, telemetry, determinism

Fatigue accrual/recovery and `fatigueEffects` come from `tactics/fatigue.ts` and are applied through `outputMult` (aim sd, pass logit), `mistakeGain` (violations, strips conceded, temperature), `speedCap`, `reachMult`. The loop draws only from the passed `rng` (one stream) except the labelled forks in §7; tactics decisions draw on their own forks. `observe` is the only writer of telemetry. `simulateDetailed` and `simulate` are byte-identical (gate test).

### 12.8 Constants (`constants.ts`, banner sections, each knob with its TDD § and the measurement that motivated it)

Clock & structure · Geometry-derived (from `geometry/constants.ts`, never duplicated) · Movement (SPRINT 7.5, ring lateral cap, accel) · Decision (temperature terms, pEst noise, openness decay, objective warps) · Shot model (aim sd base 4.5°, distance growth 0.05/m, vertical logit, block logits, over-coping p) · Pass model · Contest hazards · Foul hazards · Spout (transit gauss, decel, contested gap) · Restarts (clearances, suspension windows) · Clock (SIM_HZ/DT, MAX_TICKS) · Calibration anchors (the 9 m / 4 m reference probabilities and `PPR_ANCHOR`, flagged `MEASURED: false` until `calibrate:match` runs).

### 12.9 Anti-livelock mechanisms

Possession clock (4 s hard, violation at expiry); `hold` bounded by remaining possession seconds; the fixed `DT`; per-Turn tick cap with diagnostic throw; ground balls always have a nearest player forced to `ball` mode within 3 s; the Spout roll always stops ≥ 3 m out and inside the Cinder where a pivot can reach it; sub and band state machines time out (botch after 8 s); "no Warden" windows bounded by the hand-off duration; Sudden Turn capped at 600 s then shootout; the last dt of every Turn is clamped to the Turn end.

### 12.10 Files and budgets

Measured after the leap. `engine/physics/`: `launch.ts` 149 · `execution.ts` 165 · `surfaces.ts` 123 · `reach.ts` 107 · `estimate.ts` 99 · `aperture.ts` 97. `engine/positional/`: `loop.ts` 1469 · `movement.ts` 631 · `constants.ts` 451 · `flight.ts` 442 · `restarts.ts` 348 · `state.ts` 353 · `roster.ts` 316 · `select.ts` 274 · `setup.ts` 215 · `marks.ts` 193 · `ballMotion.ts` 139 · `values.ts` 120 · `fouls.ts` 114 · `actions/shot.ts` 114 · `actions/pass.ts` 114 · `contest.ts` 84 · `observe.ts` 73 · `clock.ts` 41 · `scheduler.ts` 22.

RNG-free by construction, and asserted by `tests/gates.test.ts`: the whole of `engine/physics/`, plus `state.ts`, `scheduler.ts`, `movement.ts`, `values.ts`, `observe.ts`, `constants.ts`, `geometry/` and `rules/`. `flight.ts` is the one new module that draws, and it draws only at a contact — `commitLeaps` lives there and draws nothing.

Gone with 0.3: `resolve.ts` and `actions/{carry,contest}.ts` (contests moved to `positional/contest.ts`); `ball.ts` split into `ballMotion.ts` (integration) and `flight.ts` (resolution); `spout.ts`, `stillShot.ts` and `shootout.ts` folded into `restarts.ts` and `loop.ts`.

---

