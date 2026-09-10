I now have everything needed: the full TDD, both reference seams, the telemetry/pure-observation pattern, the Rng, the band harness, the replay/fingerprint utilities, the calibration runners, the shard helper, the test suites, and the sibling repos' package/tsconfig/CLAUDE.md conventions. Below is the complete infrastructure design.

---

# Gyre Match Engine — Infrastructure Design (seam, events, stats, renderer, RNG, calibration, tests, scaffolding)

## 0. Principles (the ones every file below is built on)

1. **One frozen, value-only seam.** `src/engine/types.ts` is plain JSON data: no classes, no methods, no `Rng` in the request. Every consumer (demo, calibration, a future league layer) is handed a `MatchEngine` and never names a concrete engine (mma-sim SPEC invariant 7; basketball `GameEngine`).
2. **The event stream is the single source of truth.** The engine's only observational output is `MatchEvent[]`. `MatchStats` is produced by `foldEvents(events)` — the engine calls the same fold on its own stream, so a re-fold of `result.events` deep-equals `result.stats` *by construction*, not by parallel bookkeeping. Continuous quantities (seconds played, distance, Warden orbit degrees) reach the stream through per-Turn snapshot events, so the fold is complete.
3. **Observation never draws.** Events, telemetry, and the renderer read already-resolved state. A match run with telemetry on, or with events dropped, is bit-identical to one without (mma `telemetry.ts` discipline, asserted in tests).
4. **Presence-gated layers.** Every optional input (`traits`, `tactics`, `ruleset`, `injury`) is an optional key; absent means byte-identical to the baseline. No `enabled: false` — a missing key is the off state (mma invariant 8).
5. **Determinism via labelled non-consuming forks.** `Rng.ts` copied verbatim; every stochastic function takes `rng` as its first argument; `Math.random`, `Date.now`, `new Date` are forbidden in `src/`.
6. **Bands are the acceptance contract.** `src/calibrate/targets.ts` is the only place a number from TDD §9.1/§14 lives; tests, the runner, and the README all read from it.

---

## 1. File layout

```
gyre-sport-league-simulator/
├── package.json  tsconfig.json  vitest.config.ts  .gitignore  README.md  CLAUDE.md
├── docs/
│   ├── gyre-technical-design-document.html          (existing; untouched)
│   └── design/
│       ├── 01-infrastructure.md                    (this document)
│       ├── 02-engine.md                            (other agent: positional loop)
│       └── 03-attributes.md                        (other agent: composites)
├── src/
│   ├── index.ts                    barrel of the public surface                    ~40   RNG-free
│   ├── rng/
│   │   ├── Rng.ts                  verbatim copy of mma-sim Rng.ts (seed default "gyre") ~280
│   │   ├── labels.ts               fork-label constants + builders                    ~40   RNG-free
│   │   └── Rng.test.ts             determinism / fork / state round-trip              ~80
│   ├── geometry/                   pure trig over TDD §3, §4, §8 — ALL RNG-free
│   │   ├── constants.ts            radii, rotation, window/throat dims (§3.1, §4.1)   ~60
│   │   ├── angles.ts               wrapDeg, signedDelta, clockPosition, bearing        ~80
│   │   ├── cone.ts                 projectedWidth(α), acceptanceHalfAngle, isOpen(§8.1) ~90
│   │   ├── window.ts               heading(t, dir), openInterval(bearing) (§8.2, Fig 9.1) ~80
│   │   ├── lead.ts                 flightTime, requiredLead (§8.3)                    ~40
│   │   ├── zones.ts                zoneOf(r): collar|ring|cinder|field|verge (§3.1)   ~40
│   │   └── *.test.ts               co-located table tests                             ~200
│   ├── engine/
│   │   ├── types.ts                THE FROZEN SEAM (§3 of this doc)                   ~350  RNG-free
│   │   ├── ruleset.ts              GyreRuleset -> ResolvedRuleset (defaults, variant guard) ~120 RNG-free
│   │   ├── events.ts               MatchEvent union + EventEmitter (pure observation)  ~420  RNG-free
│   │   ├── telemetry.ts            MatchTelemetry + newTelemetry() + observe hooks     ~260  RNG-free
│   │   ├── engine.ts               `gyreEngine: MatchEngine` wrapper over positional/  ~80
│   │   └── positional/**           (other agent) the continuous action loop
│   ├── rules/                      (other agent designs internals; the CONTRACT is here)
│   │   └── rulings.ts              pure ruling functions the scenario tests target     RNG-free
│   ├── stats/
│   │   ├── types.ts                PlayerStatLine / TeamStatLine / MatchStats          ~180  RNG-free
│   │   ├── fold.ts                 foldEvents(events, ctx) -> MatchStats                ~380  RNG-free
│   │   ├── derived.ts              PPR, cone conversion, edge ratio, ... (§12.2)        ~120  RNG-free
│   │   ├── invariants.ts           checkConservation(result) -> string[] violations     ~160  RNG-free
│   │   ├── bins.ts                 radiusBin(0.5 m), offsetBin(5°) (§12.1)              ~30   RNG-free
│   │   └── fold.test.ts            fold on hand-built event fixtures                    ~200
│   ├── pbp/
│   │   ├── render.ts               renderPlayByPlay(events, opts) -> string[]           ~600  RNG-free
│   │   ├── phrases.ts              phrase banks per event kind                          ~350  RNG-free
│   │   ├── labels.ts               clock-position words, role labels, zone words        ~120  RNG-free
│   │   ├── format.ts               line prefix, clock M:SS, score column                ~60   RNG-free
│   │   ├── summary.ts              renderBoxScore / renderMatchSummary                  ~220  RNG-free
│   │   └── render.test.ts          determinism, mode subset, template coverage          ~150
│   ├── replay/
│   │   ├── replay.ts               captureReplay / replayMatch                          ~60   RNG-free
│   │   └── fingerprint.ts          fnv1a, stableStringify, fingerprintMatch             ~90   RNG-free
│   ├── player/                     (other agent) raw attrs, composites seam, traits
│   ├── generator/                  (other agent) generateTeam(rng, opts), generatePlayer
│   ├── calibrate/
│   │   ├── targets.ts              Band primitives + GYRE_TARGETS (§9.1, §14)           ~220  RNG-free
│   │   ├── sample.ts               MatchSample (per-match record) + sampleOf(result, tel) ~140 RNG-free
│   │   ├── collect.ts              collectMatches(seed, n, engine, shard?) -> MatchSample[] ~120
│   │   ├── measure.ts              samples -> BandResult[] (pure)                       ~200  RNG-free
│   │   ├── runMatch.ts             CLI: calibrate:match                                 ~60
│   │   ├── parallel.ts             shard helper (copied from mma-sim)                   ~130
│   │   ├── shardWorker.ts          worker entry                                         ~40
│   │   ├── probeAttributes.ts      CLI: probe:attributes (paired arms)                  ~320
│   │   ├── probeFingerprint.ts     CLI: probe:fingerprint                               ~60
│   │   ├── probePhysics.ts         CLI: probe:physics (resolver vs estimator grid)       ~190
│   │   └── stats.ts                mean, sd, pairedT, pearson (pure)                    ~80   RNG-free
│   └── demo/
│       └── match.ts                CLI: demo:match                                      ~180
└── tests/
    ├── seam.test.ts  determinism.test.ts  gates.test.ts  scenarios.test.ts
    ├── conservation.test.ts  calibration.test.ts  golden.test.ts  termination.test.ts
    └── fixtures/scenarios.ts  fixtures/teams.ts
```

RNG-free modules (must never import `Rng` except as a `type`): `geometry/*`, `engine/types.ts`, `engine/ruleset.ts`, `engine/events.ts`, `engine/telemetry.ts`, `rules/rulings.ts`, `stats/*`, `pbp/*`, `replay/*`, `calibrate/{targets,sample,measure,stats}.ts`. A grep-based test (`tests/gates.test.ts`) asserts none of these files contain `new Rng(` or `.next(`/`.chance(`.

---

## 2. Frozen seam: `src/engine/types.ts`

