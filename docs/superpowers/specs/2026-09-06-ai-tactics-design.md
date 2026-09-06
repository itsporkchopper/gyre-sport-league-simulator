# Gyre AI: coaches, front offices and a deeper tactical game (design, 6 Sep 2026)

## What is wrong today

The match engine has a tactics layer but no tactician. `buildCoachProfile`
reads the seven starters and produces a profile; every club with similar
personnel coaches the same way, and nothing persists between matches. Play
selection multiplies a few hard thresholds (240 s left, margin 3) and a
bandit; `anchorEarly` is computed and never read by the engine; `tempo` only
sets the rush lead; the defence never reads which attack play is running; the
between-Turn adjustment moves one formation and three scalars. League fixtures
never switch on the intel or adaptive layers, so CPU clubs play the baseline
AI and the human's `tacticsConfig` is unreachable from the league.

Above the seam every CPU club is the same club. Draft, re-sign, free agency,
trades and cuts all read one club-independent `playerValue` plus "the weakest
starting slot". There is no contend/rebuild window, no horizon (a 34-year-old
and a 21-year-old of equal fit are equal), no scouting quality, no risk
appetite, no loyalty, no coach, and no memory of what the club decided last
year. CPU clubs never make an offer to the human.

## Goal

Give every club two persistent, generated identities, a **coach** who runs
the match and a **front office** that runs the roster, and make every
decision in both layers read situation, identity and horizon instead of a
threshold. Keep every invariant in `CLAUDE.md`: determinism by labelled forks,
a value-only seam, events as the single source of truth, presence-gated
layers, zero dependencies, mean-zero levers against measured centres.

## Design rules for this work

1. **Identity at the centre.** Every new lever is the identity function at the
   population centre or at a neutral identity (lean 0.5, imprint 0). A neutral
   coach reproduces today's profile byte for byte; an absent front office
   reproduces today's league policy. This is what keeps the calibration
   bands where they are and makes the gates provable.
2. **Presence gates on the seam.** `TeamInput.coach` is a new optional,
   value-only key. Absent equals byte-identical baseline (`tests/gates.test.ts`).
3. **Baseline improvements move the golden once.** The engine fixes below
   (dead `anchorEarly`, continuous urgency, counter reads, momentum, closing
   seven by margin, the `play` event) change the stream; the golden is
   regenerated once with the reason in the commit and `calibrate:match` must
   still pass.
4. **RNG-free where the gate test says so.** Valuation, window derivation and
   scouting reads are pure; draws happen only in effects on labelled forks.
5. **Absent keys in a save are the off state.** Old saves load and run the
   old policy until the next offseason mints identities.

## Part A: the match

### A1. Coach identity (`src/tactics/coach.ts`)

```ts
export interface CoachIdentity {
  id: string; name: string;
  /** 0..1 leans; 0.5 is neutral. */
  tempo: number; risk: number; twoPoint: number; press: number; axis: number;
  rotation: number;        // deep rotation (1) vs tight seven (0)
  discipline: number;      // foul avoidance emphasis
  adaptability: number;    // 0..100, replaces the top-three-player mean
  scouting: number;        // 0..1 staff quality; 0.4 reproduces scoutNoise 0.18
  favoured: FormationId;
  playbook: Partial<Record<PlayId, number>>;  // emphasis multipliers, 1 neutral
  imprint: number;         // 0..1 how far identity overrides personnel
}
export const NEUTRAL_COACH: CoachIdentity   // every lean 0.5, imprint 0, playbook {}
export const generateCoach = (rng: Rng, id: string): CoachIdentity
export const imprintCoach = (profile: CoachProfile, coach: CoachIdentity): CoachProfile
```

