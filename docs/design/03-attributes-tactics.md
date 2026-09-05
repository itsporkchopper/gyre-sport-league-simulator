I have everything I need: the full TDD, both reference pipelines (mma seam/derive/gamePlan/mind, basketball ratings/coachProfile/rotation/gameIntel/iq/timeouts/adjustments/generator/probe), and the sfc32 `Rng` fork contract. The target repo currently contains only `docs/` (no `src/`), so the layout below is greenfield. Here is the design.

---

# Gyre engine — Player model, attribute pipeline, tactics, substitutions, generator

## 0. Conventions this design assumes

- Geometry from TDD §3.1: Collar r≤1.5, Ring 1.5–3.0, Cinder 3.0–8.0, Field 8–15, Verge 15–18 m. Heading advances 6°/s (§4.1); rotation direction `dir = +1` (CW) in Turns 1 and 3, `−1` in Turn 2 (§7.1 law 1.2). Practical cone ±30°, limit ±36° (§8.1).
- **Angular offset convention** (used by every formation and play): `offsetDeg` is measured from the heading, **positive = downstream / leading edge** (the direction the Window is moving toward), negative = upstream / trailing edge. The loop converts to an absolute bearing with `bearing = heading + dir * offsetDeg`. Reversing rotation each Turn therefore needs no data change (§8.3 "rotation direction matters").
- Time-until-open of a bearing β for the leading edge of a half-angle-`a` cone: `Δ = mod((β − heading) * dir − a, 360)`, `t = Δ / 6` seconds. Time-until-close uses `+a`. This is the only geometric helper the tactics layer needs from the loop.
- Scale: ratings 0–100 hard bounds, `SKILL_MEAN = 50`, `SKILL_SD = 12`, `SKILL_CAP = 85` (developable skills; storage headroom above). One and a half sd is therefore **18 points**, which is the probe's shift.
- Every lever in the tactics layer is **mean-zero against a measured population centre** (basketball README note 3), never against an assumed 50. `attributes/centers.ts` holds the measured centres; `probe:centers` regenerates them.
- RNG: sfc32 `Rng` with `fork(label)` non-consuming. Files marked **RNG-free** below must not import `Rng`.

---

## 1. Raw attribute set (`src/attributes/keys.ts`, RNG-free)

27 rated attributes plus one anthropometric (height in cm, stored as a real measurement, not a rating). Roles per TDD §10.1: **W** Warden, **P** Pivot, **S** Shelf shooter, **A** Anchor, **R** Runner.

| Category | Key | Definition | Serves |
|---|---|---|---|
| throwing | `throwAccuracy` | Lateral dispersion of a thrown ball at a target; the cone is a *lateral* problem (§8.1) | S, P, all |
| throwing | `throwPower` | Release speed and therefore range; 15–16 m/s needed for the 12–16 m two-pointer (§8.3) | S, A (deep outlet) |
| throwing | `throwTouch` | Vertical/arc control: the 15° descending lob at 12 m vs the straight push from 4 m (§8.4) | S (lob), P/W (jab) |
| throwing | `wallPass` | Reading and executing the coping rebound as a pass (§3.3, §10.3 Wall and go) | R, carriers |
| handling | `catching` | Receiving in stride, including over-the-shoulder catches while rotating | all |
| handling | `ballSecurity` | Holding the ball against ball-only strips (§7.7 law 7.1) and through the release-and-recover (3.4) | R, P, carriers |
| handling | `groundBall` | Picking up a live ground ball (3.6), especially the Spout roll (SPOUT "seconds from lip to first touch", §12.1) | A |
| movement | `speed` | Top speed on the Verge/Field | R |
| movement | `acceleration` | First-step burst for the accordion "stillness and rush" (§10.2) | R, P |
| movement | `agility` | Lateral change of direction in a narrow corridor | W |
| movement | `endurance` | General aerobic capacity across 45 min running clock (1.1) | all |
| movement | `orbitEndurance` | Tolerance for sustained lateral orbiting in the 1.5 m Ring corridor; the Warden's orbit-load statistic (§12.2) is what this resists | W |
| defending | `blocking` | Timing an arm over the Collar (5.4) to block before the Window plane, without Plugging | W |
| defending | `shadowing` | Staying between shooter and Window as both move | W, S (marking) |
| defending | `stripping` | Taking the ball by touching the ball only (7.1) | P, R |
| defending | `anticipation` | Reading passes and Spout lines; interceptions | P, A |
| defending | `positioning` | Being where the scheme wants: own the axis, shade the lead (§10.4) | all |
| mental | `windowReading` | Reading the Halo and the time-to-open; leading vs fighting the Window (§8.2–8.3, "the number players learn first") | S ("the clock"), all |
| mental | `vision` | Seeing options around the Keep, including across it | R, P |
| mental | `decision` | Pass/shoot/hold choice inside four-and-four (3.3) | carriers |
| mental | `composure` | Performance under pressure: closing Window, Still Shots (9.4), shootout (1.4) | S, nominees |
| mental | `discipline` | Foul avoidance — cone fouls (§10.4 "Don't foul in the cone"), Crowding, Plugging | Cinder defenders, W |
| mental | `aggression` | Propensity to contest, strip and press; raises both turnovers forced and fouls | P |
| mental | `workRate` | Effort in the rush phase and on Spout contests | R, A |
| mental | `consistency` | Match-to-match stability of execution (night form sd, §8) | all |
| physical | `strength` | Holding position in shoulder-to-shoulder ground-ball contests (7.2); release speed contribution | A |
| physical | `durability` | Knock/injury resistance; the fight-time modifier hook | all |
| physical | `heightCm` (anthro) | Reach over the Collar; long coping rebounds on the Spout side ("often the tallest player", §10.1) | A, W |

Also exported: `ATTRIBUTE_CATEGORIES`, `ATTRIBUTES_BY_CATEGORY`, `ATTRIBUTE_KEYS`, `RawRatings = Record<RawKey, number>`, `makeRawRatings(fill)`, `ATHLETIC_KEYS` (speed, acceleration, agility, endurance, orbitEndurance, strength) and `CRAFT_KEYS` (throwAccuracy, throwTouch, wallPass, windowReading, vision, decision, composure, discipline) for the age curve.

**Population targets the generator must produce** (verified by `generator.test.ts`): per-attribute mean 50 ± 1.5, sd 10–14, ≥99.5 % of values ≤ 85, minimum ≥ 15; within-cluster correlation ≈ 0.5, between-cluster ≈ 0.2 (through a shared talent scalar); `heightCm` ~ N(178, 9) truncated [155, 205] (the sport is mixed-gender by design, §6, so the centre is the population median adult, not the male median).

---

## 2. Composite seam (`src/attributes/composites.ts`, RNG-free)

The **only** engine input. Frozen: 16 keys, value-only, JSON-serialisable. Each is a normalised weighted blend (`blend([[v, w], …])` as in mma `attributes.ts`) so that raw = 50 everywhere yields composite = 50 exactly (the identity test).

```ts
export const GYRE_COMPOSITE_KEYS = [
  "shooting", "range", "passing", "handling",
  "pace", "lateral", "conditioning",
  "ringDefence", "lanePlay", "fieldDefence",
  "timing", "playmaking", "poise", "temperament", "steadiness",
  "frame", "robustness",
] as const;
export type GyreComposites = Record<GyreCompositeKey, number>;
```