```ts
/**
 * The FROZEN engine seam. Value-only: plain JSON, no classes, no methods, no Rng.
 * The orchestrator forks `rng.fork("match:" + matchId)` and passes it in.
 * Every optional key is PRESENCE-GATED: absent == byte-identical baseline.
 */
import type { RngState } from "../rng/Rng";
import type { GyreComposites } from "../player/composites";   // ~14 keys, by value
import type { PlayerTraits } from "../player/traits";

export type Side = "home" | "away";
export type PlayerId = string;
export type TeamId = string;
export type RotationDirection = "cw" | "ccw";                 // §7.1.2
/** 1-3 regulation Turns, 4 = Sudden Turn (§7.1.4), 5 = Still Shot shootout. */
export type TurnNumber = 1 | 2 | 3 | 4 | 5;
/** Emergent roles, §10.1. Never a law; a lineup hint + a renderer label. */
export type Role = "warden" | "pivot" | "shelf" | "anchor" | "runner";
export type Zone = "collar" | "ring" | "cinder" | "field" | "verge";   // §3.1

export interface PlayerInput {
	playerId: PlayerId;
	name: string;
	number?: number;
	composites: GyreComposites;      // by value; the ONLY sim input (three-tier pipeline)
	traits?: PlayerTraits;           // presence-gated additive layer
}

export interface Lineup {
	/** Exactly seven starters; the first entry wearing the bands (§6, §7.5.2). */
	starters: PlayerId[];
	bench: PlayerId[];               // 0..5 (§6)
	warden: PlayerId;                // must be in starters
	roles?: Partial<Record<PlayerId, Role>>;   // hints for the AI + renderer; absent => inferred
}

export interface TacticsOverride {
	/** §10.3 play preferences, 0..1 weights. Absent key == team default derived from composites. */
	meet?: number; trail?: number; doubleShelf?: number; wallAndGo?: number;
	spoutPress?: number;             // §10.3 "Spout press"
	bandSwitchesPerTurn?: number;    // §10.3 "Band switch"; §14 mandates >=1 if orbit load > 15
	aggression?: number;             // foul propensity dial
}

export interface TeamInput {
	teamId: TeamId;
	name: string;
	abbrev?: string;
	roster: PlayerInput[];           // 7..12
	lineup: Lineup;
	tactics?: TacticsOverride;
}

/** §13 variants are a FUTURE-PROOFING tag; Rev 1.0 engine implements "base" only and throws on others. */
export type RulesVariant = "base" | "street" | "fast" | "twoWindow";

/** Every field optional; `resolveRuleset` fills TDD Rev 1.0 defaults. */
export interface GyreRuleset {
	variant?: RulesVariant;
	rotationRpm?: number;            // §4.1  1.0   (§14: try 1.25; §13.2 Fast Gyre 1.5; range 0.05-10)
	throatDepthM?: number;           // §4.1  0.30  (§14: 0.25 / 0.35)
	windowWidthM?: number;           // §4.1  0.45
	ballDiameterM?: number;          // §5    0.18
	pitchRadiusM?: number;           // §3.1  18.0
	cinderRadiusM?: number;          // §3.1  8.0   (§14: 9.0)
	ringRadiusM?: number;            // §3.1  3.0
	collarRadiusM?: number;          // §3.1  1.5
	cinderOccupancy?: number;        // §7.6.3  3   (§14: 4)
	turnSeconds?: number;            // §7.1.1  900
	turns?: number;                  // §7.1.1  3
	suddenTurnMaxSeconds?: number;   // §7.1.4  600
	possessionSeconds?: number;      // §7.3.3  4   (§14: 3)
	possessionSteps?: number;        // §7.3.3  4
	exclusionSeconds?: number;       // §7.8    120
	spoutSpeedMps?: number;          // §4.1    1.5 (§14: 2.5)
	spoutElevationDeg?: number;      // §4.1    0   (a roll; above 0 the ejection is launched)
	gravityMps2?: number;            // —       9.81 (MOON_GRAVITY = 1.62)
	outsidePoints?: number;          // §7.4.2  2   (§14: 3:2)
	insidePoints?: number;           // §7.4.2  1
	transitSeconds?: number;         // §4.1    1.5 (1.2–1.8)
}
```

`rotationRpm` is the one pre-existing knob that is now validated: it scales
`rotationDegPerSec`, and `timeUntilOpen`/`timeUntilClose` divide by that rate, so
a zero returns `Infinity` for a closed bearing and `NaN` for an open one and the
NaN reaches every shot and pass EV. §14.1 does fix the drum, but only for
half-Keep shooting drills — never for a match — so `resolveRuleset` now rejects
anything outside `ROTATION_RPM_MIN..MAX` (0.05–10) instead of accepting it
silently. Both edges of that band were played out and terminate in regulation
with finite scores; the band is guard rails, not a rule.

**Physics settings.** `spoutElevationDeg` and `gravityMps2` are not TDD numbers — the sport is specified
on Earth with a ball that rolls out of the Keep — which is why they are settings
rather than laws, and why both default to the specified sport and gate on
absence: an unset `gravityMps2` and an unset `spoutElevationDeg` reproduce the
frozen golden fingerprint exactly.

`gravityMps2` is the one gravity the whole engine reads. It reaches the ball's
parabola, every launch solution, the ballistic estimator behind shot and pass
value, the bounce, and the athlete's leap. `leapArc` scales the *peak*, not the
take-off: what an athlete owns is the speed he leaves the floor at, so the Earth
peak fixes `v0 = sqrt(2·g₀·h₀)` once and every other gravity gets the height that
take-off actually buys — six times as high and six times as long on the moon.
Run speed, mass and rolling deceleration stay Earth-side: those are muscle and
friction, not gravity. `BALL_GRAVITY` and `LEAP_GRAVITY` remain as the defaults
the physics helpers fall back to, which is what lets their unit tests go on
omitting the argument.

`spoutElevationDeg` angles the Spout's exit line; with the existing
`spoutSpeedMps` it is the whole ejection velocity — a speed along an exit line. At 0 the ejection is TDD 4.1's
ground-level roll, a ground ball from the instant it clears the lip. Above 0 the
same exit speed is split into a horizontal and a vertical component and the ball
is launched — live in the air the whole way out, gettable off a leap, off the
bounce, or on the roll it settles into. The Spout travels with the ball through
every one of those states as `SpoutBall { afterScoreBy, lipT }`, carried on the
loose flight resolution and on the ground ball's `lipT`, so a collection out of
the air is the same sporting event as one off the floor: one `collectSpout` emits
the `spout` event, the arrival gap from the lip, the `spout_lost` turnover, and
the opponent's press intel. Without that the flight would have landed as
`fromSpout: null` and quietly cost all four.

```ts
export interface MatchOptions {
	/** Attach `events` to the result (default true). Never changes the simulation. */
	events?: boolean;
}

export interface MatchRequest {
	matchId: string;
	home: TeamInput;
	away: TeamInput;
	ruleset?: GyreRuleset;
	venue?: { venueId?: string; name?: string };   // display only; never read by the sim
	options?: MatchOptions;
}

export type OutcomeMethod = "regulation" | "suddenTurn" | "shootout";   // §7.1.4

export interface TurnScore {
	turn: TurnNumber;
	direction: RotationDirection;
	home: number;
	away: number;
	/** Running-clock seconds actually played in this Turn (900, <=600 for Sudden Turn, 0 for shootout). */
	seconds: number;
}

export interface MatchResult {
	matchId: string;
	engine: string;                  // MatchEngine.name
	engineVersion: string;           // bump when the stream semantics change => golden regen
	home: TeamStatLine;              // from ../stats/types
	away: TeamStatLine;
	players: PlayerStatLine[];       // both teams, roster order
	score: { home: number; away: number };
	byTurn: TurnScore[];
	winner: Side;                    // shootout sudden death guarantees a winner (§7.1.4)
	method: OutcomeMethod;
	/** Total running-clock seconds simulated (2700 for a regulation finish). */
	durationSec: number;
	events?: MatchEvent[];           // omitted when options.events === false
	replay: { rngState: RngState };  // the state the engine RECEIVED (captured before the first draw)
}

export interface MatchEngine {
	readonly name: string;
	simulate(request: MatchRequest, rng: Rng): MatchResult;
	/** Optional/additive: same result BYTE-IDENTICAL plus the pure-observation telemetry. */
	simulateDetailed?(request: MatchRequest, rng: Rng): { result: MatchResult; telemetry: MatchTelemetry };
}
```

Conventions locked here:

- `Side` (`"home"|"away"`) is the team reference on every event and stat line; `teamId` appears only on `TeamStatLine` and the request header. This keeps events small and the renderer name-lookup trivial (mirrors mma's `"red"|"blue"`).
- Players are always `PlayerId` strings, never objects.
- `ruleset` absent is *not* `{}` — `resolveRuleset(undefined)` and `resolveRuleset({})` must both return the identical `ResolvedRuleset` and the engine must be byte-identical between them (gate test). Non-`"base"` variants throw `GyreVariantNotImplemented` at `resolveRuleset` time, so no partial variant behaviour can ever leak.
- `replay.rngState` is `rng.getState()` captured as the first statement of `simulate` (before any draw), which is exactly what `replayMatch` feeds `Rng.fromState`.

---

## 3. Event stream: `src/engine/events.ts`

### 3.1 Field conventions

Every event carries the same header:

```ts
export interface EventBase {
	/** Cumulative RUNNING-CLOCK seconds since the first Spin, monotone non-decreasing.
	 *  Turn n starts at (n-1)*turnSeconds; stoppage events share the t at which the clock stopped. */
	t: number;
	turn: TurnNumber;
	/** Seconds remaining in the Turn (0 during the shootout). */
	clock: number;
	/** Window heading, degrees clockwise from the venue's 12 o'clock, [0,360) (§2 Glossary). */
	heading: number;
	/** Score AFTER this event. */
	score: [home: number, away: number];
}
```

- Numbers on events are rounded at emit time (`t`, `clock` to 0.01 s; `heading`, `offsetDeg` to 0.1°; `radiusM` to 0.01 m) so the stream is JSON-stable and fingerprints don't depend on float printing.
- Discriminator is `kind` (camelCase string literal). TDD 12.1 names map: SCORE→`score`, SHOT→`shot`, SPOUT→`spout`, TURNOVER→`turnover`, FOUL→`foul`, BAND→`band`, SUB→`sub`.
- Optional fields are presence-gated: never `null`, never `false` where absence means the same thing (`deflected?: true`, not `deflected: boolean` — exception: the 12.1 booleans `kicked`, `deflected`, `contested`, `inCone` are always present as booleans because the scorer's table records them for every row).
- `shot` and `score` follow the TDD's own split: a `score` event *is* a successful attempt (it carries every SHOT field), a `shot` event is an *unsuccessful* attempt carrying `outcome`. There is never a `shot` and a `score` for the same throw. Attempts = `count(shot) + count(score)`.
- Angular convention: `offsetDeg = signedDelta(shooterBearing, heading)` normalised so **positive = leading edge** (downstream in the current rotation direction), negative = trailing. In a CCW Turn the raw sign is flipped at emit time. This makes §12.2 "edge ratio" a sign test and is what the renderer means by "shooting early into the cone" (§8.3).
- `radiusBin` (0.5 m floor) and `offsetBin` (nearest 5°, signed) are the 12.1 fields; `radiusM` and `offsetDeg` are the exact values for calibration. Both are on the event.

### 3.2 The union

```ts
export type ShotOutcome = "miss_wide" | "miss_short" | "blocked_warden" | "blocked_other" | "rim";   // §12.1
export type TurnoverCause = "intercept" | "strip" | "steps" | "seconds" | "double_release" | "coping_out" | "spout_lost"; // §12.1
export type FoulClass = "minor" | "major";                                                            // §7.8
export type FoulType = "steps" | "seconds" | "doubleRelease" | "footLift" | "crowding" | "holding" | "pushing"
	| "wardenContact" | "plugging" | "deadBallInterference" | "highContact" | "dissent" | "simulation"; // §7.8 table
export type Sanction = "freePass" | "stillShot" | "stillShotExclusion" | "dismissal";                  // §7.8, §7.9
export type ClockStopReason = "majorFoul" | "injury" | "copingOut" | "apparatus";                      // §7.1.1
export type StillShotContext = "major" | "shootout";                                                   // §7.9.4, §7.1.4

/** Fields shared by `shot` and `score` (TDD 12.1 SCORE row). */
interface AttemptFields {
	side: Side;
	player: PlayerId;
	/** Nominal value by release position (§7.4.2): outsidePoints or insidePoints. */
	value: 1 | 2 | number;
	radiusM: number;     radiusBin: number;           // 0.5 m bins
	offsetDeg: number;   offsetBin: number;           // signed 5° bins, + = leading edge
	inCone: boolean;                                  // |offsetDeg| <= practical half-angle (30°, §8.1)
	kicked: boolean;                                  // §7.3.2
	assist?: PlayerId;                                // last teammate pass within 2 s, optional
	wall?: true;                                      // shot came off a coping rebound feed (§7.3.7)
}

export type MatchEvent = EventBase & (
	| { kind: "turnStart"; turn: TurnNumber; direction: RotationDirection; durationSec: number }
	| { kind: "turnEnd"; lines: Record<PlayerId, TurnLine> }                                   // continuous snapshot, see 3.3
	| { kind: "spin"; spoutHeading: number; contested?: true }                                 // §7.2, §7.9.2/9.3
	| { kind: "spout"; side: Side; player: PlayerId; contested: boolean; secondsLipToFirstTouch: number;
	    afterScoreBy: Side }                                                                    // §12.1 SPOUT
	| { kind: "pass"; side: Side; from: PlayerId; to: PlayerId; distanceM: number; complete: boolean }
	| { kind: "wallPass"; side: Side; from: PlayerId; to: PlayerId; distanceM: number; complete: boolean; copingBearing: number } // §10.3 Wall and go
	| { kind: "catch"; side: Side; player: PlayerId; radiusM: number; bearing: number; loose?: true }   // loose = ground ball §7.3.6
	| { kind: "drop"; side: Side; player: PlayerId }
	| { kind: "release"; side: Side; player: PlayerId }                                        // §7.3.4 the one roll/bounce
	| { kind: "recover"; side: Side; player: PlayerId }                                        // §7.3.4 counts restart
	| { kind: "carry"; side: Side; player: PlayerId; steps: number; seconds: number; fromRadiusM: number; toRadiusM: number }
	| ({ kind: "shot"; outcome: ShotOutcome; blocker?: PlayerId } & AttemptFields)
	| ({ kind: "score"; points: number; headingAtEntry: number; deflected: boolean; tipped?: true } & AttemptFields) // §7.4.3/4.4; B.1 vs B.2
	| { kind: "turnover"; side: Side; player: PlayerId; cause: TurnoverCause; by?: PlayerId }  // §12.1 TURNOVER; `by` for intercept/strip
	| { kind: "foul"; side: Side; offender: PlayerId; victim?: PlayerId; class: FoulClass; type: FoulType;
	    inCone: boolean; sanction: Sanction; advantage?: true }                                 // §12.1 FOUL; §7.8.2
	| { kind: "advantage"; side: Side; lapsed?: true }                                         // §7.8.2 (4 s or change of hands)
	| { kind: "freePass"; side: Side; taker: PlayerId; radiusM: number; bearing: number }      // §7.9.1
	| { kind: "stillShot"; side: Side; shooter: PlayerId; made: boolean; context: StillShotContext; bearing: number } // §7.9.4
	| { kind: "spoutRestart"; contested: boolean }                                             // §7.9.2/9.3
	| { kind: "clockStop"; reason: ClockStopReason }
	| { kind: "clockStart" }
	| { kind: "band"; side: Side; outgoing: PlayerId; incoming: PlayerId }                     // §12.1 BAND, §7.5.3
	| { kind: "sub"; side: Side; out: PlayerId; in: PlayerId }                                 // §12.1 SUB, §7.10
	| { kind: "exclusionStart"; side: Side; player: PlayerId; untilT: number }                 // §7.8 two minutes
	| { kind: "exclusionEnd"; side: Side; player: PlayerId }
	| { kind: "dismissal"; side: Side; player: PlayerId }                                      // §7.8.1
	| { kind: "injury"; side: Side; player: PlayerId; severity: "knock" | "out" }              // placeholder; gated layer
	| { kind: "matchEnd"; winner: Side; method: OutcomeMethod }
);
export type MatchEventKind = MatchEvent["kind"];   // 30 kinds
```

### 3.3 The per-Turn continuous snapshot

Seconds played, distance, Warden orbit degrees and zone-seconds are integrals of the continuous loop, not discrete beats. To keep `foldEvents` the single source of truth, `turnEnd` carries them:

```ts
export interface TurnLine {
	secondsPlayed: number;       // running-clock seconds on the pitch this Turn
	secondsAsWarden: number;     // inside the Ring wearing the bands (§7.5.1)
	distanceM: number;
	wardenOrbitDeg: number;      // |Δbearing| summed while Warden (§12.2 orbit load)
	zoneSec: Record<Zone, number>;
	/** Shots faced by this player as Warden while ON AXIS (|bearing − heading| <= 15°): the §12.2 block-rate denominator. */
	wardenOnAxisShotsFaced: number;
	wardenOnAxisBlocks: number;
}
```

`turnEnd.lines` includes every rostered player (zeros for the unused bench) so the fold never has to special-case absence. This is the equivalent of mma's `cond` snapshot on `roundEnd` — pure observation off already-integrated state.

### 3.4 Emitter

```ts
export interface EventSink {
	readonly events: MatchEvent[];
	/** Cursor the loop updates before each emit; the emitter stamps the header. */
	t: number; turn: TurnNumber; clock: number; heading: number; score: [number, number];
	emit(e: DistributiveOmit<MatchEvent, keyof EventBase>): void;
}
export const createEventSink = (): EventSink => ...   // rounds header numbers; pushes; NO rng
```

The engine always emits (the fold needs it); `options.events === false` only drops the array from the result after folding. There is no "disabled" mode, which is how basketball's `pbp.enabled` bug class (stats computed differently with PBP off) is avoided.

---

## 4. Telemetry: `src/engine/telemetry.ts` (pure observation, calibration channel)

```ts
export interface PossessionTrace {
	side: Side; startT: number; endT: number; turn: TurnNumber;
	startHeading: number;
	/** Degrees the Window swept during the possession / 360 — the §9.2/§12.2 unit of Gyre time. */
	revolutions: number;
	endedBy: "score" | "turnover" | "foul" | "turnEnd";
	shots: number; passes: number;
	/** Seconds during which the ball carrier was inside the practical cone (§8.1). */
	carrierOpenSec: number;
}

export interface SideTelemetry {
	zoneSec: Record<Zone, number>;             // summed over the 7 on-pitch players
	coneOpenSec: number;                       // any attacker of this side inside ±30° while in possession
	wardenOnAxisSec: number;                   // own Warden within 15° of heading
	wardenOrbitDegByTurn: number[];            // index = turn-1
	ringOccupancySec: number;                  // sanity: must ~= secondsAsWarden sum
	cinderOverOccupancySec: number;            // §11.3 "passing through" grace window; should be tiny
	possessionSec: number;
	spoutArrivalGapSec: number[];              // own-anchor arrival − ball-at-lip, per own score (§14 Spout speed)
}

export interface MatchTelemetry {
	ticks: number; meanDtSec: number; maxDtSec: number;
	runningSec: number; stoppedSec: number;
	home: SideTelemetry; away: SideTelemetry;
	possessions: PossessionTrace[];
	shotDistancesM: number[]; passDistancesM: number[];
	ballOverCoping: number;                    // §14 coping height
	wallPassAttempts: number; wallPassComplete: number;
	stillShots: { attempts: number; made: number };
	headingLog?: { t: number; heading: number }[];   // optional; 1 Hz; for the orbit-load derivation §12.2
}
export const newTelemetry = (): MatchTelemetry => ...;
export const bump = (rec: Record<string, number>, key: string, by = 1): void => ...;
```

Contract with the engine agent: the loop calls `observe(tel, state, dt)` once per tick **after** all RNG draws for that tick; `observe` is a function of `(telemetry, readonly state, dt)` and returns void. `simulate` passes `undefined` for telemetry and `simulateDetailed` passes `newTelemetry()`; the gate test asserts the two `MatchResult`s deep-equal.

---

## 5. Statistics: `src/stats/`

### 5.1 Lines

```ts
export interface PlayerStatLine {
	playerId: PlayerId; side: Side; started: boolean;
	secondsPlayed: number; minutes: number; secondsAsWarden: number; distanceM: number;
	points: number;
	scores: number; scores1: number; scores2: number;   // scores2 = value-2 makes (points === scores1 + 2*scores2 for base ruleset)
	shots: number; shots1: number; shots2: number;      // attempts incl. makes, by nominal value
	shotsInCone: number; scoresInCone: number;
	shotsLeading: number; shotsTrailing: number;        // by sign of offsetDeg (0 counts as leading)
	missesBy: Record<ShotOutcome, number>;
	kickedScores: number; deflectedScores: number;      // the §7.4.4 one-pointers credited to this player
	stillShotAttempts: number; stillShotMade: number;
	assists: number;
	passes: number; passesComplete: number; wallPasses: number; wallPassesComplete: number;
	turnovers: number; turnoversBy: Record<TurnoverCause, number>;
	fouls: number; foulsMinor: number; foulsMajor: number; foulsInCone: number; foulsBy: Record<FoulType, number>;
	blocks: number; blocksAsWarden: number; intercepts: number; strips: number;
	spoutsCollected: number; spoutsCollectedOwn: number; spoutsCollectedOpp: number;
	bandsIn: number; bandsOut: number;
	wardenOrbitDeg: number; wardenOnAxisShotsFaced: number; wardenOnAxisBlocks: number;
	exclusions: number; dismissed: boolean;
	zoneSec: Record<Zone, number>;
	plusMinus: number;
}

export interface TeamStatLine {
	side: Side; teamId: TeamId;
	points: number; pointsByTurn: number[];
	scores: number; scores1: number; scores2: number;
	shots: number; shots1: number; shots2: number; shotsInCone: number; scoresInCone: number;
	shotsLeading: number; shotsTrailing: number; missesBy: Record<ShotOutcome, number>;
	kickedScores: number; deflectedScores: number; stillShotAttempts: number; stillShotMade: number;
	assists: number; passes: number; passesComplete: number; wallPasses: number; wallPassesComplete: number;
	turnovers: number; turnoversBy: Record<TurnoverCause, number>;
	fouls: number; foulsMinor: number; foulsMajor: number; foulsInCone: number; foulsBy: Record<FoulType, number>;
	blocks: number; blocksAsWarden: number; intercepts: number; strips: number;
	ownScores: number; ownSpoutsCollected: number; oppScores: number; oppSpoutsCollected: number;
	spoutsCollected: number; spoutsContested: number; spoutLipToTouchSec: number;   // sum; mean = /spoutsCollected
	possessions: number; possessionSec: number; possessionRevolutions: number;
	wardenOrbitDegByTurn: number[]; wardenOnAxisShotsFaced: number; wardenOnAxisBlocks: number;
	bandSwitches: number; subs: number; exclusions: number; dismissals: number;
	ballsOverCoping: number;
	biggestLead: number; leadChanges: number;
}

export interface MatchStats { home: TeamStatLine; away: TeamStatLine; players: PlayerStatLine[] }
```

`possessionRevolutions` and `possessions` are derived inside the fold from the event sequence: a possession opens at `spout`/`catch(loose)`/`freePass`/intercept-turnover and closes at `score`/`turnover`/`foul` against/`turnEnd`; revolutions = `sweptDeg(startHeading, endHeading, direction, elapsed) / 360` where the fold knows the direction from `turnStart` and elapsed from `t`. That is exact because heading is linear in running-clock time (§4.1) — no telemetry needed.

### 5.2 Fold

```ts
export interface FoldContext {
	home: { teamId: TeamId; roster: PlayerId[]; starters: PlayerId[] };
	away: { teamId: TeamId; roster: PlayerId[]; starters: PlayerId[] };
	ruleset: ResolvedRuleset;          // for outsidePoints/insidePoints and turnSeconds
}
export const foldContextOf = (request: MatchRequest): FoldContext => ...;
export const foldEvents = (events: readonly MatchEvent[], ctx: FoldContext): MatchStats => ...;
```

Rules of the fold (each a `case` on `kind`):

| kind | effect |
|---|---|
| `score` | player/team `points += points`, `scores++`, `scores1/2` by `value` (**not** `points`: a B.2 deflected two becomes `scores2`? No — by *points awarded*: `points===insidePoints ? scores1++ : scores2++`), `shots++`, `shots1/2` by `value`, inCone/leading/trailing, `kicked`/`deflected` counters, `assist` → assister `assists++`, `ownScores++` for side, `oppScores++` for the other |
| `shot` | `shots++`, `shots1/2` by `value`, inCone/leading/trailing, `missesBy[outcome]++`; `blocker` gets `blocks++` and `blocksAsWarden++` when outcome is `blocked_warden` |
| `spout` | collector `spoutsCollected++`, `spoutsCollectedOwn/Opp` by `afterScoreBy === side`; team `ownSpoutsCollected`/`oppSpoutsCollected`, `spoutsContested`, `spoutLipToTouchSec` |
| `turnover` | loser `turnovers++`, `turnoversBy[cause]++`; `by` gets `intercepts++` / `strips++`; `coping_out` → team `ballsOverCoping++` |
| `foul` | offender counters; `class`, `inCone`, `type`; `sanction` ∈ {stillShotExclusion, dismissal} → `exclusions++`; `dismissal` sets `dismissed` |
| `stillShot` | shooter `stillShotAttempts++`, `made` → `stillShotMade++` (points arrive via the accompanying `score` event; the fold never adds points here) |
| `pass`/`wallPass` | attempts/completions |
| `band` | `bandsOut/In`, team `bandSwitches++` |
| `sub` | team `subs++`; `started` derived from `ctx.starters` |
| `turnEnd` | for every `lines[pid]` add the continuous fields; team `pointsByTurn[turn-1]` from the header score delta; `wardenOrbitDegByTurn` |
| `turnStart` | records direction for the revolution arithmetic |
| `matchEnd` | finalize: `minutes = round(secondsPlayed/60)`, team sums, `biggestLead`/`leadChanges` from the score header walk, `plusMinus` from on-pitch tracking (starters + sub/exclusion/dismissal walk) |

### 5.3 Derived (§12.2): `src/stats/derived.ts`

```ts
export const ppr            = (t: TeamStatLine): number | null => t.possessionRevolutions > 0 ? t.points / t.possessionRevolutions : null;
export const coneConversion = (t) => t.shotsInCone > 0 ? t.scoresInCone / t.shotsInCone : null;
export const edgeRatio      = (t) => t.shotsTrailing > 0 ? t.shotsLeading / t.shotsTrailing : null;
export const spoutRetention = (t) => t.ownScores > 0 ? t.ownSpoutsCollected / t.ownScores : null;     // §12.2: >50% = anchoring well
export const spoutSteal     = (t) => t.oppScores > 0 ? t.oppSpoutsCollected / t.oppScores : null;
export const wardenBlockRate= (x: TeamStatLine | PlayerStatLine) => x.wardenOnAxisShotsFaced > 0 ? x.wardenOnAxisBlocks / x.wardenOnAxisShotsFaced : null;
export const orbitLoad      = (t: TeamStatLine): number[] => t.wardenOrbitDegByTurn.map(d => d / 360);  // revolutions per Turn
export const coneFoulRate   = (t) => t.fouls > 0 ? t.foulsInCone / t.fouls : null;
export const conversion1    = (t) => t.shots1 > 0 ? t.scores1 / t.shots1 : null;   // §14 Cinder occupancy trigger
export const conversion2    = (t) => t.shots2 > 0 ? t.scores2 / t.shots2 : null;   // §14 Throat depth trigger
export const twoPointShare  = (t) => t.points > 0 ? (t.points - t.scores1) / t.points : null;  // §14 score value ratio
```

`null` (not 0) when the denominator is empty, so the band harness reports PENDING rather than a false FAIL.

### 5.4 Conservation invariants: `src/stats/invariants.ts`

`checkConservation(result: MatchResult, refold?: MatchStats): string[]` returns human-readable violations (empty = pass). Encoded checks:

1. `home.points === score.home`; `away.points === score.away`.
2. `team.points === Σ players(side).points`.
3. `team.points === Σ byTurn[side]` and `=== Σ pointsByTurn`.
4. Base ruleset: `team.points === insidePoints*scores1 + outsidePoints*scores2`.
5. `team.shots === team.scores + Σ missesBy`; same per player; `shots === shots1 + shots2`; `shotsInCone >= scoresInCone`; `shotsLeading + shotsTrailing === shots`.
6. `count(events.score) === home.scores + away.scores`; `count(events.shot) === Σ missesBy`.
7. `count(events.turnover) === home.turnovers + away.turnovers`; `Σ turnoversBy === turnovers`.
8. `count(events.foul) === fouls`; `foulsMinor + foulsMajor === fouls`; any player with `foulsMajor >= 2` is `dismissed` (§7.8.1).
9. `home.ownScores === home.scores`; `home.oppScores === away.scores`; `ownSpoutsCollected + oppSpoutsCollected(other side) <= ownScores` (every score ejects exactly one ball).
10. `Σ secondsPlayed(side) === 7 * runningSec − exclusionSec − dismissedSec(side)` within 0.05 s.
11. Each Turn's `secondsPlayed` per player `<= turnSeconds`; regulation `byTurn[i].seconds === 900`.
12. `secondsAsWarden(side, turn)` summed `<= turn seconds` (one Warden at a time, §7.5.1).
13. `refold` provided → `deepEqual(refold, {home, away, players})`.
14. `winner` is the side with more points; `method === "regulation"` iff `byTurn.length === 3`.
15. Every `spout` event is preceded (by array order) by a `score` or `spin`/`spoutRestart`/`stillShot` event with no intervening `spout`.

---

## 6. Play-by-play renderer: `src/pbp/`

```ts
export interface RenderOptions {
	homeName: string; awayName: string;
	nameOf: (id: PlayerId) => string;
	roles?: Record<PlayerId, Role>;          // from the request lineups; absent => inferred from radius
	mode?: "full" | "highlights";            // default "full"
	showClockPosition?: boolean;             // "[W@4]" column; default true
}
export const renderPlayByPlay = (events: readonly MatchEvent[], opts: RenderOptions): string[];
export const playByPlayText = (events, opts) => renderPlayByPlay(events, opts).join("\n");
```

Design points:

- **Deterministic with no Rng.** Phrase variety = `bank[(fnv1a(kind + ":" + index) + salt) % bank.length]` with the mma anti-repeat memory (last index per bank, keyed by bank content, reset per render). `renderPlayByPlay` is a pure function of `(events, opts)`. This satisfies "no RNG" outright, which is stronger than "its own fork".
- **Running context** walked for *every* event regardless of mode (so highlights read consistently): score, lead state, unanswered run, last passer (for "off the feed from X"), current Warden per side, exclusions in force, possession side and its start heading (so the call can say "twenty seconds into the possession, Window coming round to seven").
- **Line format** (`format.ts`): `T2 07:42 [W@4] 11-9  <text>`; `[W@4]` is the clock position of the heading (`clockPosition(deg) = ((round(deg/30) + 11) % 12) + 1` → "12" for 0°, "4" for 120° per §2 Glossary), rendered as a numeral in the prefix and as a word in prose ("Window at four").
- **Labels** (`labels.ts`): `roleLabel(pid)` → `opts.roles` else inferred from the event's radius: ring→"Warden", cinder→"pivot", 8–11 m→"shelf shooter", `spout`-side bearing (within 45° of heading+180) beyond 11 m→"anchor", else "runner" (§10.1). `zoneWord(zone)`: "in the Ring", "inside the Cinder", "on the shelf", "out on the Verge". `edgeWord(offsetDeg)`: |o|<=10 "dead centre of the cone", o>10 "on the leading edge", o<−10 "on the trailing edge", |o|>36 "outside the cone" (§8.1 numbers).
- **Highlights mode** keeps: `turnStart/turnEnd`, `score`, `stillShot`, `foul` with `class==="major"`, `dismissal`, `band`, `turnover` with cause `intercept|strip`, `shot` with `blocked_warden`, `matchEnd`, and any event where the lead changes. Everything else is folded into context only.
- **Template families** (`phrases.ts`), one bank per kind, each bank 3–6 variants with slot syntax `{player}`, `{role}`, `{team}`, `{clock}`, `{edge}`, `{radius}`, `{points}`:
  - `spin`: "Whistle. The Keep turns {direction}; the ball rolls out toward six."
  - `spout`: contested → "{team} win the Spout scramble — {player} first to it, {lip}s off the lip." uncontested → "{player} takes the Spout unopposed; anchored early."
  - `score` value 2: "{player} from {radius} m, {edge}, Window at {clock} — TWO." deflected: "...tipped by the Warden and still falls; one point, defender's touch (4.4)." kicked: "kicked in — one point."
  - `shot` by outcome: `blocked_warden` "…{blocker} reaches over the Collar and gets a palm on it"; `rim` "…clips the Throat and drops dead"; `miss_short` "…under the sill"; `miss_wide` "…off the drum, the Window already gone".
  - `turnover` by cause: steps/seconds "four-and-four — {player} held it too long", `coping_out` "over the coping; free pass to {team}".
  - `foul`: "{offender} {typeWord} {victim} — {class}{inCone ? ', inside the cone' : ''}; {sanctionWord}." Major → next line "Clock stopped. Still Shot to {team}; {offender} to the bench for two."
  - `band`: "Band switch: {outgoing} steps out on the trailing edge, {incoming} takes the Ring at the leading edge."
  - `turnStart` 2: "Turn two. The Keep reverses — counter-clockwise now (Law 1.2). Benches switched."
  - `stillShot`: "Keep halted, Window facing {shooter} on the Cinder line…"
  - `matchEnd` by method.
- **Summary** (`summary.ts`): `renderBoxScore(result, nameOf)` → fixed-width table per team: `Player  MIN  PTS  1PT(m-a)  2PT(m-a)  CONE%  AST  TO  FL  BLK  INT  SPT  WARD(min)  ORBIT(rev)`; `renderMatchSummary(result)` → header line `AWAY 17 @ HOME 21 (regulation)`, by-Turn line, derived team block (PPR, cone conv, edge ratio, Spout retention/steal, Warden block rate, orbit load per Turn, cone-foul rate) printed as `label  home  away  (§12.2)`.

---

## 7. RNG, replay, fingerprint

### 7.1 `src/rng/Rng.ts`
Verbatim copy of mma-sim's `Rng.ts`, with exactly two edits: constructor default seed `"gyre"`, and the doc comment's fork-label examples replaced by the list below. `Rng.test.ts` pins: same seed → same first 8 draws; `fork` is non-consuming (parent state unchanged after 10 forks); `getState/fromState` mid-`gauss` resumes bit-for-bit (the spare).

### 7.2 `src/rng/labels.ts` — fork label conventions
All labels key on an id, never an index that could shift when a sibling is added:

| label | forked by | purpose |
|---|---|---|
| `match:<matchId>` | orchestrator/demo/calibration | the stream handed to `simulate` |
| `injury:<matchId>` | engine (only if injury layer present) | keeps the placeholder off the core stream |
| `tactics:<matchId>:<side>` | engine | AI play-selection noise, so tactics drift never shifts the physics stream |
| `shootout:<matchId>` | engine | Still Shot shootout |
| `gen:team:<teamId>` / `gen:player:<playerId>` | generator | roster generation |
| `night:<seed>:<i>` | calibration/demo N-match loops | one "night" of fixtures |
| `pair:<seed>:<i>` | calibration | pairing draw, separate from the match stream |
| `probe:<attr>:<arm>` | probe (never used for the match itself) | see 8.4 — arms share `match:` forks |

Inside the engine the core loop draws sequentially from the passed `rng`; turn-level forks (`turn:<n>`) are **not** used for the core loop because the loop must be a single stream for replay-from-state to work mid-match. The engine may fork `turn:<n>` only for per-Turn setup draws (Spin lineup positions), documented in the engine design.

### 7.3 `src/replay/replay.ts`
```ts
export interface ReplaySeed { request: MatchRequest; rngState: RngState; engine: string; engineVersion: string }
export const captureReplay = (engine: MatchEngine, request: MatchRequest, rng: Rng): { result: MatchResult; seed: ReplaySeed } // captures getState() BEFORE simulate
export const replayMatch = (engine: MatchEngine, seed: ReplaySeed): MatchResult  // Rng.fromState(seed.rngState); throws if engine.name/version mismatch
export const replaySeedOf = (request: MatchRequest, result: MatchResult, engine: MatchEngine): ReplaySeed // from result.replay.rngState
```
Test: `replayMatch(seed)` deep-equals the original result, including `events`.

### 7.4 `src/replay/fingerprint.ts`
```ts
export const fnv1a = (h: number, s: string): number;              // 32-bit, same constants as basketball probe
export const stableStringify = (v: unknown): string;               // key-sorted (goldenSeed.test.ts serializer)
export const fingerprintMatch = (r: MatchResult): string;           // hex of fnv1a over score, sorted team/player lines (numbers .toFixed(6)), then each event's stableStringify
export const fingerprintMany = (rs: readonly MatchResult[]): string;
```

---

## 8. Calibration harness: `src/calibrate/`

### 8.1 `targets.ts` — single source of bands
Copy the `Band`/`band`/`inBand`/`evaluateBand`/`CalibrationReport`/`overallStatus`/`summarizeReport` primitives verbatim from mma-sim, then:

```ts
export const GYRE_TARGETS = {
	match: {
		matches: 400,                                  // runner default; vitest uses 60 with the `loose` bands
		scoresPerMatch:        [15, 25] as Band,       // §9.1
		totalPoints:           [24, 36] as Band,       // §9.1
		pointsPerScore:        band(1.4, 0.15),        // §9.1 "about 1.4"
		conversion2:           [0.15, 0.40] as Band,   // §14 Throat depth (>0.40 deepen; <0.15 shallow)
		conversion1:           [0.25, 1.0] as Band,    // §14 Cinder occupancy (<0.25 raise to 4)
		spoutRetention:        [0.50, 0.65] as Band,   // §12.2 (>0.5 anchoring) & §14 Spout speed (>0.65 raise speed)
		stepsSecondsTurnoverShare: [0.05, 1.0] as Band,// §14 Four-and-four (<5% tighten)
		overTheTopPerMatch:    [0, 3] as Band,         // §14 Coping height
		wallPassCompletion:    [0, 0.90] as Band,      // §14 Coping height
		meanPossessionRevs:    [0, 1.5] as Band,       // §14 Rotation speed
		wardenOrbitRevsPerTurn:[0, 15] as Band,        // §14 Match length
		twoPointShareOfPoints: [0, 0.80] as Band,      // §14 Score value ratio
		wardenContactMajorsPerMatch: [0, 1] as Band,   // §14 Warden protection
		coneOpenShare:         band(0.18, 0.04),       // §8.5 "~0.18 constant" sanity on the geometry
		homeWinShare:          band(0.50, 0.06),       // §1 "no home end"; §7.2 Spin asymmetry balanced by §7.1.3 (mirrored pairings)
		marginSd:              [3, 9] as Band,         // PLACEHOLDER: recentre from the first measured run (a deliberate, reviewed act)
		strongerRosterWinShare:[0.60, 0.90] as Band,   // "the engine respects talent"; pairs with |Δstrength| >= 5
		suddenTurnRate:        [0.02, 0.15] as Band,   // sanity: ties happen but rarely
		terminationTurns:      [3, 5] as Band,         // every match ends
	},
	loose: { /* same keys, widened ±30% for the 60-match vitest gate */ },
} as const;
```

Every entry cites its TDD section in a comment beside it, and the README's calibration table is generated by `summarizeReport`, not hand-written.

### 8.2 `sample.ts` + `collect.ts` + `measure.ts`
```ts
export interface MatchSample {            // one record per match; pure data; sharding-safe
	i: number; homeStrength: number; awayStrength: number;
	homePts: number; awayPts: number; method: OutcomeMethod;
	scores: number; scores1: number; scores2: number; shots1: number; shots2: number;
	ownSpoutsCollected: number; ownScores: number;   // both sides pooled
	turnovers: number; turnoversStepsSeconds: number;
	overTheTop: number; wallPassAtt: number; wallPassComp: number;
	possessions: number; possessionRevs: number;
	wardenOrbitRevsPerTurnMax: number; wardenContactMajors: number;
	coneOpenSec: number; runningSec: number;
	fingerprint?: string;
}
export const sampleOf = (r: MatchResult, tel: MatchTelemetry, strengths: [number, number], i: number): MatchSample;

export const collectMatches = (seed: string, n: number, engine: MatchEngine, shard?: Shard): MatchSample[];
// teams: generateTeam(rng.fork(`gen:team:t${k}`)) for k in 0..TEAMS-1 (default 16)
// pairing: even i draws (h,a) from rng.fork(`pair:${seed}:${i}`); odd i plays the mirror (basketball demo.ts both-ways rule)
// match:   engine.simulateDetailed(request, rng.fork(`match:${seed}:${i}`))  -- shard skips, never renumbers (mma parallel.ts)

export const measure = (samples: readonly MatchSample[], targets = GYRE_TARGETS.match): CalibrationReport;
```
`measure` is pure; the vitest band test and the CLI call the same function. Roster strength = mean of the team's seven starters' mean composite (defined in `generator/strength.ts`, owned by the generator agent, but the harness only needs a number).

### 8.3 `runMatch.ts` (`calibrate:match [seed] [n] [--shards k]`)
Prints `summarizeReport`, then a second block of *descriptive* rows not under band (mean scores by Turn, distribution of methods, cone conversion, edge ratio, Spout steal, block rate, cone-foul rate, mean dt/ticks), then wall time. Exit code 1 on FAIL so it can gate CI.

### 8.4 `probeAttributes.ts` (`probe:attributes [--only k1,k2] [--games 160] [--shift 1.5]`)
Paired-arm design from the basketball probe:

1. Build a fixed opponent team `O` and a subject team `S` from `gen:` forks.
2. For each raw attribute key `k` in `RAW_ATTRIBUTE_KEYS` (from the attributes agent) build `S+` (every roster member's `k` shifted `+shift·sd`) and `S−` (`−shift·sd`), re-run the raw→composite pipeline on each, everything else byte-identical.
3. For game `g` in `0..games−1`, alternate home/away, and simulate `S+ vs O` and `S− vs O` with **the same** `rng.fork("match:probe:" + g)` — common random numbers, the same stream position by construction because forks are non-consuming.
4. Per game compute the subject's `Metrics` vector (margin, points, conversion1, conversion2, coneConversion, edgeRatio, spoutRetention, spoutSteal, wardenBlockRate, turnovers, turnoversStepsSeconds, foulsInCone, distance, orbitLoad, passesComplete rate, wallPassComplete rate, possessionRevs). Difference `+ − −` per game; report paired `t = mean(d) / (sd(d)/√n)` on `margin` and on the attribute's **claimed** channel with expected sign (the `CLAIMS` table lives beside the raw keys in `player/claims.ts`, owned by the attributes agent; the probe imports it).
5. Print `attr | margin t | claim metric | claim t | verdict` where verdict is `LIVE`, `OFF-CHANNEL` (margin moves, claim does not), `WRONG-SIGN`, `DEAD` (|t| < 2 on both).

### 8.5 `probeFingerprint.ts` (`probe:fingerprint [--update]`)
Simulates the fixed 12-match fixture set from `tests/fixtures/teams.ts` at seed `"gyre-golden"`, prints `fingerprintMany`. `tests/golden.test.ts` holds the frozen string; `--update` prints the new value with the instruction to paste it (never writes to the test file automatically — a golden update is an explicit, reviewed act, per mma `goldenSeed.test.ts`).

---

## 9. Test strategy

| file | what it asserts | ~tests |
|---|---|---|
| `src/rng/Rng.test.ts` | seed determinism, non-consuming fork, state round-trip incl. gauss spare, seed divergence | 6 |
| `src/geometry/cone.test.ts` | projected width table §8.1 (0°→0.450, 15°→0.357, 25°→0.281, 30°→0.240, 35°→0.197, 36.5°→0.180, 40°→0.152 to 3 dp); half-angle solve ≈36.5°; practical 30°; throat 0.35/0.25 shifts it | 8 |
| `src/geometry/window.test.ts` | `heading(t)` = 6°/s, CW/CCW; a shooter at 3 o'clock is open 9–21 s in a CW Turn from 12 (Fig 9.1); open interval always 12.0 s (±36°) / 10.0 s (±30°); 30° downstream opens 5 s later (§8.2) | 6 |
| `src/geometry/lead.test.ts` | §8.3 table: (4 m,10 m/s)→0.40 s/2.4°, (8,14)→0.57/3.4°, (12,15)→0.80/4.8°, (16,16)→1.00/6.0° | 4 |
| `src/geometry/zones.test.ts` | boundaries measured inward (§3.1): 8.00 m is cinder; 8.01 field; 1.5 collar; 3.0 ring | 4 |
| `tests/seam.test.ts` | result is value-only (`JSON.parse(JSON.stringify(r))` deep-equals); `engine.name`; `winner`/`method` consistent; `byTurn.length` 3/4/5 by method; `options.events:false` drops only `events` (rest deep-equal); `ruleset` absent vs `{}` deep-equal; `variant:"street"` throws | 8 |
| `tests/determinism.test.ts` | same request+seed → deep-equal incl. events; diverges across 20 seeds (set of scores > 3); `replayMatch` reproduces; caller's rng untouched by simulate (fork discipline); fingerprint stable across two runs | 6 |
| `tests/gates.test.ts` | `simulateDetailed().result` deep-equals `simulate()`; traits absent vs `traits: {}` — *not* required equal (empty object is a present layer; document) but traits absent on both teams equals the pre-traits baseline fingerprint; `tactics` absent inert; injury absent ⇒ zero `injury` events; grep gate: RNG-free modules contain no `new Rng(`/`.next(`/`Math.random`/`Date.now` | 7 |
| `tests/scenarios.test.ts` | B.1 tipped two stays 2 (`ruleShotValue`), B.2 palmed → 1 & `deflected`, B.3 fourth player playing the ball = crowding minor & free pass outside Cinder; passing through = no foul (§11.3), B.4 bandless Ring entry = crowding minor even with Warden protection, B.5 lodged ball = score counts + clock stop + contested Spout restart at entry heading, B.6 step-in → no score, crowding major, Still Shot + exclusion; release before second step → 1 pt, B.7 arm inside Throat = plugging major always, B.8 stall → clock stop (apparatus) & Still Gyre out of scope ⇒ documented `apparatus` reason only. Plus: two majors ⇒ dismissal (§7.8.1); advantage lapses at 4 s (§7.8.2); jump shot value by take-off (§7.6.5); kicked = 1 (§7.3.2); Still Shot = 1 (§7.4.2) | 16 |
| `tests/conservation.test.ts` | `checkConservation` empty over 40 seeded matches; `foldEvents(result.events)` deep-equals `result.stats`; every `score` event ⇒ matching player increment (walk); shots = scores + misses; ownSpouts ≤ ownScores; secondsAsWarden per side per Turn ≤ 900 | 8 |
| `tests/calibration.test.ts` | 60 matches at seed `"gyre-calib"` through `collectMatches` → `measure(samples, GYRE_TARGETS.loose)` has no FAIL (PENDING allowed and printed); stronger roster wins ≥ 60% of pairs with |Δ| ≥ 5 | 3 |
| `tests/golden.test.ts` | `fingerprintMany(fixture)` equals `GOLDEN`; diverges for another seed; `stableStringify` round-trip | 3 |
| `tests/termination.test.ts` | 80 random pairings terminate; every regulation Turn ends at exactly `t = n*900` (`turnEnd.t`, `clock === 0`); Sudden Turn ≤ 600 s and ends on the first score; shootout ends with a winner; `ticks < 400_000` and no tick longer than `DT`; a degenerate roster (all composites 0 / all 100) terminates | 7 |
| `src/stats/fold.test.ts` | hand-built 12-event fixture folds to expected lines; plusMinus; possession revolutions arithmetic across the CCW Turn; `null` derived on empty denominators | 7 |
| `src/pbp/render.test.ts` | render is pure (two calls equal); highlights ⊂ full (line set); every event kind has a template (coverage walk over a synthetic all-kinds stream); "Window at four" for 120°; role inference from radius | 6 |
| `src/calibrate/targets.test.ts` | `evaluateBand` PASS/FAIL/PENDING; `overallStatus`; `pairedT` against a known vector; `mergeShards` interleave identity | 5 |

≈ 15 files, ≈ 105 tests. Fixtures: `tests/fixtures/teams.ts` (two deterministic 12-man rosters built with `generateTeam(new Rng("fixture:home"))` and a `buildRequest(overrides)` helper); `tests/fixtures/scenarios.ts` (state builders for B.1–B.8 — this requires the engine agent to export the pure `rules/rulings.ts` contract below).

**Contract required of the engine agent for (c):** `src/rules/rulings.ts` exports pure, RNG-free functions over a small `RulingContext` value (positions as `{r, bearing}`, occupancy counts, heading, direction, ball state, possession counters), e.g. `ruleShotValue(ctx) -> {points, deflected, tipped, kicked}`, `ruleOccupancy(ctx) -> Crowding | null`, `classifyFoul(ctx, type) -> {class, sanction, inCone}`, `ruleStoppage(ctx) -> ClockStopReason | null`, `ruleAdvantageLapse(ctx)`. The loop must call these rather than inline the laws, so the scenarios test the exact code the match runs.

---

## 10. Package scaffolding

**package.json**
```json
{
  "name": "gyre-sport-league-simulator", "version": "0.1.0", "private": true, "type": "module",
  "description": "A deterministic, headless match engine for Gyre: seven-a-side, hands-only, one rotating central goal.",
  "engines": { "node": ">=22" }, "packageManager": "pnpm@9",
  "main": "src/index.ts",
  "scripts": {
    "typecheck": "tsc --noEmit",
    "test": "vitest run",
    "test:watch": "vitest",
    "demo:match": "tsx --no-cache src/demo/match.ts",
    "calibrate:match": "tsx --no-cache src/calibrate/runMatch.ts",
    "probe:attributes": "tsx --no-cache src/calibrate/probeAttributes.ts",
    "probe:fingerprint": "tsx --no-cache src/calibrate/probeFingerprint.ts",
    "probe:physics": "tsx --no-cache src/calibrate/probePhysics.ts"
  },
  "devDependencies": { "@types/node": "^25.9.1", "tsx": "^4.19.2", "typescript": "^5.7.3", "vitest": "^2.1.9" }
}
```
No `dependencies` key at all (zero runtime deps is a `tests/gates.test.ts` assertion: `package.json` has no `dependencies`).

**tsconfig.json**: mma-sim's minus `jsx`/`DOM` libs: `target ES2022`, `module ESNext`, `moduleResolution Bundler`, `lib ["ES2023"]`, `types ["node"]`, `strict`, `noUncheckedIndexedAccess`, `verbatimModuleSyntax`, `noImplicitOverride`, `noFallthroughCasesInSwitch`, `isolatedModules`, `noEmit`, `include ["src","tests"]`.

**vitest.config.ts**: identical to mma-sim (`tests/**/*.test.ts`, `src/**/*.test.ts`, node env, `globals: false`), plus `testTimeout: 60_000` for the 60-match band test.

**.gitignore**: `node_modules/ dist/ coverage/ *.log .DS_Store .vitest/ .idea/ .a5c/ /scratch_*.ts /_scratch_*.ts /probe_*.ts /_probe_*.ts /test_*.ts` (basketball's promote-or-drop rule for root scratch files, with the comment kept).

**git**: `git init` in the repo root, local-only, no remote (misc-repos convention); first commit = scaffolding + docs; `.idea/` and `.a5c/` ignored.

**README.md skeleton**: 1 What Gyre is (one-sentence version, §1) · 2 Quick start (`pnpm install`, `node --run demo:match -- --seed x`) · 3 Architecture (seam → events → stats/renderer; RNG; gated layers) · 4 Calibration table (paste of `summarizeReport` output, each row citing its TDD §) · 5 Layer map · 6 Testing · 7 Docs (`docs/gyre-technical-design-document.html`, `docs/design/*`).

**CLAUDE.md** (content outline, ~120 lines):
- Commands: `node --run typecheck|test|demo:match|calibrate:match|probe:attributes|probe:fingerprint|probe:physics`; single test `npx vitest run tests/scenarios.test.ts -t "B.6"`.
- Formatting: **tabs**, double quotes, no semicolon-free style; `import type` for types (`verbatimModuleSyntax`).
- Invariants (numbered, load-bearing): (1) determinism — explicit `Rng` first arg, `Math.random`/`Date.now`/`new Date` forbidden in `src/`, forks keyed on ids; (2) the seam is frozen and value-only, no consumer names `gyreEngine` except `src/index.ts` and the CLIs; (3) events are the single source of truth — never add a stat that `foldEvents` cannot derive, add the event instead; (4) observation never draws — telemetry, events, renderer; (5) presence-gated additive layers, byte-identical when absent, golden fingerprint guards it; (6) zero runtime deps; (7) all TDD numbers live in `geometry/constants.ts`, `engine/ruleset.ts`, `calibrate/targets.ts` — cite the section in a comment beside every one; (8) a golden update is a reviewed act: run `probe:fingerprint`, paste, explain in the commit.
- **Module headers explain what was wrong before the layer**: every new file's top comment states the defect or gap it closes (basketball/mma house style), not just what it contains.
- Layer map (the tree in §1 of this doc, one line each) and the RNG-free list.
- TypeScript notes: `noUncheckedIndexedAccess` guard-or-assert rule; no `!` unless the invariant is real.
- Where the TDD lives and that §7, §8, §12, §14 are normative for the engine, stats, and bands respectively.

---

## 11. Demo CLI: `src/demo/match.ts`

```
node --run demo:match -- [--seed s] [--highlights] [--n N] [--no-pbp] [--json]
```
- `--seed` (default `"gyre"`): `generateTeam(rng.fork("gen:team:home"))`, `generateTeam(rng.fork("gen:team:away"))`, request built by `buildRequest`, `gyreEngine.simulateDetailed(request, rng.fork("match:demo"))`.
- Default output: `renderMatchSummary` header, both `renderBoxScore` tables, derived block, then full play-by-play. `--highlights` switches mode. `--json` prints `stableStringify(result)` (for diffing across machines).
- `--n N`: plays N "nights" (`rng.fork("night:" + seed + ":" + i)`, mirrored pairs from a 16-team generated pool), prints one line per match (`T1 5-4 | T2 3-6 | T3 4-3 → HOME 12-13 AWAY (suddenTurn)`), then `summarizeReport(measure(samples, GYRE_TARGETS.match))` — so the demo doubles as a quick calibration look without the full runner.
- The only file in `src/` besides `calibrate/run*.ts` and `calibrate/probe*.ts` permitted to `console.log` (gate test greps).

---

## 12. Sequencing and hand-offs

1. **Scaffolding + RNG + geometry** (no engine needed): package files, `Rng.ts`, `labels.ts`, `geometry/*` with their table tests green. This is the first commit.
2. **Seam + events + ruleset + telemetry types**: `engine/types.ts`, `events.ts`, `telemetry.ts`, `ruleset.ts`. Typecheck-only; `GyreComposites` is imported as a type from the attributes agent's stub (`player/composites.ts` exporting the ~14-key interface).
3. **Stats**: `stats/*` and `fold.test.ts` against hand-built fixtures — fully testable before the loop exists.
4. **Renderer** against the same synthetic all-kinds stream; `render.test.ts`.
5. **Calibration primitives**: `targets.ts`, `measure.ts`, `stats.ts`, `parallel.ts`; `targets.test.ts`.
6. **Engine wrapper** `engine/engine.ts` once the positional loop lands: captures `rng.getState()`, resolves ruleset, creates sink (+ telemetry when detailed), runs the loop, `foldEvents`, assembles `MatchResult`. Then `seam/determinism/gates/conservation/termination` tests.
7. **Scenarios** once `rules/rulings.ts` is exported.
8. **Calibration run, golden freeze, README table**: run `calibrate:match`, recentre `marginSd`, freeze the golden, paste the table.

Anticipated friction points, called out so they are not discovered in code review: (a) `t` during stoppages — the loop must advance a separate wall-clock counter for the Still Shot procedure but *not* `t`; (b) `turnEnd` must be emitted **before** `clockStop` bookkeeping for the interval, and `lines` must include bench players with zeros; (c) `score` at the Still Shot: emit `stillShot` then `score` (both at the same `t`) so the fold credits points exactly once; (d) the CCW sign flip on `offsetDeg` happens in the emitter, not the AI, so the stream's semantics are uniform; (e) `possessionRevolutions` needs `turnStart.direction` — emit `turnStart` before `spin`.

---

### Critical Files for Implementation
- `/Users/jocole/misc-repos/gyre-sport-league-simulator/src/engine/types.ts` — the frozen value-only seam (MatchRequest / MatchResult / MatchEngine / GyreRuleset)
- `/Users/jocole/misc-repos/gyre-sport-league-simulator/src/engine/events.ts` — the 30-kind `MatchEvent` union, header conventions, `TurnLine` snapshot, and the emitter
- `/Users/jocole/misc-repos/gyre-sport-league-simulator/src/stats/fold.ts` — `foldEvents` (single source of truth for every stat line) with `derived.ts` / `invariants.ts` beside it
- `/Users/jocole/misc-repos/gyre-sport-league-simulator/src/calibrate/targets.ts` — every TDD §9.1 / §14 band, plus the `Band`/`evaluateBand` harness
- `/Users/jocole/misc-repos/gyre-sport-league-simulator/src/pbp/render.ts` — the RNG-free play-by-play renderer (full/highlights) with `summary.ts` for the box printer

Reference files to copy or mirror: `/Users/jocole/misc-repos/mma-sim-game/src/rng/Rng.ts` (verbatim), `/Users/jocole/misc-repos/mma-sim-game/src/calibrate/targets.ts` (band primitives), `/Users/jocole/misc-repos/mma-sim-game/src/calibrate/parallel.ts` (sharding), `/Users/jocole/misc-repos/basketball-league-simulator/probe_v1fingerprint.ts` (FNV-1a fold), `/Users/jocole/misc-repos/basketball-league-simulator/src/sim/attributeProbe.ts` (paired-arm probe).