`imprintCoach` moves each profile field from the personnel value toward the
coach's preferred value by `imprint`: `tempo' = tempo + imprint * (0.2 + 0.65 * coach.tempo - tempo)`
and so on, clamped to the field's existing range; `adaptability` and
`scoutNoise` are replaced outright (`scoutNoise = 0.30 * (1 - scouting)`);
`favoured` wins the formation only when `imprint > 0.5` and the personnel do
not clearly demand another. `imprint = 0` is the identity (gate test). The
seam gains `TeamInput.coach?: CoachInput` where
`CoachInput = { identity: CoachIdentity; scouting?: ScoutingReport }`;
`setup.ts` applies the imprint after `applyTacticsOverride`, so the human
override still wins.

### A2. Situation and play selection (`playSelect.ts`)

`Situation` gains `possessionsLeft` (seconds left over the measured mean
possession length), `unansweredAgainst`, `oppHot` (the opponent's hottest
shooter's hot-hand value) and `ownPlayers`/`oppPlayers` stay. Replace the
threshold table with continuous factors that are 1 at margin 0 with a full
clock:

- **Need**: `need = clamp(-margin / max(1, possessionsLeft), -1, 1)` scaled by
  how little clock is left. Trailing raises `doubleShelf`, `trail`,
  `spoutPress` (win the ball back) and lowers `meet`; leading raises `meet`,
  lowers the two risky attack plays and the press. The old 240 s/3 point
  cliffs disappear inside the curve.
- **Risk posture**: `weight *= exp((risk - 1) * (2 * coach.risk - 1) * RISK_PLAY_GAIN)`,
  identity at risk 0.5.
- **Counter reads**: `MatchIntel` records the opponent's attack play at
  every possession start (`recordOppPlay`, a read of resolved state). A
  `COUNTERS` table (spoutPress beats doubleShelf, axisDefence beats trail,
  edgeShade beats meet and wallAndGo) multiplies the defence's weights by the
  opponent's observed play shares once four possessions are seen.
- **Exploration**: an unsampled play gets a small bonus that grows with
  adaptability so the bandit does not lock onto the first play that scored.
- **Momentum**: `unansweredAgainst >= 4` favours `meet` and suppresses the
  high-risk plays (settle), more so for a disciplined coach.

### A3. The carrier's decision (`select.ts`)

`tempo` becomes a real lever: `hold` EV gains `(0.5 - tempo) * TEMPO_HOLD_EV`
and a shot inside the cone gains `(tempo - 0.5) * TEMPO_EARLY_EV`. Mean-zero at
0.5; the personnel remap centres at about 0.52.

### A4. Movement (`movement.ts`)

`anchorEarly` is wired: while defending, the Anchor's target bearing leads
the projected Spout by `(anchorEarly - 0.6) * ANCHOR_LEAD_DEG` (positive is
downstream) so an early-anchoring team stands where the ball will come out and
a late one lags. Identity at the clamp centre 0.6.

### A5. Substitutions (`roster.ts`)

- `closingSeven` splits into `closingLeading` and `closingTrailing`
  (both optional in `TacticsOverride`; `closingSeven` remains and wins when
  set). In clutch the leading seven is used at a positive margin, the trailing
  seven otherwise. The league passes the depth chart's two closing lineups.
- Matchup term: when the opponent has a hot shelf shooter, the S-slot
  candidate's `shadowing` counts toward slot fit.
- The coach's `rotation` lean sets `subTightness` and the fatigue threshold
  through the imprint; `discipline` sets the foul-trouble strictness
  (one major sits at high discipline, only two at low).

### A6. Between Turns (`adjust.ts`)

The adjustment also reads own points per play and points conceded by defence
set, leans the defence toward the set that concedes least, tightens the
rotation when trailing by five or more entering Turn 3, and lets the coach
change the closing seven policy. Pre-match, `ScoutingReport` (league-level
tendencies: two-point share, press rate, pace, shelf share) is folded into the
noisy attribute read with weight `scouting`.

### A7. Events

New event `{ kind: "play"; side; attack: AttackPlayId; defence: DefencePlayId }`
emitted at every possession start. `foldEvents` derives per-play tallies
(`playsCalled`, `pointsByPlay`) so the box score can show what was called.

## Part B: the league

### B1. Front office (`src/league/frontOffice.ts`)

```ts
export type Window = "contend" | "retool" | "rebuild";
export interface FrontOffice {
  ambition: number; risk: number; youth: number; loyalty: number;
  scouting: number; spend: number;          // all 0..1, 0.5 neutral
  window: Window; windowSince: number;
}
export const generateFrontOffice = (rng: Rng, teamId: string): FrontOffice
export const deriveWindow = (state, teamId): Window     // RNG-free
export const horizonOf = (fo: FrontOffice): number       // contend 1, retool 2, rebuild 4
```

`deriveWindow` reads core strength rank (top-seven value), core age
(starter minutes weighted), last two seasons' finish and cap health, with
hysteresis so a window persists at least two seasons unless the reading is
unambiguous. Persisted on `FranchiseState.frontOffice?` and re-derived in the
`awards` phase (before the draft) so every offseason decision sees it.

### B2. Horizon valuation (`src/league/value.ts`, RNG-free)

`projectedAttrs(player, growthRead, seasonsAhead)` walks the generation age
curve and the growth boost forward; `horizonValue(state, teamId, playerId)`
blends current value with the projection at the club's horizon, reading
`career.growth` shrunk by the club's `scouting` (a weak staff sees less of
the upside). `valueTo` uses horizon value and adds: a youth premium scaled by
`youth` for rebuilders, an age discount for contenders on players past 30,
and the existing need bonus and surplus discount. Rationale strings are
returned alongside so a trade evaluation can say why.

### B3. Draft (`draft.ts`)

`cpuPick` scores `horizonValue + need + scarcity` where scarcity is how few
prospects of the club's need role remain in the class, with noise
`DRAFT_PICK_NOISE_SD * (1.2 - scouting)`. Rebuilders use the four-season
horizon, contenders two.

### B4. Re-signing (`effects/resign.ts`)

A CPU club keeps a player when he is in its rotation (top nine by fit), his
age suits the window (a rebuilder does not pay a 31-year-old above the
minimum; a contender keeps its core), the ask is within
`horizonValue`-derived willingness times `(1 + 0.3 * loyalty)`, and the
next season's committed payroll plus the ask clears the cap unless he is a
contender's top-three player (ceiling rule unchanged). Years come from the
window and age.

### B5. Free agency (`freeAgency.ts`)

Bids: willingness is the ask times the need premium, times `spend`, times a
window fit (a rebuilder bids only on players 27 and under, a contender pays
up for a starter at its weakest slot); years follow window and age. A player
chooses by money, strength pull, **opportunity** (would he start) and his
noise. Rebuilders with cap space also sign young minimum deals over old ones
in the finalize step.

### B6. Trades (`trades.ts`)

Each CPU club has a posture from its window and the calendar: buyers
(contend, before the deadline) shop for an upgrade at need giving surplus or
youth, and try 2-for-1 consolidation; sellers (rebuild) offer players 29+
for younger value or picks-in-lieu (a younger surplus player). Acceptance
uses `valueTo` with horizon so both sides can clear the margin with
different clocks. CPU clubs also make **offers to the human club**
(`state.tradeOffers`, expiring after `TRADE_OFFER_TTL` matchdays), answered
by a new `respondTradeOffer` action; the evaluation includes each side's
rationale.

**Draft picks become assets.** `TradeProposal` gains optional `givePicks` and
`receivePicks` (`{ season, round }`, the original club implied by the giver's
ownership). `state.pickOwnership` maps `season:round:originalTeam` to the
owner; `buildDraftSlots` assigns each slot to its owner. A pick is valued by
the original club's projected finish (strength rank) and the round, so a
rebuilder sells veterans for a contender's late first and a contender pays
with its own future picks. The human's `proposeTrade` accepts the same
fields.

**Housekeeping found in the survey**: the trade-surplus fit floor (a literal
55) moves to `constants.ts`; `valueTo` and `surplusOf` guard the sub-seven
roster before building a depth chart; the human club's autopilot uses the
same CPU policy for re-signing, free agency and roster repair as every other
club (today it skips free agency and applies a noiseless threshold).

### B7. Coaches in the league (`src/league/coaches.ts`, `effects/awards.ts`)

`state.coaches: Record<string, CoachIdentity & { teamId?: string; hired: number; seasons: {season, wins, expected}[] }>`
and `FranchiseState.coachId`. Every club gets one at creation. After the
playoffs a coach is judged on wins against expectation (from strength rank),
with patience from `ambition`; two clear underperformances end the job. A
CPU club hires the best-fitting candidate from a generated pool of four; the
human club sees the pool and may `hireCoach` in the offseason or preseason
(never forced, never pended). News covers every hiring and dismissal.

### B8. Match preparation (`request.ts`)

For every side the request now carries `coach: { identity, scouting }` and
`tacticsConfig: { intel, adaptive, nightForm }` (switchable off by
`LeagueConfig.matchIntelligence = false`), `closingLeading`/`closingTrailing`
from the depth chart when the human has not pinned a closing seven. The
scouting report is folded from the opponent's last six box scores.

### B9. Observation and actions (`control/*`)

- `ObsYou.coach`, `ObsYou.frontOffice` (window, posture words), and the same
  for `observe({ teamId })` of another club as a read.
- New sections: `offers` (CPU trade offers to the human) and `coaches`
  (candidate pool while hiring is legal).
- New actions: `hireCoach { coachId }`, `respondTradeOffer { offerId, accept }`.
- `evalTrade` returns `rationale: { from: string[]; to: string[] }`.
- `BoxScoreView.plays` when events were retained.

## Testing

- `src/tactics/coach.test.ts`: generation determinism; neutral imprint is
  the identity; imprint moves fields monotonically inside clamps.
- `tests/gates.test.ts`: request with `coach: NEUTRAL_COACH` equals no coach.
- `src/tactics/tactics.test.ts`: need curve monotone; counters raise the
  right set; momentum settles; tempo lever mean-zero.
- `tests/league/frontOffice.test.ts`: window derivation on constructed
  states; horizon value grows with growth for rebuilders and not for
  contenders; re-sign, draft and FA decisions differ by window; coach
  dismissal after two bad seasons; trade offers arrive and can be answered.
- `tests/league/determinism.test.ts` and `gmController` still pass; the
  controller test's scripted policy learns nothing new (no new pending).
- Golden regenerated once; `calibrate:match gyre 400` passes.

## Out of scope

Coach contracts and salaries, assistant staffs, owner finances, player
personalities and morale, and any new law of the sport.