| Composite | Blend (raw → weight) |
|---|---|
| `shooting` | throwAccuracy .50, throwTouch .30, windowReading .20 |
| `range` | throwPower .60, throwAccuracy .25, throwTouch .15 |
| `passing` | throwAccuracy .35, vision .30, throwTouch .20, wallPass .15 |
| `handling` | catching .45, ballSecurity .35, groundBall .20 |
| `pace` | speed .40, acceleration .40, agility .20 |
| `lateral` | agility .60, acceleration .20, orbitEndurance .20 |
| `conditioning` | endurance .60, orbitEndurance .25, workRate .15 |
| `ringDefence` | blocking .40, shadowing .35, positioning .15, agility .10 |
| `lanePlay` | anticipation .50, stripping .30, positioning .20 |
| `fieldDefence` | shadowing .40, positioning .40, anticipation .20 |
| `timing` | windowReading .60, decision .20, composure .20 |
| `playmaking` | vision .50, decision .35, wallPass .15 |
| `poise` | composure .60, discipline .40 |
| `temperament` | aggression .60, workRate .40 |
| `steadiness` | consistency .80, composure .20 |
| `frame` | heightZ .60, strength .40 — where `heightZ = 50 + 12 * (heightCm − 178) / 9` clamped 0–100 |
| `robustness` | durability 1.0 |

(17 keys — one over the stated 16; `steadiness` is the night-form carrier and is deliberately its own key so consistency reaches the engine without being laundered through `poise`.)

**Fight-time modifier hook** (never writes back, mirrors mma invariant 5):

```ts
export interface MatchModifiers {
  /** -1..+1 short-term form; scales every composite by (1 + FORM_GAIN * form), FORM_GAIN = 0.04 */
  form?: number;
  /** Multiplicative knock penalties on specific composites, e.g. { pace: 0.92, lateral: 0.9 } */
  knocks?: Partial<Record<GyreCompositeKey, number>>;
}
export const resolveComposites = (raw: RawRatings, anthro: Anthro, mods?: MatchModifiers): GyreComposites;
// mods undefined or {} => byte-identical to the unmodified blend (presence-gated).
```

`robustness` is what the loop's knock model reads to decide the *size* of a knock; the knock itself lands via `mods.knocks`.

---

## 3. Derived engine vocabulary (`src/attributes/derive.ts`, RNG-free)

`GyreAttributes` is what the loop and the tactics layer read. It is a pure projection of the seam: engine internals can add or re-weight keys here without touching the persisted `RawRatings` schema or the frozen seam. Two players with identical composites get identical `GyreAttributes`.

```ts
export interface GyreAttributes {
  // shooting
  shotAccuracy: number; shotRange: number; quickRelease: number; jabShot: number; lobShot: number; stillShot: number;
  // passing / handling
  passAccuracy: number; wallPass: number; vision: number; catching: number; security: number; groundBall: number; spoutRead: number;
  // movement / fatigue
  speed: number; acceleration: number; lateral: number; stamina: number; orbitStamina: number; recovery: number; workRate: number;
  // defending
  reach: number; blockTiming: number; shadowing: number; stripping: number; interception: number; laneReading: number;
  // mental
  windowTiming: number; decision: number; composure: number; discipline: number; aggression: number; consistency: number; adaptability: number;
  // physical
  strength: number; height: number;
}
```

| Key | Blend over composites |
|---|---|
| `shotAccuracy` | shooting |
| `shotRange` | range |
| `quickRelease` | timing .5, shooting .3, pace .2 |
| `jabShot` (1-pt push from ≤6 m) | shooting .55, poise .25, frame .20 |
| `lobShot` (2-pt from 8.5–15 m) | range .55, shooting .45 |
| `stillShot` (9.4: 8 m, stationary Keep, 5 s) | shooting .55, poise .35, range .10 |
| `passAccuracy` | passing .7, timing .3 |
| `wallPass` | passing .5, playmaking .5 (raw wallPass reaches here through both) |
| `vision` | playmaking |
| `catching` | handling |
| `security` | handling .7, poise .3 |
| `groundBall` | handling .5, pace .25, frame .25 |
| `spoutRead` (reading the 9°-drifted exit line, §4.2) | timing .5, lanePlay .3, handling .2 |
| `speed` | pace |
| `acceleration` | pace .7, lateral .3 |
| `lateral` | lateral |
| `stamina` | conditioning |
| `orbitStamina` | conditioning .5, lateral .5 |
| `recovery` | conditioning .6, robustness .4 |
| `workRate` | temperament .5, conditioning .5 |
| `reach` | frame .6, ringDefence .4 |
| `blockTiming` | ringDefence .6, timing .4 |
| `shadowing` | fieldDefence .5, lateral .3, ringDefence .2 |
| `stripping` | lanePlay .6, temperament .4 |
| `interception` | lanePlay .7, timing .3 |
| `laneReading` | lanePlay .5, fieldDefence .3, playmaking .2 |
| `windowTiming` | timing |
| `decision` | playmaking .5, poise .3, timing .2 |
| `composure` | poise |
| `discipline` | `0.7 * poise + 0.3 * (100 − temperament)` (explicit, not a normalised blend; still 50 at the centre) |
| `aggression` | temperament |
| `consistency` | steadiness |
| `adaptability` | playmaking .5, poise .5 |
| `strength` | frame |
| `height` | frame |

`attributes/scale.ts` (RNG-free) exports the shared helpers every consumer must use: `blend`, `clamp01`, `z50(rating, center) = (rating − center) / 50`, and

```ts
/** The single talent→outcome mapping. gain is per-lever; TALENT_RESPECT is the global scalar the calibration harness tunes. */
export const talentSwing = (attr: number, center: number, gain: number): number =>
  TALENT_RESPECT * gain * z50(attr, center);
```

`attributes/centers.ts` holds `CENTERS: Record<Role | "any", Partial<Record<keyof GyreAttributes, number>>>`, seeded at 50 with a `MEASURED: false` flag; `probe:centers` overwrites it from a generated league's minute-weighted on-pitch population (the on-pitch Warden's `lateral` will centre well above 50 because he was selected for it — exactly the basketball `WingStopper` defect to avoid).

---

## 4. Roles and lineups (`src/team/roles.ts`, RNG-free)

```ts
export type Role = "W" | "P" | "S" | "A" | "R";
export type SlotId = "W" | "P1" | "P2" | "S1" | "S2" | "A" | "R";
export const SLOT_ROLE: Record<SlotId, Role>;
export const ROLE_FIT_WEIGHTS: Record<Role, Partial<Record<keyof GyreAttributes, number>>> = {
  W: { lateral: .25, orbitStamina: .20, blockTiming: .20, reach: .15, shadowing: .10, discipline: .10 },
  P: { jabShot: .20, stripping: .15, interception: .15, acceleration: .15, shadowing: .15, discipline: .10, catching: .10 },
  S: { lobShot: .35, windowTiming: .25, quickRelease: .15, catching: .10, shadowing: .10, composure: .05 },
  A: { groundBall: .25, height: .20, spoutRead: .20, passAccuracy: .15, strength: .10, vision: .10 },
  R: { speed: .25, acceleration: .15, wallPass: .15, security: .15, vision: .10, stamina: .10, decision: .10 },
};
export const roleFit = (a: GyreAttributes, role: Role): number;           // weighted mean, 0-100
export const roleFits = (a: GyreAttributes): Record<Role, number>;
```

