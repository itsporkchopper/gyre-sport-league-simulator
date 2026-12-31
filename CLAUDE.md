# gyre-sport-league-simulator

A deterministic, headless match engine for Gyre: seven-a-side, hands-only, played around one rotating central goal (the Keep). The sport is defined by `docs/gyre-technical-design-document.html` (Rev 1.0). Sections 7 (laws), 8 (scoring geometry), 12 (statistics) and 14 (calibration targets) are normative for the engine, the stats and the calibration bands respectively. The design documents under `docs/design/` explain the architecture; `06-ai.md` covers coaches, front offices and the tactical game.

## Commands

- `node --run typecheck` / `node --run test` (vitest; `npx vitest run tests/scenarios.test.ts -t "B.6"` for one case)
- `node --run demo:match -- --seed x [--highlights] [--n 20] [--json] [--moon | --gravity 1.62] [--spout-elevation 0] [--spout-speed 1.5] [--rotation-rpm 1.0]`
- `node --run calibrate:match -- gyre 400 [--shards=k]` (exit 1 on any FAIL)
- `node --run probe:attributes -- --games 60 [--only throwAccuracy]` (paired-arm wiring test)
- `node --run probe:centers` (measured population centres for `src/attributes/centers.ts`)
- `node --run probe:fingerprint` (golden value for `tests/golden.test.ts`)
- `node --run probe:physics -- [--n 400]` (the flight resolver against the estimator, on a grid of shot and pass postures)
- `node --run probe:motion -- [--games 3]` (the gait mix and the leap rate, read off the presentation snapshot)
- `node --run probe:catching -- [--games 20]` (completion, drops, break-ups, bobbles, one-handed and aerial loose catches, off the event stream)
- `node --run probe:offball -- [--games 6] [--from k] [--json]` (what the six without the ball do: safe throws open, breaks and what came of them, looks and points by slot)
- `node --run gm -- help` / `node --run gm -- new league.json --seed x --team t01 [--engine quick] [--moon | --gravity 1.62] [--spout-elevation 0] [--spout-speed 1.5] [--rotation-rpm 1.0]` / `node --run gm -- advance league.json season` / `node --run gm -- repl league.json` (the GM driver; `tests/gmCli.test.ts`)

## Invariants (load-bearing)

1. Determinism: every stochastic function takes an explicit `Rng` first; `Math.random`, `Date.now`, `new Date` are forbidden in `src/` outside `src/demo/**`, `src/cli/**` and the calibrate runners (a test greps for them). Fork labels (`src/rng/labels.ts`) key on ids, never indices. The league's master `rngState` is never advanced, only forked; rosters stay sorted by player id.
2. The seam (`src/engine/types.ts`) is frozen and value-only. Only `src/index.ts` and `src/cli/engines.ts` name `gyreEngine`/`quickEngine`; the league takes a `MatchEngine` by injection and tests inject `quickEngine`.
3. Events are the single source of truth: never add a stat that `foldEvents` cannot derive from the stream; add the event instead. The engine folds its own stream.
4. Observation never draws: events, telemetry and the play-by-play renderer read resolved state only. `simulateDetailed` is bit-identical to `simulate`.
5. Presence-gated additive layers: an absent optional key is the off state and is byte-identical to the baseline (`tests/gates.test.ts`, `tests/physicsSettings.test.ts`); the golden fingerprint guards it. The physics settings (`gravityMps2`, `spoutElevationDeg`, `spoutSpeedMps`, `rotationRpm`) follow the same rule at both seams: absent on `GyreRuleset` is Earth and a rolling Spout, and absent on `LeagueConfig` means no ruleset is sent at all. `TeamInput.coach` follows the same rule: `NEUTRAL_COACH` (every lean 0.5, imprint 0) is byte-identical to no coach, and the neutral front office (absent) reproduces the pre-identity league policy.
6. Zero runtime dependencies.
7. Every TDD number lives in `src/geometry/constants.ts`, `src/engine/ruleset.ts` or `src/calibrate/targets.ts` with its section cited beside it. Engine knobs live in `src/engine/positional/constants.ts`, banner-organised, each with its rationale.
8. Levers are mean-zero against MEASURED centres (`src/attributes/centers.ts`), never against 50.
9. A golden update is a reviewed act: run `probe:fingerprint`, paste, explain in the commit.

## Conventions

- Tabs, double quotes, `import type` (`verbatimModuleSyntax`), `noUncheckedIndexedAccess` (guard or assert with a real invariant).
- Module headers state what was wrong or missing before the module existed, not just what it contains.
- No emojis in code. Local-only git, no remote, never push.
- Scratch scripts at the repo root (`scratch_*.ts`) are gitignored: promote into `src/` or delete.

## Layer map

`rng` (sfc32) -> `geometry` (pure trig, TDD 3/4/8) -> `attributes` (raw -> composite seam -> derived vocabulary, centres, claims) -> `player`/`team` (generator, role fit, depth chart) -> `rules/rulings.ts` (laws as pure functions) -> `engine/positional` (state, movement with marks, cuts, help and the leap (6.5), shot/pass/contest models, decision softmax with the two-beat lookahead and clock posture, restarts, fouls, roster procedures, loop with possession re-calls and in-Turn reactions) -> `tactics` (coach identity, archetypes and imprint, coach profile, formations, playbook, play selection with the need curve and counters, fatigue, intel, night form, adaptive plan, the game plan and contingencies) -> `engine/events`/`telemetry` -> `stats` (fold, derived, invariants) -> `pbp` (renderer, box score) -> `replay` -> `calibrate` (bands, harness, probes) -> `league` (state model, phase pipeline, availability, economy, front offices and windows, horizon valuation, coaches, scouting with per-player tendencies, head-to-head tactical memory, familiarity and the learning coach, draft with pick assets, trades with postures and offers, awards; `league/control` is the GameController + Observation, including the plan preview and the commissioner's `editPlayer`, which sits outside `GameAction` on purpose) -> `demo` / `cli` (the GM driver and REPL). See `docs/design/05-league.md` and `docs/design/06-ai.md`.
