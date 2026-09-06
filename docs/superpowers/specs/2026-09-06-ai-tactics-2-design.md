# Gyre AI 2: reading, deception and the game plan (design, 6 Sep 2026)

## What is shallow today

The first AI revision (`2026-09-06-ai-tactics-design.md`) gave every club a
coach and a front office and made play selection continuous. The players
and the coach still think at a single depth:

- **The carrier is myopic.** `decide` prices each action on its own; a pass
  never considers what the receiver can do next. The TDD's two signature
  reads, the pass 30 degrees upstream to "a player who was open five seconds
  ago and is about to close, which the defence has stopped watching" (8.2)
  and "fake arrival on the obvious arc and shoot from the trailing edge of the
  previous one" (9.2), exist only as static EV biases on two plays.
- **Off-ball players are furniture.** Attackers walk to formation targets;
  nobody gets open and nobody times a cut to the eleven-second window (8.2).
  Defenders mark slot for slot with no help, no switch and no matchup. The
  TDD's reason the Trail works, "defenders naturally drift toward where the
  Window is going" (10.3), is not modelled, so the Trail is a bias, not a read.
- **A play is called once per possession** and never revisited when the
  Window passes without a shot; the defence set changes only at possession
  start.
- **No clock or foul management.** Nobody holds for the last Window when
  leading, nobody targets a defender on one major, nobody rests a Warden
  before the clutch.
- **The coach thinks twice a match.** In-Turn reaction was designed and never
  built (`sharpenedUntilPossession` is written and never read). Scouting is
  five aggregate numbers. Coaches are eight independent gaussians with no
  philosophy, do not grow into a club and never learn.

## Goal

Make the match AI read, deceive and adapt at three depths, the player, the
coach and the club, without breaking a single invariant in `CLAUDE.md`:
determinism by labelled forks, a value-only seam, events as the single source
of truth, presence-gated additive layers, zero dependencies, levers mean-zero
against measured centres.

## Design rules for this work

1. **Baseline behaviour changes are attribute-gated and mean-zero.** Every
   new player-level lever (attention, cuts, lookahead, help, reacquire) is
   the identity at the population centre of the attribute that drives it, so
   the population effect is symmetric and calibration moves little. Part A
   moves the golden once; `calibrate:match gyre 400` must pass afterwards.
2. **Coach-level behaviour lives under the `adaptive` gate.** The game plan,
   mid-Turn reactions, plan notes and the `plan` event exist only when
   `tacticsConfig.adaptive` is set. `tacticsConfig` absent still equals `{}`.
3. **Every new seam key is optional and value-only.** `TacticsOverride.plan`,
   `CoachInput.memory`, the richer `ScoutingReport` fields, and
   `CoachIdentity.archetype` are all optional; absent is the current state.
   `NEUTRAL_COACH` stays byte-identical to no coach.
4. **Valuation is RNG-free.** Mark assignment, plan building, exploit and
   protect reads, scouting folds and the head-to-head memory are pure reads.
   Draws happen only on labelled forks: `play:<team>:<poss>:w<n>` for a
   re-call, `adjust:<team>:<turn>:r<n>` for an in-Turn reaction,
   `learn:<season>:<coach>` for the offseason playbook.
5. **Old saves load and run.** `tacticalMemory`, `archetype`, `tenure` are
   optional keys; absent means today's behaviour.

## Part A: player intelligence (engine)

### A1. Defender attention (`movement.ts`, `intel.ts`)

A marker's target is no longer goal-side of where the mark stands now. It is
goal-side of where the marker BELIEVES the mark will be, and that belief has
two biases:

- **Drift to the lead.** The marker's target bearing is pulled toward the
  leading edge by `drift = MARK_DRIFT_DEG * w(offset) * (1 - MARK_DRIFT_SWING * z50(shadowing))`,
  clamped at 0, where `w` is 1 while the mark is on the trailing half of the
  cone (offset < 0 and inside the practical cone), 0.3 elsewhere. At the
  shadowing centre the drift is `MARK_DRIFT_DEG` (4 degrees). This is TDD
  10.3 made mechanical: the trailing shooter is under-marked "for the last
  three seconds of the opening", so the Trail and the upstream pass beat a
  poor shadower for a reason.