**Assignment** (`assignLineup(players, opts): Lineup`): regret-greedy over 7 slots, deterministic (ties by id).

```
open slots = [W, P1, P2, S1, S2, A, R]; pool = eligible players
loop while open slots:
  for each (player, slot) compute fit(player, role(slot))
  regret(player) = bestFit(player) − secondBestFit(player) over roles still open
  pick the (player, slot) maximising fit + 0.5 * regret; assign; remove both
```

`Lineup = { slots: Record<SlotId, PlayerId>; bandHolder: PlayerId (= slots.W) }`.

**Depth chart** (`buildDepthChart(roster): DepthChart`): `{ starters: Lineup; byRole: Record<Role, PlayerId[]> /* all 12, sorted by fit desc */; bench: PlayerId[]; stillShotOrder: PlayerId[] /* top 3 by stillShot, then composure; §7.1 law 1.4 */; closingSeven: Lineup; minutesTarget: Record<PlayerId, number> }`. Minutes targets: starters 32 of 45 min by default, scaled by `subTightness`; Warden's target is lower (26) because the Ring is the hardest role (§10.1) and §14 expects at least one band switch per Turn.

**Closing seven**: `assignLineup` re-run with situational fit: leading → `+0.15 * (discipline + shadowing)/2`, trailing → `+0.15 * lobShot` (rotation.ts `situationalSubBonus`). Computed both ways at match start; the sub layer picks by margin at the time.

**Warden band holder**: live state field `bandHolder`; changes only via `bandSwitch` (§5.3), never via a gate substitution directly (see §7 below).

---

## 5. Coaching profile (`src/tactics/coachProfile.ts`, RNG-free)

Built once per match from the resolved roster (starters + bench), then optionally overridden.

```ts
export interface CoachProfile {
  // tempo
  tempo: number;            // 0 = Meet-slow (hold, rush at 18 s to open), 1 = rush (8 s); default from pace/workRate
  // shot diet
  twoPointBias: number;     // 0-1 share of shot EV weight toward shot2 vs shot1
  shelfEmphasis: number;    // 0-1 feed the shelf shooters vs pivots/warden
  trailBias: number;        // 0-1 propensity to call Trail
  wallAndGo: number;        // 0-1
  formation: "sweep" | "doubleShelf" | "highPivot" | "wideSweep";
  // defence (TDD §10.4)
  ownAxis: number;          // 0-1 warden+high pivot stay on the axis line
  shadeLead: number;        // 0-1 wide pivot to the leading edge (else split)
  anchorEarly: number;      // 0-1 anchor at 180° before the shot
  foulDiscipline: number;   // 0-1 suppress contests inside the cone
  spoutPress: number;       // 0-1 propensity to call Spout press
  // band + subs
  bandSwitch: { orbitLoadTrigger: number /* revs this Turn */; fatigueTrigger: number /* 0-1 */; eager: boolean /* attack-timed switches, §10.3 */ };
  subTightness: number;     // 0 = deep rotation, 1 = ride starters
  sixDrop: "S2" | "R";      // which slot vanishes under exclusion (10.3)
  // meta
  adaptability: number;     // 0-100, mean of the three highest `adaptability` on the roster
  scoutNoise: number;       // 0-1, default 0.18
}
```

Derivation (personnel signals over the starting 7, each `remapClamped` from a *measured* percentile band, not a round number):

- `tempo` from mean(`speed`,`workRate`) of starters, band p20→p80 ↦ 0.25→0.8.
- `twoPointBias` = 0.5 + 0.35 × z50(mean lobShot of S1,S2, CENTERS.S.lobShot) − 0.2 × z50(mean jabShot of P1,P2,W, CENTERS.P.jabShot), clamp [0.25, 0.85]. §14 warns of >80 % of points from twos; the harness watches this.
- `shelfEmphasis` = 0.5 + 0.4 × z50(best S windowTiming, center).
- `trailBias` = 0.3 + 0.5 × z50(mean S quickRelease, center) (Trail needs early flat shots, §10.3).
- `wallAndGo` = 0.3 + 0.5 × z50(R.wallPass, center) + 0.2 × z50(R.speed, center).
- `formation`: `doubleShelf` if both S lobShot ≥ p70 and A.groundBall ≤ p50 (cheap to give up the Spout); `highPivot` if P1.jabShot ≥ p70; `wideSweep` if W.lateral ≥ p70 (can cover both edges alone); else `sweep`. Cascade order matters — keep it narrow like the zone branch.
- `ownAxis` = 0.55 + 0.3 × z50(W.blockTiming), `shadeLead` = 0.6 + 0.3 × z50(P2.acceleration), `anchorEarly` = 0.6 + 0.3 × z50(A.spoutRead), `foulDiscipline` = 0.5 + 0.4 × z50(mean discipline of W,P1,P2), `spoutPress` = 0.25 + 0.35 × z50(mean(A,R workRate)) + 0.15 × z50(A.groundBall).
- `bandSwitch.orbitLoadTrigger` = 12 − 5 × z50(W.orbitStamina) revs (§12.2: 20 revs "needs a switch"; §14: >15 with no switch mandates one), `fatigueTrigger` = 0.6, `eager` = second-best W fit ≥ 0.9 × best.
- `subTightness` = 0.5 + 0.3 × (top-7 mean fit − bench mean fit)/20, clamp [0.3, 0.85].

**Human control:**

```ts
export interface TacticsOverride {
  tempo?: "slow" | "balanced" | "fast";
  shots?: "ones" | "balanced" | "twos";
  formation?: CoachProfile["formation"];
  defence?: "axis" | "shadeLead" | "press";
  spoutPress?: "never" | "situational" | "always";
  bandSwitch?: "never" | "loadOnly" | "eager";
  subs?: "tight" | "balanced" | "deep";
  sixDrop?: "S2" | "R";
  closingSeven?: PlayerId[];
  stillShotOrder?: PlayerId[];
}
export const applyTacticsOverride = (p: CoachProfile, o: TacticsOverride): CoachProfile; // pure; {} is identity
```

Each field sets the fields the sim reads (e.g. `shots: "twos"` → `twoPointBias = 0.8`, `shelfEmphasis += 0.25`, `trailBias += 0.1`; `defence: "press"` → `spoutPress = 0.85`, `anchorEarly = 0.9`; `bandSwitch: "never"` → `orbitLoadTrigger = Infinity`). A test pins that an empty override reproduces the profile exactly.

---

## 6. PlayCall layer (`src/tactics/formations.ts`, `playbook.ts`, `playSelect.ts`)

### 6.1 Formation data (RNG-free)

```ts
export interface FormationTarget { r: number; offsetDeg: number; mode: "track" | "hold"; tolDeg?: number }
export type Formation = Record<SlotId, FormationTarget>;
```

`hold` means "keep the absolute bearing you are at until the play's rush trigger fires, then switch to `track`" — this is the accordion of §10.2. The loop owns movement; the tactics layer only flips modes.

**Sweep, attack** (from Fig. 10.1): `W {2.25, 0}`, `P1 {6.5, +20}`, `P2 {6.5, −20}`, `S1 {10, +25}` (leading edge), `S2 {10, −25}` (trailing), `A {13, 180}` (Spout side), `R {12, +90}` (empty half). Occupancy: W + P1 + P2 = 3 inside 8 m (law 6.3 satisfied), one in the Ring (6.2).

