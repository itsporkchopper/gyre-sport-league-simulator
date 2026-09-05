# Gyre sport league simulator

A deterministic, headless match engine for **Gyre**: seven-a-side, hands-only, in a walled circle. Throw the ball through the rotating Window in the central drum; two points from outside the 8 m Cinder line, one from inside. The drum spits the ball out the back. Play on.

The sport is specified in `docs/gyre-technical-design-document.html` (Rev 1.0). This repository is the engine: a continuous positional simulation in which fourteen players and the Keep's heading move through real geometry, the laws are pure functions, every outcome is a seeded draw, and every statistic in the TDD's section 12 is folded from a typed event stream.

## Quick start

```
pnpm install
node --run test
node --run demo:match -- --seed gyre --highlights
node --run calibrate:match -- gyre 400
```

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

## Calibration

Every band comes from TDD sections 9.1 and 14 (or is a structural sanity check) and lives in `src/calibrate/targets.ts`. The table below is the output of `node --run calibrate:match -- gyre 400` at the committed golden; regenerate it after any tuning change.

```
gyre match calibration  seed=gyre  n=400  => PASS
  PASS    scores per match                     22.41   [15, 25]  9.1
  PASS    total points per match               30.91   [24, 36]  9.1
  PASS    points per score                      1.38   [1.20, 1.60]  9.1
  PASS    two-point conversion                 18.5%   [15.0%, 40.0%]  14 throat depth
  PASS    one-point conversion                 37.8%   [25.0%, 100.0%]  14 cinder occupancy
  PASS    spout retention                      62.1%   [40.0%, 65.0%]  12.2, 14 spout speed
  PASS    steps/seconds turnover share         15.1%   [5.0%, 100.0%]  14 four-and-four
  PASS    balls over the coping per match       0.20   [0, 3]  14 coping height
  PASS    wall-pass completion                 75.1%   [0.0%, 90.0%]  14 coping height
  PASS    mean possession revolutions           0.32   [0, 1.50]  14 rotation speed
  PASS    warden orbit revs per Turn (max)     14.44   [0, 15]  14 match length
  PASS    two-point share of points            56.6%   [0.0%, 80.0%]  14 score value ratio
  PASS    warden-contact majors per match       0.25   [0, 1]  14 warden protection
  PASS    majors per match                      3.90   [0, 4]  sanity
  PASS    cone-open share                      43.0%   [15.0%, 45.0%]  8.5
  PASS    home win share                       49.0%   [42.0%, 58.0%]  1 no home end
  PASS    margin sd                            11.33   [4, 12]  measured
  PASS    stronger roster win share            95.0%   [60.0%, 95.0%]  talent respect
  PASS    sudden turn rate                      3.0%   [0.0%, 20.0%]  sanity
  PASS    turns per match (max)                    4   [3, 5]  termination
  note: mean margin 0.20; strength-gapped pairs 60
```

`node --run probe:attributes` is the wiring check: for each raw attribute it plays paired arms shifted by 1.5 sd on common random numbers and reports whether the attribute moves the channel its name promises (`src/attributes/claims.ts`). At 150 games per arm (5 Sep 2026): 20 of 28 claims are LIVE (throwAccuracy, throwTouch, wallPass, catching, groundBall, speed, acceleration, orbitEndurance, blocking, shadowing, stripping, anticipation, windowReading, composure, discipline, aggression on both its claims, workRate, strength, decision). Off-channel (moves the margin, claim below t = 2): throwPower, ballSecurity, agility, vision. Dead: endurance and durability on distance, positioning on opponent conversion, consistency on the per-match spread of cone conversion, which is dominated by binomial noise at ten shots a match and needs a per-player, many-match measure. Raw attributes reach the engine through the composite seam at a tenth to a quarter of their shift, which is why engine-side swings are large; treat this list as the open wiring backlog.

## Documents

- `docs/gyre-technical-design-document.html`: the sport.
- `docs/design/01-infrastructure.md`, `02-engine.md`, `03-attributes-tactics.md`: the engine design.
