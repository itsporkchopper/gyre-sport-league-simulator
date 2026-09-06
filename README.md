# Gyre sport league simulator

A deterministic, headless match engine for **Gyre**: seven-a-side, hands-only, in a walled circle. Throw the ball through the rotating Window in the central drum; two points from outside the 8 m Cinder line, one from inside. The drum spits the ball out the back. Play on.

The sport is specified in `docs/gyre-technical-design-document.html` (Rev 1.0). This repository is the engine: a continuous positional simulation in which fourteen players and the Keep's heading move through real geometry, the laws are pure functions, every outcome is a seeded draw, and every statistic in the TDD's section 12 is folded from a typed event stream.

## Quick start

```
pnpm install
node --run test
node --run demo:match -- --seed gyre --highlights
node --run demo:live -- --seed gyre --highlights
node --run calibrate:match -- gyre 400
```

## Real-time matches

`demo:live` advances the engine as elapsed wall time arrives. At the default
1x, one elapsed stadium second takes one real second, regardless of event density.
Use Space to pause/resume, 1/2/4/8 to change speed, and q to quit.
`--speed 8` starts faster; `--turn-seconds 10` shortens regulation Turns for
quick trials. `--json` emits timestamped frames as newline-delimited JSON.

The live API produces the same seeded result as the current batch engine:

```ts
import { createRealtimeMatch, Rng } from "./src/index";

const match = createRealtimeMatch(request, new Rng("match-seed"));
function frame(nowMs: number) {
  const { snapshot, events, result } = match.update(nowMs);
  // Render current positions/score and consume newly resolved events.
  render(snapshot, events);
  if (!result) requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
```

`pause(nowMs)`, `resume(nowMs)`, and `setSpeed(rate, nowMs)` also return a frame;
consume its events so none are lost at control boundaries. Timestamps must be
finite, nonnegative, monotonic milliseconds from the same clock. Callback gaps
are preserved; paused time is excluded. To restart, create a new session with
the same request and seed. For server-controlled simulation time, use
`createLiveMatch(request, rng).advanceTo(seconds)` directly.

Frames contain independent player/ball snapshots, newly resolved events, and
a final `MatchResult` only at completion. `timeSec` is the playback clock;
`snapshot.elapsedSec` is the latest resolved physical time and may trail it by up
to 0.1 seconds during play. `snapshot.t` is running match time.
The runner never splits physics ticks or precomputes a finished match. Clock
stoppages, five-minute intervals, restart setup, and shootout throws take physical
time, even when the running clock is stopped.
`options.events: false` omits the final event array but still streams live events.

## Visual Playback

For an independently seekable visual replay, solve once and sample the film:

```ts
import { createMatchFilm, sampleMatchFilm, Rng } from "./src/index";

const film = createMatchFilm(request, new Rng("match-seed"));
const snapshot = sampleMatchFilm(film, elapsedSeconds);
```

Frames expose player positions, velocities, facing and action cues; ball position,
height, velocity, flight segments and contacts; Keep heading; phase and score.
The sampler interpolates players and evaluates ball trajectories without revealing
future scores or possession changes. Events include `elapsedSec` for playback
and `t` for the running clock. A complete film retains every simulation boundary
and can use substantial memory; use the live API when history is unnecessary.

The engine owns acceleration, braking, body spacing, routes around the central
apparatus, reachable catches/blocks, projectile motion, wall/Keep rebounds,
Window entry, gathering, and physical restart/gate procedures. A `gyre3d` layer
would supply the arena, meshes, skeletal animation, hand placement, cameras,
lighting, and sound. The feed is not skeletal motion capture or a finished 3D
renderer; referee ball returns are an abstract timed transfer.

## Playing a league as a GM (agent quickstart)

Above the match engine sits a full league: seasons of matchdays, playoffs,
awards, a draft with a lottery, re-signing, a sealed-bid free-agent market,
CPU trades, injuries and suspensions carried between matches, development and
retirement, records and history, all in one versioned JSON save. An agent
drives it through one controller with two front ends: a one-shot CLI and a
REPL. The loop is observe, decide, act or advance, repeat.

```bash
node --run gm -- help                                            # every verb, action shape and advance mode, as JSON
node --run gm -- new league.json --seed dynasty --team t01       # 16 clubs; --teams n, --engine quick for instant seasons
node --run gm -- observe league.json --compact                   # clock, your club, pending decision, table, legal actions
node --run gm -- act league.json '{"type":"setTactics","tactics":{"tempo":"fast","shots":"twos"}}'
node --run gm -- advance league.json week                        # matchday | week | toDecision | toPlayoffs | season | nextPhase
node --run gm -- box league.json s1:m3:t01-t09                   # a box score; pbp for the play-by-play of your fixtures
node --run gm -- undo league.json                                # swap back to the save before the last mutating verb
```

