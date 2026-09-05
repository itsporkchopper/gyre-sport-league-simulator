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

Run `node --run calibrate:match -- gyre 400` for the current band table. Each row cites the TDD section it enforces.

## Documents

- `docs/gyre-technical-design-document.html`: the sport.
- `docs/design/01-infrastructure.md`, `02-engine.md`, `03-attributes-tactics.md`: the engine design.
