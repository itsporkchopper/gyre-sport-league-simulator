# Gyre 3D

A television-style 3D broadcast of the Gyre match engine: a full-screen arena,
live scorebug, player lower thirds, commentary ticker, selectable cameras,
instant replay and a match center. Sporting actions come from the deterministic
simulator in the parent repository.

## Run

Requires Node.js 22.12 or newer. From this directory:

```sh
npm ci
npm run dev
```

Open the local URL printed by Vite, then choose **Watch the match**.
To build and serve the production application:

```sh
npm run build
npm run preview
```

The app runs locally without an account, backend, remote assets or API keys.
The Three.js dependency belongs to this package; the engine remains independent.

## The broadcast

- The Foundry is a procedural stadium with crowd seating, perimeter boards,
  floodlights and the regulation marked court. The rotating Keep has actual
  Window and Spout openings, a roof and illuminated Halo.
- Harbour wears coral; Northgate wears sky blue. Both Wardens have contrasting
  armbands. Procedurally articulated athletes follow engine movement and action
  cues. The ball follows its resolved trajectory and gathering motion.
- The broadcast opens under the **auto director**. Every frame it reads the
  situation (a carrier on the break, a shooter standing in the shooting cone, a
  duel under pressure, a stretched or crowded court, a loose ball, a long pass in
  the air, a Warden block) and the match story (the leading scorer, scoring
  runs, a close game late, a blowout, the tempo), scores all fifteen angles and
  cuts only when a challenger clearly beats the shot on air. Television grammar
  is enforced: minimum holds by shot class, maximum holds before an angle goes
  stale, no jump cuts between two close-ups, fresh angles preferred, and a shot
  leaving the hand is the one moment allowed to break a hold. Events queue
  urgent plays in priority order: a score runs Window cam, the scorer, then a
  slow-motion **replay package** of the goal from a fresh angle while the live
  clock holds; fouls go courtside (major fouls add the offender), Still Shots
  to the Window cam, interceptions and Spout collections to the chase camera,
  injuries and sanctions to the player, the Turn's leading scorer into the
  interval. Rewinding switches coverage to replay angles. The on-air note names
  the shot and its reason. Four **directing styles** are available in settings:
  Broadcast (balanced), Cinematic (slow cuts, mounts and long lenses),
  Tactical (wide analytical angles, few close-ups) and Action (tight, fast, on
  the ball). Replay packages can be switched off; they never run while you are
  rewinding, skipping ahead or playing faster than 2x.
- Every angle is also selectable by hand, grouped in the camera picker.
  Broadcast angles: main, reverse, tactical, overhead, skycam. Follow: ball,
  player, chase (outside the subject looking in past them toward the Keep, its
  heading eased over time so a juking player does not swing the lens), Warden
  (over the shoulder of the defending Warden along the line from the ball). Arena mounts: courtside behind the boards,
  the rail riding the coping ahead of the ball, the Window cam in the Window
  aperture turning with the Keep, the Spout cam at its back door, the long lens from the
  far stand, and the drone. Free camera orbits by drag. Select players on court
  or in Match center, then use **Follow** for their camera.
- Pause, replay ten seconds, scrub recent history, advance thirty seconds,
  change speed, or return to the latest simulated play. The replay control shows
  elapsed presentation time, including intervals; the scorebug shows the running
  match clock.
- Match center provides selectable lineups, team statistics and commentary.
  These follow the current replay position, including when rewinding.
- Settings toggles athlete numbers, the shooting guide, ball trails and optional
  synthesized arena audio. New matches accept a reproducible seed and either
  regulation or explicitly labeled exhibition Turns. Repeatability applies to
  the same engine version and JavaScript runtime.
- Full time displays the winner and provides a JSON export containing the
  original request, seed, browser runtime and result, including the complete
  event stream.

Keyboard: **Space** plays/pauses, **Left arrow** replays ten seconds, **F** toggles
fullscreen, **C** and **Shift+C** cycle cameras, **A** toggles the auto director.
In free camera, drag to orbit and scroll/pinch to zoom. Controls adapt to phone
widths. Switching away from the tab pauses playback.

## Verification

```sh
npm test
npm run build
npx playwright install chromium
npm run test:browser
```

The browser test starts its own production preview on port 4173, exercises the
spectator flows and a full exhibition, validates exported results against the
scoreboard, checks the phone layout, and writes screenshots plus
`artifacts/verification.json`. Unit/integration tests cover coordinate mapping,
clock boundaries, bounded replay, prefetch retention, future-event filtering,
and exact incremental/batch result parity.

## Implementation notes

The worker advances the engine at 20 Hz, with speed-aware bounded prefetch.
Simulation work is separate from WebGL rendering. Replay retains two minutes
behind the playhead plus bounded future preparation; event history is complete.
Snapshots are sampled with the engine's interpolation and projectile sampler.
This is a sampled live broadcast, not the engine's lossless full-match film.

The art and animation are procedural and stylized. Referee returns remain the
engine's abstract timed transfers. A WebGL 2-capable browser with hardware
acceleration is required; software rendering can be substantially slower.
Renderer failure and worker failure show recovery instructions in the app.
The engine's documented match-balance calibration limitation remains separate
from presentation; this package does not alter its rules or outcomes.

Browser and Node.js runtimes can produce different match outcomes from the same
request. This was verified by replaying an identical exported request in both
runtimes; source and production bundles matched within Node, while Chromium
diverged. Use the recorded result for exchanging completed matches, and the
recorded seed/request with the same engine and runtime for regeneration.

`DESIGN.md` records the product requirements and module boundaries.

## Franchise mode

The default `/` entry point now opens the complete league management app.
The original exhibition remains at `/broadcast.html`. Both are included in
`npm run build`. Watching a league fixture opens the *same* broadcast as
`/broadcast.html` - scorebug, venue line, auto director, match centre, lower
third and instant-replay packages - mounted from `src/broadcast/shell.ts` over
frames the league worker produces instead of a simulation worker of its own.
The league chrome swaps the studio's seed-and-format form and match export for
a jump to the final whistle and a way back to the league; the transactional
controller worker and IndexedDB persistence are unchanged.

Run `npm run test:franchise` against a local app at port 5178 (override with
`GYRE_TEST_URL`). See the root README for controls and save behavior.
