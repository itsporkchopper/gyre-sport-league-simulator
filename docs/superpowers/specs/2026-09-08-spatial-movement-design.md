# Spatial movement: players who see the pitch they run on

Date: 8 September 2026. Branch `spatial-movement` off `league-gm`. Engine
work under `src/engine/positional/`; the golden fingerprint moves once, in a
reviewed commit, and every calibration band is re-run at n=400 before and
after.

## 1. What is wrong

The movement layer (`movement.ts`, `marks.ts`) chooses where a player goes
from the Keep's rotation and, at most, one opponent at a time. It never
consults the shape of the pitch around him.

- **Off-ball attackers stand on their formation point whoever is on it.**
  `assignTargets` sends every attacker to a fixed polar point. Only a marked
  S1 or S2 on the rush ever cuts, and the cut set is three points along the
  arc. Nobody moves to open a passing lane from the carrier; nobody gives a
  crowded teammate room. Overlap is resolved after the fact by the kinematic
  repulsion and the disc separation, so two attackers who want the same
  square metre shove each other for it every tick.
- **Defenders close where the man is, not where he will be.** The nearer
  Pivot closes the carrier's current position (`movement.ts:354`), the helper
  closes the current ball position (`:297`), P2 closes the Runner's current
  position. The only use of an opponent's velocity in movement is the mark
  belief (`believedPosition`).
- **Avoidance is blind.** A runner sidesteps any body within 3 m and roughly
  ahead, on a side chosen by the parity of the last character of a player id
  (`movement.ts:525-527`). It reads current positions only, so converging
  runners are not seen until they are already in each other's way, and the
  side chosen has nothing to do with where the other body is going.
- **Lines are clamps, not inputs.** A chaser sprints at the coping, the Ring
  or a full Cinder line and is stopped by `clampPosition` on the tick he
  reaches it, radial velocity killed. Nothing slows down for a line ahead.
- **Movement knobs live outside the constants table.** `BODY_DIAMETER_M`,
  `ROUTE_CLEARANCE_M`, `GATE_CLEARANCE_M`, `ROOTED_ACCEL` and the bare
  3 m / 1.3 m / 0.65 / 1.5 / 2.5 avoidance numbers sit in `movement.ts`,
  against invariant 7.

## 2. Design

### 2.1 Spacing: a spatial target for every off-ball attacker

New RNG-free module `src/engine/positional/spacing.ts`, one pure function
`chooseSpacing(input): Polar`. An attacker who reaches the plain formation
branch of `assignTargets` (not the carrier, the Spout collector, shot
support, a receiver on a flight, a chaser, or an S1/S2 running a rush cut)
evaluates a small deterministic candidate set along his arc, at the
formation radius: the formation point, plus or minus half `tolDeg`, plus or
minus `tolDeg` (five points; `tolDeg` defaults to 15 as today). Each
candidate is scored:

```
score = -FORMATION_PULL * (delta / tolDeg)^2
        - wSpace * sum over teammates of max(0, 1 - d / SPACING_M)^2
        - wLane  * (lane from the carrier occluded ? 1 : 0)
        - MARK_AVOID * max(0, 1 - dNearestOpp / MARK_RANGE_M)
```

- `delta` is the signed offset from the formation point, degrees.
- Teammates are the other on-pitch attackers, at their current targets
  where they have one and their positions otherwise. The carrier counts.
- The lane is occluded when the segment from the carrier to the candidate
  fails `laneClearsKeep`, or when any opponent lies within `LANE_WIDTH_M` of
  it between the endpoints. With no carrier (ball loose or in flight) the
  lane term is zero.
- `wSpace = SPACING_W * (1 + SPACING_SWING * z50(laneReading))` and
  `wLane = LANE_W * (1 + LANE_SWING * z50(vision))`, both against the
  measured role centres, so an average player runs the base weights and the
  swing is the identity at the centre (invariant 8). Raw `positioning` sits
  behind the composite seam; `laneReading` is the derived key that carries
  it (through `lanePlay` and `fieldDefence`) and is the one the engine sees.