**Sweep, defence**: `W {2.0, 0}` (inside the opposing Warden, on the axis), `P1 {6, 0}` (high pivot on the axis), `P2 {7, +30}` (wide, leading edge), `S1 {10.5, +25}`, `S2 {10.5, −25}` (marking shooters), `A {13, 180}` (anchor early), `R {11, −60}`.

**doubleShelf**: S1 `{10, +12}`, S2 `{10, +29}` (3 m apart at 10 m ≈ 17°), A `{11, −20}` (the anchor becomes the trailing outlet; Spout uncovered — the play's cost, §10.3). **highPivot**: P1 `{5, 0}`, P2 `{7, +30}`. **wideSweep**: W `{2.5, 0}`, P1 `{6.5, +35}`, P2 `{6.5, −35}`. **sixSweep** (exclusion): drop `profile.sixDrop`; if `R` is dropped, A widens to `{12, 150}`. **spoutPress** (defensive set): A `{8.5, 168}`, R `{8.5, 192}` — just outside the Cinder line so W + P1 + P2 + A would not be four inside (law 6.3; Spout roll travels ≥3 m, §5, so 8.5 m is reachable in the 1.2–1.8 s transit plus roll). **edgeShade**: P2 `{7, +35}`, S1 `{9.5, +28}`, S2 `{11, −15}` (concede the trailing edge, §10.4).

`validateFormation(f)` asserts: no target r < 1.5 (6.1); ≤1 target r < 3 (6.2); ≤3 targets r < 8 (6.3). Unit-tested for every formation and every play override, in both `dir` signs.

### 6.2 Plays (RNG-free data)

```ts
export type PlayId = "meet" | "trail" | "doubleShelf" | "wallAndGo" | "bandSwitchAttack" | "axisDefence" | "edgeShade" | "spoutPress";
export interface PlayTrigger {
  kind: "timeUntilOpen" | "timeUntilClose" | "carrierIs" | "runnerLaneClear";
  slot?: SlotId; lessThan?: number; then: "rush" | "shoot" | "wallPass" | "bandSwitch";
}
export interface Play {
  id: PlayId; side: "attack" | "defend";
  formation: Partial<Formation>;             // overrides on the profile's base formation
  triggers: readonly PlayTrigger[];
  evBias: Partial<Record<ActionKind, number>>;
  receiverBias: Partial<Record<SlotId, number>>; // who the carrier prefers to feed
  imposeCost: number;                        // mind.ts IMPOSE_COST: what it costs to make the play happen
  risk: number;                              // multiplier on the carrier's risk penalty
  requires: (lineup: LiveLineup, sit: Situation) => boolean;
}
```

`ActionKind` is owned by the loop; this design assumes `"shot1" | "shot2" | "shotTrail" | "pass" | "wallPass" | "dumpToWarden" | "hold" | "carry" | "releaseRecover"`. If the loop's union differs, only `playbook.ts` changes. EV bias magnitudes follow mma's `EV_BIAS` (primary +0.35, secondary +0.16, against −0.20).

| Play | Formation / timing | evBias | receiverBias | cost / risk |
|---|---|---|---|---|
| **meet** (§10.3) | base formation, all slots `hold`; trigger `timeUntilOpen(S1) < rushLead` where `rushLead = lerp(18, 8, tempo)` → `rush` | hold +.16, shot2 +.16, pass +.10 | S1 .4, S2 .25 | impose 0, risk 0.9 |
| **trail** | S2 `{10, −22, track}`; trigger `timeUntilClose(S2) < 3` → `shoot` (§8.3: shoot early and flat) | shotTrail +.35, shot2 −.10 | S2 .6 | impose .05, risk 1.25 |
| **doubleShelf** | doubleShelf overrides; trigger `timeUntilOpen(S1) < rushLead` | shot2 +.35, shot1 −.20, dumpToWarden −.20 | S1 .35, S2 .35 | impose .10, risk 1.15; `requires` 7 players and A present; **cost is Spout retention** (score hands the ball over, §10.3) |
| **wallAndGo** | R `{16, −60, hold}` → on trigger `runnerLaneClear && timeUntilOpen(R-target +35°) ≈ runnerTravelTime ± 1 s` → R target `{15.5, +35, track}` and carrier `wallPass` | wallPass +.35, carry +.16, shot1 −.10 | R .6 | impose .14, risk 1.2; `requires` carrier.wallPass ≥ CENTERS.any.wallPass − 6 |
| **bandSwitchAttack** | as §7 below, timed to the cone approach; the *outgoing* W steps out at the trailing edge, the incoming enters at the leading edge | dumpToWarden +.16 after completion | W .3 | impose .12, risk 1.1; `requires` bandSwitch.eager and a P with W-fit ≥ 0.85 × starter |
| **axisDefence** (§10.4) | sweep defence; W and P1 track the axis with `tolDeg = 5 × (1 − ownAxis)` | (defensive: contest +.16 outside cone, contest −.35 inside cone when foulDiscipline high) | — | impose 0 |
| **edgeShade** | edgeShade overrides; P2 tolerance tightens with `shadeLead` | intercept +.16 on leading-edge lanes | — | impose .04 |
| **spoutPress** | spoutPress overrides; A and R arrive before the shot | contest −.20 (concedes the shot), groundBall contest +.35 | — | impose .12; cost: opponent shot conceded (`risk` on own defence 1.3) |

The **PlayCall** handed to the loop each possession:

```ts
export interface PlayCall {
  playId: PlayId; side: "attack" | "defend";
  targets: Formation;                              // base formation with play overrides applied; offsets NOT yet signed by dir
  triggers: readonly PlayTrigger[];
  evBias: Partial<Record<ActionKind, number>>;
  receiverBias: Partial<Record<SlotId, number>>;
  riskPosture: number;                             // play.risk × (1 − 0.3 × z50(carrier.composure))
  rushLeadSec: number;
  markTargets?: Partial<Record<SlotId, PlayerId>>; // defence: who marks whom (hot hand feeds this)
}
```

### 6.3 Play selection (`playSelect.ts`, forked RNG)

Called at every possession start (Spout collection, interception, free pass) and when a trigger-less play expires.

```
choosePlay(team, sit, rng.fork(`play:${teamId}:${sit.possessionIndex}`)):
  candidates = plays on this side with requires(lineup, sit)
  for each play p:
    base = profileWeight(p, profile)            // meet: 1; trail: trailBias; doubleShelf: twoPointBias*shelfEmphasis*(formation===doubleShelf?1.6:1); wallAndGo: wallAndGo; bandSwitchAttack: eager?0.4:0; spoutPress: spoutPress; edgeShade: shadeLead; axisDefence: ownAxis
    situ = situationFactor(p, sit)              // below
    band = intel ? playBandit(intel, p.id) : 1  // §8, shrunk
    w[p] = base * situ * band * exp(-p.imposeCost / 0.25)
  return rng.weightedPick(candidates, w)
```

`Situation = { turn, secondsLeftTurn, secondsLeftMatch, margin, ownPlayers (7|6), oppPlayers, wardenOrbitLoadRevs, wardenFatigue, carrierSlot, sudden: boolean, dir }`.

`situationFactor` (all multipliers, 1 at neutral):
- trailing by ≥3 with < 240 s left: doubleShelf ×1.8, trail ×1.3, meet ×0.6; leading by ≥3 with < 240 s: meet ×1.7, doubleShelf ×0.4, spoutPress ×0.5 (trade one-pointers only when you need possession).
- Sudden Turn (1.4, first score wins): shot1-heavy plays favoured — meet ×1.4, doubleShelf ×0.7, spoutPress ×1.5 (possession is everything).
- 6 players (exclusion): doubleShelf, wallAndGo, spoutPress ×0 (not enough bodies); meet ×1.3.
- opponent at 6: spoutPress ×1.4, doubleShelf ×1.2.
- wardenOrbitLoad ≥ trigger or wardenFatigue ≥ fatigueTrigger: bandSwitchAttack ×3 (and §7 forces a switch anyway).
- intel (presence-gated): opp `spoutPressRate` > 0.4 → doubleShelf ×0.5, meet ×1.2 (keep the anchor home — the TDD's counter); opp `edgeRatio` > 1.5 → edgeShade ×1.5; opp `shelfShare` > 0.6 → edgeShade ×1.3 else axisDefence ×1.3.

### 6.4 Adjustments (`adjust.ts`, forked RNG)

**Pre-match plan** (`formMatchPlan(profile, self, opp, rng.fork('plan:'+teamId))`): a noisy 6-channel read of the opponent (mind.ts `initialScout`): `shelfThreat` (mean lobShot of their S), `jabThreat`, `wardenBlock`, `spoutCollect`, `pressPropensity`, `discipline`, each `truth + gauss(0, scoutNoise × 30)` with wider noise on the channels you cannot see on tape (pressPropensity ×1.4). Then score each `formation` and defensive set against the read with `IMPOSE_COST`, pick the best with inertia toward the profile's own formation. Output mutates only `profile.formation`, `ownAxis`, `shadeLead`, `spoutPress` within their clamp bands.

**Between-Turn** (`adjustBetweenTurns(plan, ledger, intel, rng.fork('adjust:'+teamId+':'+turn))`, the 5-minute interval of law 1.3):
1. Scoreboard step (adjustments.ts): margin ≤ −5 → `twoPointBias += 0.12`, `tempo += 0.1`, `spoutPress += 0.1`; margin ≥ +5 → `tempo −= 0.12`, `anchorEarly += 0.1`.
2. Evidence step: fold the Turn's own PPR-by-play and the opponent's observed edge ratio / shelf share / press rate into the read with `fold(prior, evidence, alpha, weight)` where `alpha = 0.5 × (0.3 + 0.7 × adaptability/100) / (1 + 0.55 × turnsSeen)`.
3. Re-score formations; switch if `bestOther − current > PROACTIVE_GAP × (1.3 − adaptability/100)` **and** `rng.chance(adaptability/100)`. Log a `PLAN` event.

**In-Turn reactive** (`reactInTurn(team, sit)`, RNG-free, evaluated at each possession change): 
- opponent run ≥ 4 unanswered points → arm `defAdjustPossessions = 3` (timeouts.ts pattern; Gyre has no timeouts — the clock never stops for tactics, 1.1 — so the "shout from the bench" takes effect at the next possession change and sharpens `markTargets` toward the hot shooter and tightens `tolDeg`).
- a player with one major foul (8.1: second = dismissal) → his personal `aggression` read in the contest EV is scaled by 0.6 and he becomes sub-eligible with a +800 priority bump.
- Warden orbit load crossing trigger → `bandSwitch` request (§7).

**Presence gating:** `TacticsConfig { intel?: true; nightForm?: true; adaptive?: true }` on the match request. With all three absent, `choosePlay` still runs (it is the default AI) but with `band = 1`, no plan noise, no adjustments — and every fork is non-consuming, so the loop's stream is byte-identical.

---

## 7. Substitutions and band switches (`src/tactics/substitution.ts`, `bandSwitch.ts`)

### 7.1 Gate geometry and procedure (law 10.1)

`gateBearing(team, turn)`: home = 0° (12 o'clock), away = 180° in Turn 1; **swapped for Turns 2 and 3** (law 1.3: benches change between Turns 1 and 2 only). Gate arc is 4 m at r = 18 (≈ ±6.4°).

```ts
export interface SubIntent { out: PlayerId; in: PlayerId; slot: SlotId; issuedAt: number }
export type SubPhase = "walking" | "atGate" | "entering" | "done";
```

State machine driven by `onTick`:
1. `walking`: outgoing's formation target becomes `{18, gateBearing, absolute}`; the team plays with the slot vacant (`liveLineup.vacant.add(slot)`; play selection treats it as 6).
2. `atGate`: outgoing "both feet outside the coping" — the loop reports `r ≥ 18`.
3. `entering`: incoming spawns at the gate and tracks the slot's formation target; travel cost = distance / his fatigue-capped speed. Total dead time for a Verge→Verge swap ≈ 3–6 s, for an Anchor swap across the pitch ≈ 10 s; this is the real cost of a sub and why `subTightness` exists.
4. Botch (law 10.2): `p = SUB_BOTCH_BASE (0.03) × (1 − z50(in.discipline, center))` drawn on `rng.fork('sub:'+teamId+':'+n)`; a botch is Crowding minor → free pass to the opponent (9.1). Deterministic, non-consuming.

### 7.2 Priority (rotation.ts pattern)

Evaluated every `SUB_EVAL_INTERVAL = 10 s` of match time and at every stoppage; `SUB_HYSTERESIS = 60 + 120 × subTightness` seconds of minutes-debt-equivalent must separate the bench candidate from the on-pitch holder of the same role before an intent is issued.

```
priority(p, slot, sit):
  debt = minutesTarget[p] × fraction − secsPlayed[p]
  fat  = p.fatigue > SUB_FATIGUE_THRESHOLD(0.55) ? −(p.fatigue − 0.55) × 900 : 0
  fit  = (roleFit(p, role(slot)) − roleFit(holder, role(slot))) × 8
  foul = p.majors === 1 && !sit.clutch ? −800 : 0
  clutch = sit.clutch ? (closingSeven.has(p) ? +5000 : 0) : 0
  garbage = |margin| ≥ 8 && secondsLeftMatch < 300 ? (bench ? +1000 : −1000) : 0
  return debt + fat + fit + foul + clutch + garbage
```

Constraints: an excluded player is not substitutable and his slot stays vacant for 120 s (law 10.3) — the team's formation becomes `sixSweep`; a dismissed player (8.1) never returns and the slot is vacant for the match. `clutch` = last 180 s of Turn 3 with |margin| ≤ 3, or any Sudden Turn.

**Warden substitutions**: a Warden cannot walk to the gate wearing the bands (5.3 requires a hand-off outside the Ring). A Warden sub is therefore two steps: `bandSwitch(W → P_x)` then `SubIntent(out: ex-W now in P_x's slot)`. The substitution layer rejects a `SubIntent` whose `out` is the current `bandHolder`.

### 7.3 Band switch (law 5.3; §10.3; §12.2 orbit load)

```ts
export interface BandSwitchIntent { out: PlayerId; in: PlayerId; reason: "load" | "fatigue" | "tactical" | "exclusion"; issuedAt: number }
export type BandPhase = "waitingForTrailingEdge" | "stepOut" | "handoff" | "stepIn" | "done" | "botched";
```

Decision (`decideBandSwitch`, evaluated on tick, RNG-free): fire when `orbitLoadRevs ≥ profile.bandSwitch.orbitLoadTrigger` **or** `W.fatigue ≥ fatigueTrigger` **or** (`eager` and the attack play is `bandSwitchAttack` and `timeUntilOpen(W) ∈ [6, 12]`) **or** the Warden is excluded (bands go to the best-fit remaining P immediately; if it botches, that is the team's problem — 5.2). Incoming = argmax W-fit among the two pivots (already inside the Cinder, so no occupancy issue: the outgoing W becomes a P and the count inside 8 m stays 3).

Procedure timing: `waitingForTrailingEdge` until the Warden's offset is ≤ −36° (just closed) unless `reason` is exclusion; `stepOut`: W target `{3.4, current bearing}` (outside the Ring); `handoff`: both within 1 m for `HANDOFF_SEC = 1.0`; `stepIn`: incoming target `{2.25, +leading offset}`. During `stepOut..stepIn` the team has no Warden: block rate 0, `dumpToWarden` EV −1. Typical duration 2.5–4 s.

Botch (`rng.fork('band:'+teamId+':'+n)`): `p = BAND_BOTCH_BASE (0.06) × (1 − 0.5 × (z50(out.discipline) + z50(in.discipline))) × (rushed ? 2 : 1)` where `rushed` = executed while the Warden is inside the ±30° cone. A botch is Crowding (5.2) minor → free pass; if it directly prevents a shot it is major (§7.8 table) — the loop decides that from its own state. Emits a `BAND` event (§12.1) on success or botch.

**Orbit load** is accumulated by the fatigue module: while a player is the band holder and inside the Ring, `orbitLoadRevs += |Δheading| / 360` per tick (an estimate of the angular distance the Warden actually orbited — §12.2 defines it from BAND events and the heading log, which is exactly this integral). Reset per Turn; the match total is kept for the box score.

---

## 8. In-match intelligence (`src/tactics/intel.ts` RNG-free, `nightForm.ts` forked)

```ts
export interface MatchIntel {
  ownPpr: Map<PlayId, { pts: number; poss: number }>;          // this OFFENCE's points per possession by play
  oppShots: { leading: number; trailing: number; shelf: number; pivot: number; warden: number };
  oppSpoutPress: { pressed: number; scores: number };          // opponent Spout-press rate (§12.2 Spout steal, seen from our side)
  oppConcededByPlay: Map<PlayId, { pts: number; poss: number }>; // kept separate from ownPpr (gameIntel.ts caveat)
  hot: Map<PlayerId, number>;                                    // EWMA of make(+)/miss(−) in [−1, 1]
}
export const createMatchIntel = (): MatchIntel;
export const updateIntel = (intel: MatchIntel, ev: IntelEvent): void;  // called from the loop's event log
export const playBandit = (intel: MatchIntel, play: PlayId): number;    // 1 + GAIN(0.35) × shrink × (ppr − PPR_ANCHOR), shrink = n/(n+4), clamp [1/1.3, 1.3]
export const oppEdgeRatio = (intel): number;  // leading / trailing shots, neutral 1 when < 4 shots
export const oppShelfShare = (intel): number;
export const oppSpoutPressRate = (intel): number;
export const hotHand = (intel, pid): number;
```

`PPR_ANCHOR` is the **measured** league points-per-possession (README note 4: a 1.0 anchor is nobody's neutral; TDD §9.1 targets 24–36 points over ~30–45 possessions, so expect ≈ 0.8 — measure it). Because the bandit only ranks a team's own plays against each other, a small anchor error is harmless; it is *not* harmless in any threshold, so the between-Turn switch (§6.4) uses the anchor explicitly.

**Hot hand is a defensive fact only.** `hotHand` feeds `PlayCall.markTargets` (the defence's S1/S2 marking assignment and P2's shade) and the `defAdjust` sharpening. The offence never reads it — feeding a hot shooter would decouple outcome from talent (the basketball layer's documented lesson), whereas a defence reacting to who is scoring is what real defences do and only *reduces* the hot player's future output.

**Night form** (`rollNightForm(rng.fork('form:'+matchId+':'+teamId), team): NightForm`): per player `v = clamp(gauss(0, sd(consistency)), ±NF_MAX)` with `sd = lerp(NF_SD_HI = 0.045, NF_SD_LO = 0.012, (consistency − 30)/50)` as an additive term on shot make-probability; **re-centred by subtracting the minutes-target-weighted team mean** so a team's night sums to zero and the draw buys within-team spread without margin variance. Applied to `shotAccuracy`/`lobShot`/`jabShot` through `MatchModifiers.form`-like additive on probability at the shot resolver (the loop reads `nightFormOf(form, pid)`). Presence-gated by `TacticsConfig.nightForm`.

---

## 9. Fatigue interface (`src/tactics/fatigue.ts`, RNG-free)

Player model exposes: `stamina`, `orbitStamina`, `recovery`, `workRate` (all `GyreAttributes`).

Live state per player: `fatigue: number (0..1)`, `orbitLoadRevs` (this Turn), `orbitLoadTotal`, `secsPlayed`.

Accrual per tick `dt`:
```
intensity = (speedNow / SPRINT_SPEED)^2                       // 0..1, SPRINT_SPEED = 7.5 m/s
fatigue += dt × BASE_RATE(1/420 per s at full sprint) × intensity × (1 − STAMINA_GAIN(0.35) × z50(stamina, CENTERS.any.stamina))
if bandHolder && r < 3:
  fatigue += (|Δheading| / 360) × ORBIT_COST(0.012 per rev) × (1 − ORBIT_GAIN(0.45) × z50(orbitStamina, CENTERS.W.orbitStamina))
  orbitLoadRevs += |Δheading| / 360
bench:  fatigue −= dt × REC_RATE(1/150 per s) × (0.6 + 0.8 × recovery/100)
Turn break (300 s): fatigue = fatigue × (0.35 − 0.2 × z50(recovery))   // never fully fresh after Turn 1
```

The ORBIT_COST constant is sized so a 50-orbitStamina Warden who orbits 15 revolutions in a Turn (§14's mandate threshold) reaches `fatigue ≈ 0.6`, i.e. the profile's default `fatigueTrigger` — so the two thresholds agree at the population centre.

What the loop consumes (`fatigueEffects(lp): { outputMult, mistakeGain, speedCap, reachMult }`):
- `outputMult = 1 − F_OUT(0.18) × fatigue²` on shot accuracy and pass accuracy;
- `mistakeGain = 1 + F_MIST(0.5) × fatigue²` on strip/drop/steps-seconds violation rates and on softmax temperature;
- `speedCap = SPRINT_SPEED × (1 − F_SPD(0.25) × fatigue)`;
- `reachMult = 1 − 0.2 × fatigue` on Warden block reach (a tired Warden orbits late — Warden block rate is the claimed channel for `orbitEndurance`).

All four are identity at `fatigue = 0`, so the fatigue layer needs no population centre; only the *accrual* term uses a centred `z50`.

---

## 10. Generator (`src/player/generate.ts`, `player/archetypes.ts`, `player/age.ts`, `team/generate.ts`)

```ts
export interface Player { id: number; name: string; age: number; anthro: { heightCm: number }; raw: RawRatings; archetype: ArchetypeId /* generation-only label, not authoritative */ }
export interface GenerateOptions { id: number; quality?: number /* talent mean, 1.0 = league */; archetype?: ArchetypeId; ageRange?: [number, number]; named?: boolean }
export const generatePlayer = (rng: Rng, opts: GenerateOptions): Player;
```

Archetypes (`Mold` as in basketball `archetypes.ts`: signed, **zero-sum** emphasis so shape changes but not total talent; `STRONG = 16, PLUS = 10, MINUS = −9, WEAK = −13`):

| id | intended role | weight | + | − | height bias |
|---|---|---|---|---|---|
| `orbiter` | W | 5 | agility, orbitEndurance, blocking STRONG; shadowing, discipline PLUS | throwPower WEAK, groundBall MINUS, speed MINUS | −3 |
| `jabber` | P | 5 | throwTouch, throwAccuracy STRONG; acceleration, catching PLUS | throwPower WEAK, blocking MINUS, groundBall MINUS | 0 |
| `stopper` | P | 4 | stripping, anticipation STRONG; positioning, aggression PLUS | throwPower WEAK, throwTouch MINUS, vision MINUS | +1 |
| `sniper` | S | 5 | throwPower, throwAccuracy STRONG; windowReading PLUS | stripping WEAK, agility MINUS, groundBall MINUS | +1 |
| `clock` | S | 3 | windowReading, composure STRONG; throwAccuracy, decision PLUS | throwPower −4, stripping WEAK, orbitEndurance MINUS | 0 |
| `tower` | A | 5 | groundBall, strength STRONG; anticipation, throwPower PLUS | agility WEAK, orbitEndurance WEAK, throwTouch MINUS | +7 |
| `blur` | R | 5 | speed, acceleration STRONG; wallPass, ballSecurity PLUS | blocking WEAK, throwPower MINUS, strength MINUS | −2 |
| `utility` | any | 4 | vision, decision, workRate PLUS | (none) | 0 |

Five latent clusters (`throwing`, `handling`, `athletic`, `defending`, `mental`) each draw one `gauss(0,1)` factor per player. Then for each key:

```
talent = opts.quality ?? 1;  t = gauss(talent, 0.15)               // per-player overall
value  = 50 + mold.emphasis[key] + cluster[key] × 7 × t + gauss(0, 3.5) + (t − 1) × 14 + sizeNudge(key) + ageDelta(key, age)
sizeNudge: strength, groundBall, blocking += (h − 178) × 0.4; agility, acceleration, orbitEndurance −= (h − 178) × 0.25
soft cap: v > 85 ? 85 + (v − 85) × 0.3 : v ; then clamp [10, 100]
```

Age (`age.ts`, RNG-free): `age ~ triangular(18, 36, 26)`; `ageDelta` adds `−0.8/yr below 22` and `−1.2/yr above 28` to `ATHLETIC_KEYS`, `−1.0/yr below 26` and `−0.7/yr above 32` to `CRAFT_KEYS`; other keys 0. Height: `gaussTruncated(178 + mold.heightBias, 9, 155, 205)` on `rng.fork('anthro')`. Names: `named ? syllableName(rng.fork('name')) : 'P' + id`. Mold pick on `rng.fork('mold')`, anthro on `fork('anthro')`, ratings on the main stream — the basketball discipline, so changing the name generator cannot shift ratings.

**Team generator** (`generateTeam(rng, { id, quality, size = 12 })`): archetype quota `[orbiter×2, jabber, stopper, jabber|stopper, sniper×2, clock, tower×2, blur×2]` — so every role has a starter and a backup; `quality` sets the talent mean. `generateLeague(rng, { teams: n, spreadSd = 0.08 })`: `quality_i = gaussTruncated(1, spreadSd, 0.75, 1.25)` on `rng.fork('league:'+i)`; returns `Team[]` with depth charts built. `team/strength.ts` exposes `teamStrength(team) = mean role-fit of the starting 7 (weighted W 1.2, S 1.1, others 1.0)` for the calibration harness, which checks that a +1 sd strength gap wins ≥ 65 % over 400 neutral matches and tunes `TALENT_RESPECT` (§3) if not. That constant is the "talent respect hook": it scales every `talentSwing` in the loop's resolvers at once, so talent→outcome is one knob rather than thirty.

---

## 11. Tests and probes

Unit (vitest, colocated `*.test.ts`):
- `composites.test.ts` — every composite = 50 at raw all-50 (identity at centre); weights sum to 1; monotone in each input; `resolveComposites(raw, anthro)` byte-equal to `resolveComposites(raw, anthro, {})`.
- `derive.test.ts` — every `GyreAttributes` key = 50 at seam all-50; all in [0, 100]; `discipline` explicit formula checked.
- `roles.test.ts` — over 500 generated players per archetype, `roleFit` argmax equals the intended role ≥ 75 % of the time (utility excluded); `assignLineup` fills 7 distinct slots, deterministic, tie-broken by id; Still Shot nominees = 3 distinct; closing seven differs between leading and trailing on a mixed roster.
- `generate.test.ts` — the §1 population targets over 3000 players; team quality monotone (`teamStrength` at q = 1.15 > q = 0.85 in ≥ 95 % of paired seeds); replay: same seed → identical `Player`; changing `named` does not change `raw`.
- `coachProfile.test.ts` — `applyTacticsOverride(p, {})` deep-equals `p`; each override field moves the field(s) the sim reads; all fields inside clamp bands for 200 generated rosters; the formation cascade produces every member of the union somewhere in a 60-team league (the "unreachable scheme" defect).
- `formations.test.ts` — `validateFormation` passes every formation and every play override in both `dir` signs; Spout press keeps A and R outside 8 m; sixSweep has 6 targets.
- `playSelect.test.ts` — with intel absent, `band = 1` and the same seed produces the same play sequence; exclusions zero out the 7-man plays; the trailing-late situation lifts doubleShelf.
- `intel.test.ts` — bandit shrinkage (1 possession barely moves, 20 move near fully); neutral 1 when unused; hot hand bounded; own vs conceded maps stay separate.
- `nightForm.test.ts` — minutes-weighted team mean is 0 ± 1e-9; |v| ≤ NF_MAX; higher consistency → smaller sd.
- `substitution.test.ts` — gate side flips after Turn 1; incoming never enters before outgoing is at r ≥ 18; excluded player not substitutable for 120 s; Warden `SubIntent` rejected until a band switch.
- `bandSwitch.test.ts` — hand-off only with outgoing at r ≥ 3.0; no Warden during `stepOut..stepIn`; botch probability at population-centre discipline equals `BAND_BOTCH_BASE`; `BAND` event emitted.
- `fatigue.test.ts` — identity at fatigue 0; 15 orbit revolutions at centre orbitStamina lands at 0.6 ± 0.03; bench recovery monotone in `recovery`.
- `byteIdentity.test.ts` — a fixed-seed match with `TacticsConfig` absent vs `{}` produces an identical event log and final `rngState`.

`probe:attributes` (`src/probes/attributeProbe.ts`, `tsx`): the basketball paired-arm design.
- Generate a league (seed). Subject team fixed. For each raw attribute `k`: clone the *opponent* roster twice with `raw[k] ± 18` for every player (shift, never set — role fit and closing-set choices are within-team rankings), rebuild depth charts, play `n` matches per arm on **common random numbers** (`rng.fork('probe:'+k+':'+gid)` for both arms; same opponent order).
- Report, per attribute: paired t on **margin** and paired t on its **claimed channel** with expected sign, from the §12.2 statistics the loop already emits:

| attribute | claimed channel |
|---|---|
| throwAccuracy | cone conversion (+) |
| throwPower | two-point attempts from ≥ 12 m and their conversion (+) |
| throwTouch | one-point conversion inside 6 m (+) |
| wallPass | wall-pass completion rate (+) |
| catching | drops per reception (−) |
| ballSecurity | strips conceded per touch (−) |
| groundBall | Spout retention (+) |
| speed / acceleration | seconds from possession start to first cone-open shot (−) |
| agility, orbitEndurance | Warden block rate in the last 5 min of each Turn (+); orbit revs before first band switch (+) |
| endurance | cone conversion in Turn 3 vs Turn 1 (+) |
| blocking | Warden block rate (+) |
| shadowing | opponent cone conversion (−) |
| stripping | strips per opponent touch (+) |
| anticipation | interceptions per opponent pass (+) |
| positioning | opponent shots from the axis ±10° (−) |
| windowReading | edge ratio (+) and shots taken outside ±30° (−) |
| vision | assisted-score share (+) |
| decision | steps/seconds turnovers per possession (−) |
| composure | Still Shot and clutch-window conversion (+) |
| discipline | cone-foul rate (−) |
| aggression | strips (+) and fouls (+) — both signs expected |
| workRate | Spout steal (+) |
| consistency | **per-match sd** of cone conversion (−), not any mean |
| strength | contested ground-ball win rate (+) |
| durability | knocks per match (−) |
| heightCm | Warden block rate and long-rebound collection (+) |

Default `n = 160` per arm, `--games`, `--only`, `--shift`; a row with |t| < 2 on its claim is "not wired" and is the actionable output. `probe:centers` writes the measured `CENTERS` table (minute-weighted, by role) to stdout for pasting into `centers.ts`, and `centers.test.ts` warns when a regenerated centre drifts > 3 points from the committed one.

---

## 12. File layout under `src/` with line budgets

| file | purpose | ~lines | RNG |
|---|---|---|---|
| `rng/Rng.ts` | sfc32 + cyrb128 fork (port of the mma/basketball class) | 280 | — |
| `attributes/keys.ts` | raw taxonomy, categories, scale constants, `makeRawRatings`, athletic/craft sets | 160 | free |
| `attributes/scale.ts` | `blend`, `z50`, `talentSwing`, `TALENT_RESPECT` | 50 | free |
| `attributes/composites.ts` | seam keys, `resolveComposites`, `MatchModifiers` | 170 | free |
| `attributes/derive.ts` | `GyreAttributes`, `deriveAttributes` | 190 | free |
| `attributes/centers.ts` | measured population centres by role | 80 | free |
| `player/types.ts` | `Player`, `Anthro`, ids | 60 | free |
| `player/archetypes.ts` | molds (data) + `pickMold` | 140 | fork only |
| `player/age.ts` | age deltas | 50 | free |
| `player/names.ts` | syllable names | 50 | fork only |
| `player/generate.ts` | `generatePlayer` | 160 | yes |
| `team/types.ts` | `Team`, `DepthChart`, `Lineup`, `SlotId` | 80 | free |
| `team/roles.ts` | role fit, `assignLineup`, depth chart, nominees, closing seven | 220 | free |
| `team/generate.ts` | `generateTeam`, `generateLeague` | 110 | yes |
| `team/strength.ts` | `teamStrength` | 40 | free |
| `tactics/constants.ts` | every knob in this design, with source comments | 180 | free |
| `tactics/coachProfile.ts` | `buildCoachProfile`, `TacticsOverride`, `applyTacticsOverride` | 300 | free |
| `tactics/formations.ts` | formation data, `validateFormation`, `composeFormation` | 180 | free |
| `tactics/playbook.ts` | `Play` data, `PlayCall`, triggers, EV biases | 260 | free |
| `tactics/playSelect.ts` | `choosePlay`, `situationFactor` | 180 | fork only |
| `tactics/adjust.ts` | `formMatchPlan`, `adjustBetweenTurns`, `reactInTurn` | 260 | fork only |
| `tactics/intel.ts` | `MatchIntel`, bandit, tendencies, hot hand | 170 | free |
| `tactics/nightForm.ts` | `rollNightForm`, `nightFormOf` | 70 | fork only |
| `tactics/fatigue.ts` | accrual, orbit load, `fatigueEffects` | 130 | free |
| `tactics/substitution.ts` | priority, gate state machine, exclusions | 260 | fork (botch) |
| `tactics/bandSwitch.ts` | decision, hand-off state machine, botch | 200 | fork (botch) |
| `tactics/index.ts` | the seam the loop calls: `createTactics(team, cfg)`, `onPossessionStart → PlayCall`, `onTick`, `onEvent`, `onTurnBreak` | 120 | — |
| `probes/attributeProbe.ts` | paired-arm probe | 320 | harness |
| `probes/centers.ts` | measure centres | 120 | harness |

Total ≈ 4,900 lines plus tests (~2,000). Implementation order: `rng` → `attributes/*` (with identity tests) → `player/*` → `team/*` → `tactics/constants`, `formations`, `coachProfile` → `intel`, `fatigue` → `playbook`, `playSelect` → `substitution`, `bandSwitch` → `adjust`, `nightForm` → probes. Everything through `team/*` is loop-independent and can be finished and tested before the positional loop exists; `tactics/index.ts` is the only file that needs the loop's `ActionKind`, geometry helper and event types.

Risks to flag to the loop designer: (1) the `ActionKind` union and the `timeUntilOpen` helper are the two contracts this layer depends on — agree them first; (2) `PPR_ANCHOR` and every `CENTERS` entry must be measured on the real engine before any lever is judged, or the coaching layer will carry standing biases; (3) the Spout press formation sits at 8.5 m to respect law 6.3 — if the loop's Spout roll model stops the ball short of ~5 m, the press needs re-timing rather than re-positioning.

### Critical Files for Implementation
- `/Users/jocole/misc-repos/gyre-sport-league-simulator/src/attributes/composites.ts` — the frozen seam and modifier hook everything else is written against
- `/Users/jocole/misc-repos/gyre-sport-league-simulator/src/attributes/derive.ts` — `GyreAttributes`, the vocabulary the loop and tactics read
- `/Users/jocole/misc-repos/gyre-sport-league-simulator/src/tactics/playbook.ts` — plays, formations-as-data, and the `PlayCall` contract with the loop
- `/Users/jocole/misc-repos/gyre-sport-league-simulator/src/tactics/coachProfile.ts` — per-match identity and the `TacticsOverride` human seam
- `/Users/jocole/misc-repos/gyre-sport-league-simulator/src/player/generate.ts` — seeded generator with archetypes, clusters and the quality scalar the calibration harness drives

Reference files that set the patterns: `/Users/jocole/misc-repos/mma-sim-game/src/fightsim/positional/attributes.ts` (seam→derive), `/Users/jocole/misc-repos/basketball-league-simulator/src/livesim/coachProfile.ts`, `/Users/jocole/misc-repos/basketball-league-simulator/src/livesim/gameIntel.ts`, `/Users/jocole/misc-repos/basketball-league-simulator/src/livesim/rotation.ts`, `/Users/jocole/misc-repos/basketball-league-simulator/src/sim/attributeProbe.ts`.
