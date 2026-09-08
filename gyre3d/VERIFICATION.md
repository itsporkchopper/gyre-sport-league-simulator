# Completion audit — 5 September 2026

The implemented scope is the full `gyre3d/` spectator application, with the
user-requested premium television presentation. It is runnable locally and
builds as a static browser application.

| Requirement | Authoritative evidence |
|---|---|
| Separate complete application | Package scripts, locked dependencies, TypeScript config and successful `npm run build` |
| Television presentation | Desktop/phone renders: arena fills the screen; scorebug, network mark, lower thirds, commentary ticker and optional match-center panel |
| Regulation geometry and moving Keep | `arena.ts` consumes engine constants; screenshots show Collar, Ring, Cinder, Verge, coping, clock markings, gate bands, Window, Spout and Halo |
| Animated athletes and ball | `athlete.ts` consumes actual action/visibility/velocity fields; `viewer.ts` maps authoritative ball coordinates and heading; close camera inspection includes held-ball poses and Warden bands |
| Live engine integration | Worker advances in bounded 20 Hz batches, running an interval out in the batch that enters it; complete browser exhibitions visibly pass through play, restarts, intervals and full time |
| Interval rejoin | Browser check enters an interval at 8x and requires the next Turn within seconds rather than the interval's five minutes, with the feed playing again afterwards |
| Seeded setup and repeatability | Browser test restarts the same exhibition and compares complete exports; Node integration test compares incremental and batch events/results within one runtime |
| Cameras and selection | Browser checks main, overhead, selected-player follow, ball-follow and drag orbit; close camera screenshots verify action framing |
| Playback and replay | Browser checks play/pause/speed, ten-second rewind and live edge, and waits for a director replay package to open the picture-in-picture window inside the arena while the status stays Live and the match clock keeps advancing; unit tests cover clamping, bounded retention, prefetch, future-event filtering and that the package rides the reaction shot rather than taking the live feed |
| Score, commentary and statistics | Browser verifies final scoreboard against export and statistics; regression covers terminal events rounded above the final snapshot timestamp |
| Match export | Browser download contains original request, seed, runtime identity and complete result; repeated export is identical |
| Settings and responsive controls | Browser toggles labels/guide/audio; 390×844 phone checks show no horizontal overflow and reachable controls/panels |
| Error handling | Browser blocks the worker and retries successfully; unavailable WebGL shows the graphics error; deliberately losing the actual graphics context shows recovery and retry reloads the arena |
| Documentation | `README.md` contains install, development, production and test commands, controls, architecture and known limits |

## Executed verification

- `npm run build`: passes, including TypeScript checking and worker bundling.
- `npm test`: 6 tests pass.
- `npm run test:browser`: 11 checks pass; two complete identical seeded browser
  matches, a 0–1 sudden-Turn result, no unexpected console errors or exceptions.
- Focused browser checks verify Space, native keyboard timeline seeking and
  entering/exiting fullscreen, ball-follow camera, advancing thirty seconds
  while paused, and WebGL context-loss recovery.
- Parent `node --run test`: all 250 tests in 49 files pass.
- Parent `node --run typecheck`: passes.
- `npm audit` in this package: zero vulnerabilities.
- `git diff --check`: passes.

Screenshots and machine-readable run evidence are generated in `artifacts/`.
That directory is ignored by git and recreated by browser verification.

## Known limits

Art, articulation and audio are procedural and stylized. The live replay is
sampled, with two minutes retained behind the playhead, rather than a lossless
full-match film. Referee ball transfers retain the engine's abstraction.

Reproducibility is scoped to the engine version and JavaScript runtime.
Chromium and Node produce slightly different initial geometry from identical
inputs; the same bundled worker and original source agree within Node. The
browser repeated its complete result exactly. Cross-runtime deterministic math
would require an engine change, which this renderer does not make.

The simulator's existing strict calibration caveat remains documented in the
parent project. No engine balance targets or golden outcomes were changed.