Hysteresis, as `chooseCut`: the candidate currently being run is kept unless
another beats it by `SPACING_HYSTERESIS`; the choice is re-evaluated every
`SPACING_EVAL_SEC`. The offset is stored in the existing `PlayerLive.cut`
field, which already means "the offset along the arc this player is running
and when it was last evaluated"; its doc comment widens accordingly. Spacing
runs in `hold` and `track` alike. The discrete candidate set plus hysteresis
keeps a still formation still unless a lane or a teammate is really in the
way.

### 2.2 Anticipation: defenders close a lead point

`leadPoint(target, sec)` in `movement.ts`: `pos + vel * sec`. The nearer
Pivot closing an inside carrier and the helper closing the ball close
`goalSideOf(leadPoint(mark, lead), standoff)` with
`lead = CLOSE_LEAD_SEC * (1 + CLOSE_LEAD_SWING * z50(laneReading)) *
clamp(d / CLOSE_LEAD_RANGE_M, 0, 1)`, where `d` is the defender's current
distance to the man. The range factor stops a defender already in contact
from overshooting a man who is about to stop. Shelf markers and P2 on the
Runner are marks, not closes: they keep `believedPosition`, which already
leads on `shadowing`.

### 2.3 Predictive avoidance

The parity sidestep in `integrateStep` is replaced. For every other active
body ahead that can close to the clearance within the horizon, take the
relative position `r` and the relative velocity `v` of the other body
against this player's desired velocity.
Time to closest approach `tca = clamp(-(r . v) / (v . v), 0,
AVOID_HORIZON_SEC)`, closest offset `c = r + v * tca`. When `|c| <
BODY_DIAMETER_M + AVOID_MARGIN_M` and the other body is ahead of the desired
heading, steer laterally away from `c`'s perpendicular component with
strength `AVOID_STEER * (1 - |c| / (BODY_DIAMETER_M + AVOID_MARGIN_M)) *
(1 - tca / (2 * AVOID_HORIZON_SEC))`. The side: a body crossing the line
faster than `AVOID_CROSSING_SPEED` is passed behind, on the side it is
leaving; otherwise the side away from `c`'s perpendicular component; when
`c` is dead ahead (below `AVOID_DEAD_AHEAD_M`) and the body is still, the
id-parity convention stays as the last resort so two head-on runners still
agree. The short-range repulsion term and `separateBodies` are unchanged.

### 2.4 Line awareness

In `integrateStep`, before the acceleration clamp, the radial component of
the desired velocity is capped by the braking distance to the line the
player cannot cross: outward by `sqrt(2 * amax * gap)` to
`pitchRadiusM - COPING_MARGIN_M`, inward by the same to `innerRadius` (the
Ring for a bandless player, the Cinder line when it is full and he is not
rushed). A runner slows into a line instead of hitting the clamp at sprint
speed. Gate travel and the carrier's rushed Cinder crossing are exempt
exactly where `clampPosition` already exempts them.

### 2.5 Housekeeping

`BODY_DIAMETER_M`, `ROUTE_CLEARANCE_M`, `GATE_CLEARANCE_M`, `ROOTED_ACCEL`
and the avoidance numbers move to `constants.ts` under the Movement banner,
each with its rationale. The spacing, lead and avoidance knobs join them.
`movement.ts`'s header gains the sentence that says what was missing.

## 3. Out of scope

Engine-side facing or gait state (a new renderer contract; the rig derives
both today), posture-limited sprint speed, perception limits, radial cuts.
Each is a second pass once this one is measured.

## 4. Verification

- `tests/movementRealism.test.ts`: a crowded formation point spreads
  teammates to at least `SPACING_M` apart; an occluded lane moves the
  receiver to a clear one; a defender closing a moving carrier targets ahead
  of him; two runners converging at an angle pass on the side away from each
  other's travel and never come within `BODY_DIAMETER_M`; a sprinter at the
  coping arrives below a bounded radial speed; the acceleration-limit and
  minimum-separation assertions still hold.
- `src/engine/positional/spacing.test.ts`: pure-function pins, including
  that every swing is zero at the measured centre.
- `node --run probe:motion` before and after (gait mix, worst across-chest
  travel, leaps per match).
- `node --run calibrate:match -- gyre 400 --shards=4` before and after. The
  `mean possession revolutions` band already fails deliberately and spout
  retention sits on its bound; both are reported, neither is widened.
- One reviewed golden regeneration (`probe:fingerprint`), the numbers in the
  commit message.