Every mutating verb writes the save back atomically, so a sequence of
invocations is bit-for-bit identical to driving the controller in one process.
Pure reads (`observe`, `legal`, `inspect`, `box`, `pbp`, `standings`,
`schedule`, `leaders`, `history`, `news`, `trades`, `info`) leave the file
byte-identical.

When the calendar reaches one of your decisions, `advance` stops and the
observation's `pending` carries the choice set and the action that clears it:
`draftPick` (your pick is on the clock; `pending.board`), `resign` (one
expiring player at a time; `resignDecision`), `freeAgency` (one market round;
`submitFaOffers` or `skipFreeAgency`) and `rosterLimit` (your squad is outside
12..16; `waive` or `signFreeAgent`). `act {"type":"setAutoMode","on":true}`
lets CPU policy answer them so `advance season` never stops. Every legal action
ships with a hint and a worked example inside the observation.

Every club has two persistent identities. A **coach** (name, style, a
favoured formation, a playbook lean, adaptability and scouting) imprints on
the personnel profile and runs the match: the need curve, counter reads of the
opponent's opening plays, momentum, the closing seven by margin, and between-
Turn adjustments fed by a scouting report folded from the opponent's last six
box scores. A **front office** (ambition, risk, youth, loyalty, scouting,
spend) sets a window, contend, retool or rebuild, re-derived every offseason
with hysteresis, and the window sets the horizon every valuation looks down:
a rebuilder pays for growth and sells veterans for youth and picks, a
contender pays up for a starter at its weakest slot. Draft picks for the next
two seasons are tradeable (`sendPicks` / `receivePicks` on a trade), CPU clubs
make offers to your club that wait in `observe --sections offers` until you
`respondTradeOffer` or they expire, every trade evaluation carries each side's
rationale, coaches are judged against expectation and dismissed by impatient
owners (never yours), and `observe --sections coaches` lists the offseason
pool for `hireCoach`. `docs/design/06-ai.md` records the design.

Token economy: the default observation is about 10 KB; `--compact` halves it;
`--sections clock,pending,legal` is about 3 KB; `--fields roster=id+name+ovr`
and `--top leaders=10,freeAgents=5` trim tables. Deep detail is pull-only.

Engines and wall time: the positional engine is the default and costs roughly
five seconds of CPU a match, so `advance` shards a matchday across worker
threads (`--shards k`; a 16-club matchday is eight matches). Pass
`--engine quick` on `new` for an instant, conservation-clean stand-in with no
play-by-play. The save remembers its engine.

REPL: `node --run gm -- repl league.json` reads the same verbs one per line
(`act` takes raw JSON after the verb, no shell quoting), prints one JSON object
per command as `{"cmd","ok","result"|"error"}`, and writes the save after each
mutating command. `.help`, `.save`, `.undo`, `.quit`.

The layer is documented in `docs/design/05-league.md` and `docs/design/06-ai.md`.

## Architecture

- **Frozen seam** (`src/engine/types.ts`): `MatchRequest` in, `MatchResult` out, value-only. Consumers are handed a `MatchEngine`; nothing downstream names the concrete engine.
- **Positional loop** (`src/engine/positional/`): a variable-dt event loop. The Keep advances at 6 deg/s and reverses each Turn; players carry Cartesian positions and move toward formation targets expressed as offsets from the heading; the carrier chooses actions by softmax over subjective expected value; shots resolve through the acceptance-cone geometry of TDD section 8.
- **Attribute pipeline** (`src/attributes/`): 27 raw ratings -> a frozen 17-key composite seam (the only engine input) -> a 35-key derived vocabulary the engine reads.
- **Tactics** (`src/tactics/`): a coaching profile derived from personnel, the named plays of section 10.3 as data, fatigue with the Warden's orbit load, substitutions and band switches as timed procedures, and presence-gated intelligence layers (in-match memory, night form, adaptive plans).
- **Events -> stats** (`src/engine/events.ts`, `src/stats/`): the engine emits typed events; `foldEvents` is the only producer of stat lines; `derived.ts` computes section 12.2.
- **Play-by-play** (`src/pbp/`): a pure renderer over the stream, in the TDD's clock-position language.
- **Calibration** (`src/calibrate/`): `targets.ts` holds every band from sections 9.1 and 14; `calibrate:match` measures them over generated leagues; `probe:attributes` checks each raw attribute is wired to the channel its name promises.

## Determinism

One sfc32 generator per match, labelled non-consuming forks for every optional layer, replay from a captured state (`src/replay/`), and a golden fingerprint over twelve fixed matches (`tests/golden.test.ts`).

Engine `0.2.0` intentionally changes seeded outcomes from `0.1.0`: physical
contacts and setup time now constrain previously abstract outcomes. Batch, live,
real-time, and film execution remain deterministic with each other within the
same engine version.

## Calibration

