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

## Soft bodies -- 8 September 2026

The ball, the flesh and the contacts between bodies, ball and wall are deformable,
driven only by what the engine publishes (`docs/superpowers/specs/2026-09-08-soft-body-design.md`).

| Requirement | Authoritative evidence |
|---|---|
| The ball's spring is the TDD's, not invented | `tests/soft-pneumatic.test.ts`: stiffness from inflation and radius, damping from restitution, a 1.8 m drop compresses 25 mm, the contact lasts 13 ms, the ringing decays |
| Contacts are read off the published trajectory | `tests/soft-contacts.test.ts`: floor at a segment boundary, a catch closed out of a vanished flight, the stopped-clock time base, the trail's reset law, the ring memory |
| Bodies have volume | `tests/soft-bodies.test.ts`, `tests/soft-collide.test.ts`: fourteen capsules on the pose's joints, signed distances, a soft push-out that leaves an outside point bit-identical |
| A body yields to what presses on it | `tests/soft-crowd.test.ts`, `tests/soft-pose.test.ts`: a neighbour crowds only its side, the coping crowds a Verge athlete, a ball on the trunk's line yields the trunk from the engine's reaction instant and never for the athlete playing it; the pose with `crowd` absent matches a snapshot written before the term existed |
| Flesh and dents | `tests/soft-tissue.test.ts`, `tests/soft-deform.test.ts`: a footfall rings out by the end of the stance, `Skin.deform` with nothing to do is byte-identical, a pressed jersey moves only the vertices in the band, a squashed ball keeps its volume |
| Live and inset never share a ball | `tests/soft-world.test.ts`: the inset bound to a moment before the bounce sees no squash; a fresh world bound the same way agrees frame for frame |
| A setting and a harness pin | `tests/browser.mjs`: "Soft bodies" toggles without error and `?soft=0` starts unchecked; `tests/playerlab-browser.mjs`: the colliders overlay and the soft pass are lab toggles pinned from the URL |
| The engine is untouched | Root `tests/golden.test.ts` reports the same fingerprint on this branch as on its base commit; the two added constants are read by nothing in `src/` |

Pre-existing on the base commit and not changed here: the root golden fingerprint
test and one procedures test fail on `league-gm` at `59e8105` before this branch,
and `tests/playerlab-browser.mjs` stops at its "Audit all clips" step there too
(the audit reports `lowGather` contact failures, so the notice it waits for never
appears). The lab's soft-body page and toggles were exercised by hand on the
built app instead: `playerlab.html?clip=carry&colliders=1&soft=1` loads with no
console error and both boxes reflect the URL. `npm run test:browser` passes all
fifteen checks on this branch once the harness is serving its own build.