- **Lead or lag on the mark's motion.** The mark's position is extrapolated
  by `MARK_LEAD_SEC * z50(shadowing)` seconds (negative for a poor shadower:
  he marks where the man was). Mean-zero.

`MatchIntel` gains a per-shooter edge tally (`edge: Map<id, {leading, trailing}>`,
recorded from resolved shots) so the Warden can shade by the shooter's own
tendency (A5). Absent intel, tendency is 0.

### A2. Getting open (`movement.ts`)

An attacker with a formation target and a defender within `MARK_STANDOFF + CUT_TRIGGER_M`
considers three targets every `CUT_EVAL_SEC` (deterministic, keyed on tick
time): the formation target and two cuts along the same radius at
`+/- CUT_DEG` (12 degrees, inside the play's `tolDeg`, default 15). Each is
scored `pointsAt(r) * openness(timeUntilOpen(bearing) - timingError) * separation(marker, target)`
where `separation` rises from 0.4 at contact to 1 beyond `MARK_STANDOFF`, and
`timingError = CUT_EARLY_SEC * (1 - windowTiming / 100) - CUT_EARLY_SEC * (1 - centre / 100)`
so a poor timer cuts early and a good one on time. A new target is taken only
when its score beats the current by `CUT_HYSTERESIS` (0.06). Cuts keep the
radius so the occupancy laws are untouched. A shooter marked by the exploit
target's marker (B2) gets `EXPLOIT_CUT_BONUS`.

The Runner's Wall-and-go hold generalises: every `hold` target whose slot is
`R` sprints at `rushLeadSec` toward the leading-edge arrival point so the
runner and the cone arrive together (10.3 "Wall and go").

### A3. Two-beat lookahead (`select.ts`, `values.ts`)

The value of a receiver is `max(locationValue(m, to), LOOKAHEAD_DISCOUNT * bestNext(m))`
where `bestNext(m)` is the best `pComplete * locationValue(k, predicted(k))`
over m's teammates (excluding the carrier), using `passProbabilities` without
lane defenders for cost. `LOOKAHEAD_DISCOUNT = 0.6 * (1 + VISION_LOOKAHEAD * z50(vision))`,
mean-zero around 0.6: a playmaker sees the second pass. `locationValue`
also prices a receiver inside the cone by `timeUntilClose`: if the cone will
close before `flight + reaction`, openness decays to `OPENNESS_FLOOR`. That
corrects an overvaluation of closing receivers and makes the upstream pass
(A1 drift) a priced read rather than a bias.

### A4. Help, switch and mark assignment (`movement.ts`, new `marks.ts`)

- **Assignment.** `assignMarks(state, side): Partial<Record<SlotId, string>>`
  maps the defending shelf slots (S1, S2) and the wide Pivot (P2, when it is
  not closing on the carrier) to the attacking S1, S2 and R by a
  three-by-three cost minimisation: `cost = threat(attacker) * (1 - shadowing(marker) / 100)`,
  `threat = lobShot + HOT_THREAT_GAIN * heat + EXPLOIT_THREAT` (when the
  coach's plan names that slot). RNG-free, recomputed at possession start,
  after every sub or band switch and when the hottest hand changes. Ties by
  id. Stored on `TeamLive.marks`. The plan's `marks` (B1) override the
  assignment where set.
- **Switch.** When two marked attackers cross in angular order the markers
  swap marks rather than chase across each other.
- **Help and recover.** When the carrier is within `cinder + 1.5` m, inside
  the practical cone, and his nearest defender is beyond `HELP_TRIGGER_M`
  (1.6), the nearest non-Warden defender whose own mark is outside the cone
  closes goal-side of the carrier; the beaten defender recovers toward the
  helper's vacated mark. Both deterministic. `positioning` is not a derived
  key, so `laneReading` gates the helper's reaction: help starts after
  `HELP_REACT_SEC * (1 - z50(laneReading))` seconds, mean-zero.

### A5. Warden reads and the reacquire cost (`movement.ts`, `actions/shot.ts`, `roster.ts`)

- The defending Warden's shade adds `EDGE_SHADE_DEG * tendency(shooter)` where
  `tendency` is the shooter's leading-minus-trailing share from intel, 0
  without intel.
- **Reacquire (10.3 Band switch).** When the ATTACKING side completes a band
  switch, the defending Warden gets `reacquireUntilT = t + REACQUIRE_SEC`
  (3 s, less `REACQUIRE_SWING * z50(laneReading)` seconds): his block logit
  carries `-BLOCK_REACQUIRE` and his target hysteresis doubles until then.
  `decideBand` gains a tactical trigger: with `bandSwitchAttack` called and
  the shelf's `timeUntilOpen` inside `BAND_TIMING_SEC`, an eager coach
  switches now so the fresh Warden enters as the cone arrives.

### A6. Clock and foul management (`select.ts`, `contest.ts`, `playSelect.ts`)

- `clockPosture(state, side)` in [-1, 1], RNG-free: negative burns clock,
  positive hurries. In the last `CLOCK_WINDOW_SEC` (40) of a Turn, a leading
  side burns by `min(1, margin / 3)` when a shot now would leave the opponent
  a Window before the Turn ends (`secondsLeftTurn - timeUntilOpen(shelf) > OPP_ANSWER_SEC`),
  and a trailing side hurries by `min(1, -margin / 3)`. In the last possession
  of the match a side leading by at most `CLUTCH_MARGIN` burns fully. The
  posture adds `CLOCK_HOLD_EV * -posture` to hold and safe passes and
  `CLOCK_HURRY_EV * posture` to shots and leading-edge passes; the coach's
  tempo lean scales the burn (a fast coach burns less). Zero at posture 0.
- **Foul trouble.** A defender on one major contests at
  `rate * (1 - FOUL_TROUBLE_DAMP * foulDiscipline)`; the attack's carry
  candidates include a drive at that defender's goal-side point with
  `FOUL_BAIT_EV`, and his mark gets `FOUL_BAIT_RECEIVER` on the receiver
  bias. The situation gains `oppInFoulTrouble` and `ownInFoulTrouble` counts;
  the attack lifts the Cinder plays (`meet`, `trail`) against a side that
  cannot afford to contest inside.

### A7. Events and stats

- `play` event gains optional `phase?: "reset"` (B3). The fold counts a
  `play` without `phase` in `playsCalled` and any with `phase` in a new
  `recalls` counter per side. (A free pass already opens a new possession in
  the loop, so it needs no phase of its own.)
- New optional event `{ kind: "plan"; side; turn; notes: string[] }` emitted
  at the interval when the adaptive plan exists (B5). The fold ignores it;
  the renderer prints the notes; `BoxScoreView.tactical` carries them.

## Part B: the coach's game (tactics)

### B1. The game plan (`tactics/gamePlan.ts`)

```ts
export interface GamePlan {
	formation: FormationId;
	pace: number;            // 0..1 target tempo, feeds profile.tempo
	shotMix: number;         // 0..1 two-point lean, feeds profile.twoPointBias
	exploit: { slot: SlotId; reason: string } | null;   // opponent slot to attack
	protect: { slot: SlotId; reason: string } | null;   // own slot to shield (rest, hide)
	marks: Partial<Record<SlotId, SlotId>>;             // own defensive slot -> opponent slot
	press: "never" | "situational" | "always" | "counter";
	contingencies: Contingency[];
	notes: string[];
}
export interface Contingency {
	when: "trailingBy" | "leadingBy" | "runAgainst" | "wardenLoad";
	threshold: number;
	turn?: number;
	move: PlanMove;
}
export type PlanMove = { kind: "formation"; to: FormationId } | { kind: "lean"; dial: "spoutPress" | "ownAxis" | "shadeLead" | "tempo" | "twoPointBias"; delta: number } | { kind: "tighten" } | { kind: "restWarden" };
```

`buildGamePlan(profile, identity, scout, ownAttrs, oppAttrs, report?)` is pure:
it reads the noisy scout (already drawn on `plan:`), the report's players and
play mix (C1), the coach's leans and the personnel, and writes the plan into
`MatchPlan.game`. Exploit picks the opponent slot with the worst
`shadowing`/`discipline`/fatigue outlook relative to the threat it must
cover; protect names the Warden when his `orbitStamina` is below centre and
the opponent's pace is above 1.1. `press: "counter"` presses only against a
side whose report shows Spout retention below 0.5. The plan sets
`profile.formation`, `tempo`, `twoPointBias`, `spoutPress` within their clamps
(replacing the four scalar nudges `formMatchPlan` does today).

The human pins parts through `TacticsOverride.plan?: Partial<Pick<GamePlan, "exploit" | "protect" | "marks" | "press" | "pace" | "shotMix">>`;
`setTactics` validates slots. Absent plan override is inert.

### B2. Matchups in the attack (`select.ts`, `playSelect.ts`)

The receiver bias gains an exploit term: the receiver marked by the exploit
slot's player gets `EXPLOIT_RECEIVER_BIAS` (0.12), and `MatchIntel` gains a
`beaten: Map<defenderId, number>` tally (a completed pass to his mark inside
the cone, or a score by his mark). Between Turns the exploit target moves to
the most-beaten defender when the evidence outruns the read (B5).

### B3. Possession phases and re-calls (`loop.ts`, `playSelect.ts`)

`TeamLive.phase: "setup" | "window" | "reset"` and `possession.windowsSeen`.
The attacking side enters `window` when the shelf target opens and `reset`
when it closes without a shot this window. On `reset` the attack re-calls
its play on `play:<team>:<poss>:w<n>`, the defence re-reads on its own
counter, `holdHeading` moves `RECALL_LEAD_DEG` downstream so the formation
moves against the rotation to meet the cone about fifteen seconds later
(9.2), and a `play` event with `phase: "reset"` is emitted. Situation gains
`windowsSeen` so the need curve can prefer the quick plays on a second
window.

### B4. In-Turn reactions (`adjust.ts`, `loop.ts`)

`reactInTurn(profile, plan, intel, situation, rng)` runs at every clock stop
(major foul, coping out) and once per run when `unansweredAgainst` reaches
`SETTLE_RUN`, on `adjust:<team>:<turn>:r<n>`. Moves, each an evaluation plus
one `rng.chance(adaptability / 100)`:

- shift the defence leans by 0.1 toward the set with the best conceded bandit;
- re-assign marks with the hot hand and the beaten tallies;
- tighten the rotation when trailing by `TIGHTEN_DEFICIT` in the last Turn;
- fire a contingency whose condition holds;
- switch formation, paying an impose cost: `team.reorganisingUntilPossession = possessionIndex + 2`,
  during which `rushLeadSec` gains `REORGANISE_LEAD_SEC` (4) and the sub and
  band botch bases are multiplied by `REORGANISE_BOTCH_MULT` (1.5).

Every applied move appends a note to the plan. Adaptive-gated.

### B5. Between-Turn reading (`adjust.ts`)

`adjustBetweenTurns` additionally folds per-slot evidence: the most-beaten
defender becomes the protect target or is re-marked; the most-beaten opponent
becomes the exploit target when `beaten >= EXPLOIT_EVIDENCE` (3); Warden orbit
load against the opponent's pace sets `press` to `never` and arms
`restWarden`; own pace against `plan.pace` nudges `tempo`. Each fold writes a
note (`"S2 beaten 4 times: switch marks"`), and the notes are emitted as the
`plan` event at the interval and cleared.

### B6. Coach archetypes (`coach.ts`)

`CoachIdentity.archetype?: "press" | "artillery" | "fortress" | "tempo" | "teacher" | "reader" | "balanced"`.
`generateCoach` draws the archetype on `archetype` (weights 2,2,2,2,2,2,4),
then each lean is `gaussClamped(centre[archetype][lean], 0.1, 0.05, 0.95)`.
The centres are chosen so the weighted population mean of every lean is 0.5
(a test over 400 coaches asserts each mean within 0.03). `imprint` and
`adaptability` follow the archetype too (teacher low imprint, reader high
adaptability and scouting). Existing saves without `archetype` keep their
leans; `observe` prints the archetype word.

## Part C: strategy (league)

### C1. Scouting 2 (`league/scouting.ts`, `tactics/coach.ts`)

`ScoutingReport` gains optional fields, all folded RNG-free from box scores:

```ts
players?: { id: string; shots: number; twoShare: number; leadingShare: number; heat: number }[]; // top three by shots
markers?: { id: string; foulsInCone: number }[];   // the three who foul most in the cone (no per-marker conceded stat exists in the fold)
warden?: { orbitPerTurn: number; blockRate: number };
plays?: Record<AttackPlayId, number>;   // opening shares
sets?: Record<DefencePlayId, number>;   // shares
spoutRetention?: number;
coneFoulRate?: number;
```

Sample depth is the READING club's staff: `matches = 3 + round(5 * scouting)`.
`formMatchPlan` seeds the opponent's opening shares from `plays` so the
counter table works from the first possession, and `buildGamePlan` reads
`players`, `markers`, `warden` and `spoutRetention` for exploit, protect,
marks and press. Every field absent reproduces today's read.

### C2. Head-to-head memory (`league/memory.ts`, seam `CoachInput.memory`)

`LeagueState.tacticalMemory?: Record<teamId, Record<oppId, { season: number; ppr: Partial<Record<AttackPlayId, Tally>>; conceded: Partial<Record<DefencePlayId, Tally>> }>>`,
updated at matchday ingest from `playsCalled`/`pointsByPlay` and
`setsCalled`/`pointsConcededBySet`, reset each season. `request.ts` passes it
as `coach.memory` (value-only). `createMatchIntel(prior?)` seeds `ownPpr` and
`oppConcededByPlay` with the memory shrunk to `MEMORY_PSEUDO_POSS` (4)
possessions scaled by `adaptability / 100`. Absent memory is empty intel.

### C3. Familiarity and the learning coach (`league/coaches.ts`, `request.ts`)

- **Familiarity.** `request.ts` scales the identity's `imprint` by
  `FAMILIARITY_FLOOR + (1 - FAMILIARITY_FLOOR) * min(1, tenure / FAMILIARITY_SEASONS)`
  (0.6, 2): a new coach's system is half installed. The neutral coach has
  imprint 0 and is unaffected.
- **Learning.** In `reviewCoaches`, for every coach whose club opened at least
  `LEARN_MIN_POSS` (40) possessions with a play this season,
  `playbook[play] = clamp(playbook[play] * exp(LEARN_RATE * (adaptability / 100) * (ppr - PPR_ANCHOR) + gauss(0, LEARN_NOISE)), 0.6, 1.6)`
  on `learn:<season>:<coach>`; defence sets learn from conceded per set the
  same way with the sign reversed. Season play tallies are read from the
  season's box scores before `offseason` clears them (awards phase, where
  `reviewCoaches` already runs).

### C4. The GM surface (`control/*`, `stats`, `pbp`)

- `ObsSection` gains `"plan"`: `previewGamePlan(state, teamId)` builds the
  coach's intended plan for the next fixture from the report without the
  match-time noise, with notes. Omitted in compact mode.
- `setTactics` accepts `plan` (B1) and validates slots.
- `BoxScoreView.tactical`: `{ plays, sets, recalls, notes }` from the folded
  lines and the retained `plan` events.
- The play-by-play renderer prints re-calls and the coach's notes at the
  interval.

## Testing

- `tests/gates.test.ts`: unchanged gates still hold (neutral coach, `{}`
  config, empty override); new: an empty `plan` override is inert; a report
  with no new fields equals a report without them. `generateCoach` now draws
  an archetype, which changes only the `gen:coach:` fork; coaches already in
  a save keep their leans, and `NEUTRAL_COACH` stays byte-identical to none.
- `src/engine/positional/marks.test.ts`: assignment puts the best shadower on
  the biggest threat; switch on crossing; help fires only beyond the trigger.
- `src/tactics/tactics.test.ts`: drift is monotone in shadowing and zero at
  the clamp; cuts raise the open-shot share of a marked shooter in a scripted
  state; lookahead prefers the swing pass to a closing receiver; clock posture
  burns when leading and hurries when trailing; re-calls happen on a second
  window and draw on the `w<n>` fork; `reactInTurn` is deterministic and
  applies the impose cost; archetype population is mean-zero.
- `tests/league/scouting.test.ts`: the report folds players, markers and
  plays; sample depth follows staff quality; memory seeds the bandit and
  resets each season; the learning coach moves emphasis toward the productive
  play and stays inside the clamp; familiarity scales imprint.
- `tests/gmController.test.ts` and `gmObservationBudget.test.ts`: `plan`
  section and override; compact observations stay under 8 KB.
- Golden regenerated once after Part A (reason in the commit) and once more
  if Parts B or C move the default league stream; `calibrate:match gyre 400`
  passes after each.

## Out of scope

The deliberate-miss Spout-press counter (10.3) and Warden contact baiting
(14), assistant staffs, player morale, and any new law of the sport.