Every band comes from TDD sections 9.1 and 14 (or is a structural sanity check) and lives in `src/calibrate/targets.ts`. Regenerate the report after any physics or tactical change. The following was measured on engine `0.2.0`, golden `ffed26ac`, on 6 September 2026, after the AI 2 revision (`docs/design/06-ai.md`, Rev 1.1):

```
node --run calibrate:match -- gyre 400 --shards=8

gyre match calibration  seed=gyre  n=400
  PASS    scores per match                     18.21   [15, 25]
  PASS    total points per match               24.68   [24, 36]
  PASS    points per score                      1.35   [1.20, 1.60]
  PASS    two-point conversion                 19.2%   [15.0%, 40.0%]
  PASS    one-point conversion                 39.0%   [25.0%, 100.0%]
  PASS    spout retention                      63.9%   [40.0%, 65.0%]
  PASS    steps/seconds turnover share         17.2%   [5.0%, 100.0%]
  PASS    balls over the coping per match       0.54   [0, 3]
  PASS    wall-pass completion                 68.3%   [0.0%, 90.0%]
  PASS    mean possession revolutions           0.28   [0, 1.50]
  PASS    warden orbit revs per Turn (max)     14.41   [0, 15]
  PASS    two-point share of points            53.6%   [0.0%, 80.0%]
  PASS    warden-contact majors per match          0   [0, 1]
  PASS    majors per match                      1.60   [0, 4]
  PASS    cone-open share                      33.3%   [15.0%, 45.0%]
  PASS    home win share                       53.0%   [42.0%, 58.0%]
  PASS    margin sd                             8.15   [4, 12]
  PASS    stronger roster win share            93.3%   [60.0%, 95.0%]
  PASS    sudden turn rate                      5.0%   [0.0%, 20.0%]
  PASS    turns per match (max)                    4   [3, 5]
  note: mean margin 0.47; strength-gapped pairs 60
```

All 400 matches terminated; twenty of twenty strict bands pass. Stronger
rosters won 56 of 60 strength-gapped pairings (93.3%), inside the band for
the first time: the player-level reads of the AI 2 revision are mean-zero
against measured centres, so the smarter engine respects talent without
amplifying it. No target was relaxed.

`node --run probe:attributes` is the wiring check: for each raw attribute it plays paired arms shifted by 1.5 sd on common random numbers and reports whether the attribute moves the channel its name promises (`src/attributes/claims.ts`). The previous `0.1.0` probe at 150 games per arm found 20 of 28 claims LIVE. That attribute-by-attribute statistical study has not been repeated for `0.2.0`; the old result must not be treated as current validation.

## Documents

- `docs/gyre-technical-design-document.html`: the sport.
- `docs/design/01-infrastructure.md`, `02-engine.md`, `03-attributes-tactics.md`: the engine design.
- `docs/design/04-visual-match-contract.md`: physical playback contract and verification scope.

## Franchise web app

Run `npm run web` and open the local URL printed by Vite. Install the viewer
workspace dependencies first with `npm --prefix gyre3d install` if needed.
`npm run web -- --port 5178` selects another port; `npm run web:build` creates
static production files in `gyre3d/dist`.

The home page is Gyre Franchise: manage any of the 16 clubs, or observe the
entire league. It includes roster and lineup management, tactics, player
scouting and comparison, contracts, trade proposals, draft and free-agency
decisions, fixtures, box scores, standings, playoff brackets, performance
charts, news, career history and records. Dedicated Team Stats, Player Stats and
League Leaders pages provide sortable categories, regular-season/playoff splits,
season filters, totals/per-game views and club/role/player filters. Historical
player totals remain available; older team detail depends on box-score retention.
During the playoffs, the overview switches to series coverage. The Playoffs hub
shows the bracket, seeds, series scores, elimination games, next-game broadcasts,
box scores, playoff statistics and the championship result. Waiting or eliminated
managers can follow the remaining league games one matchday at a time. The separate exhibition broadcast
remains available at `/broadcast.html`.

Watch any current matchday fixture in 3D with pause, speed controls, cameras,
instant replay and commentary. The watched result is ingested into the league
once. Unwatched games can use fast simulation or the full positional engine;
full games take more CPU time. Fast simulations include box scores but no
possession commentary. Tactics affect full and watched simulations.

Progress autosaves in IndexedDB on this browser/device. League settings offer
JSON import/export and a role switch between manager and observer. Imports
are checked before replacing the current save. Cancelling an active
simulation restores the last committed league state. Pending club decisions
must be resolved before changing ownership.

Verification: `npm test`, `npm run typecheck`, `npm --prefix gyre3d test`,
`npm run web:build`. With the app running at `http://127.0.0.1:5178`, run
`npm --prefix gyre3d run test:franchise` for browser checks and screenshots
under `gyre3d/artifacts/franchise`. Set `GYRE_TEST_URL` to test another server,
including a production preview.

Statistics browser checks: with a production preview on port 4178 and the franchise
fixtures generated, run `node gyre3d/tests/statistics-browser.mjs`.
