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
  urgent plays in priority order: a score runs Window cam, the scorer, then the
  long-lens reaction - and over that reaction a slow-motion **replay package**
  of the goal from a fresh angle opens in a **picture-in-picture window** in the
  corner of the frame, so the live feed never leaves the match to show one;
  fouls go courtside (major fouls add the offender), Still Shots
  to the Window cam, interceptions and Spout collections to the chase camera,
  injuries and sanctions to the player, the Turn's leading scorer into the
  interval. Rewinding switches coverage to replay angles. The on-air note names
  the shot and its reason. Four **directing styles** are available in settings:
  Broadcast (balanced), Cinematic (slow cuts, mounts and long lenses),
  Tactical (wide analytical angles, few close-ups) and Action (tight, fast, on
  the ball). Replay packages can be switched off; they never run while you are
  rewinding, skipping ahead or playing faster than 8x, and the window steps
  aside when the match centre is open.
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
- The five-minute interval between Turns is held on screen for a beat and then
  the broadcast rejoins at the restart, the way a television broadcast does.
  Nothing is discarded: the interval is simulated and buffered in full, so
  scrubbing back plays it, and taking any control abandons the jump.
- Match center provides selectable lineups, team statistics and commentary.
  These follow the current replay position, including when rewinding.
- Settings toggles athlete numbers, the shooting guide, ball trails, soft bodies
  (the ball squashes on every contact the engine publishes, athletes yield to and
  dent each other; `?soft=0` pins it off) and optional synthesized arena audio. New matches accept a reproducible seed and either
  regulation or explicitly labeled exhibition Turns. Repeatability applies to
  the same engine version and JavaScript runtime.
- Full time displays the winner and provides a JSON export containing the
  original request, seed, browser runtime and result, including the complete
  event stream.

Keyboard: **Space** plays/pauses, **Left arrow** replays ten seconds, **F** toggles
fullscreen, **C** and **Shift+C** cycle cameras, **A** toggles the auto director.
In free camera, drag to orbit and scroll/pinch to zoom. Controls adapt to phone
widths. Switching away from the tab pauses playback.

## Picture quality

The broadcast is composited, not rendered straight to the canvas: bloom, tone
mapping, antialiasing and a broadcast grade (shadow tint, highlight warmth, a
lens vignette, a trace of edge chromatic aberration and sensor grain) run over
every frame, over a venue lit by a prefiltered environment map built from the
arena's own floodlights.

That has a cost, and a broadcast that stutters is worse than one that is a
little plainer, so it runs on four tiers -- **Cinematic**, **Broadcast**,
**Clean** and **Plain** -- which differ in bloom, grade strength, resolution and
shadow cost. The starting tier comes from asking the graphics driver what it is;
a machine reporting a software rasteriser starts on Plain and also gets the lean
arena (no upper tier, roof or fascia board). From there the pipeline demotes
itself if frames run slow and may climb back once it is confident, without
oscillating. Override it under **Broadcast settings -> Picture quality**, or with
`?render=cinematic|broadcast|clean|plain` on the URL.

To look at the picture rather than test it:

```sh
npm run build && npm run look          # cinematic, into artifacts/look-*.png
node tests/look.mjs broadcast          # or any other tier
npm run pose                           # the athlete, into artifacts/pose/*.png
SPEED=7 node tests/pose.mjs steadyRun side 1.20 1.34   # one clip, one angle, times
```

`npm run pose` photographs the Player Lab, which is entirely URL-driven, so a
frame is a query string. The default is a contact sheet of the poses a rig gets
wrong: the stride at three speeds, both ends of a throw, a carry, a slide, a
block, the top of a leap, the five defensive duties (a mark, a close-out, a
press, the Warden set, a strip), the four attacking ones (a shield, a set, a
show, a cut) with the jab, the lob and the roll, and the arrivals: a mark and a
shield part-way in, and a shot taken from a set either side of the release, each
from the angle that shows what it does. Nothing
in the test suite could see geometry, so a knee through a shin, a seam opening at
the waist or a leap with the arms eight degrees above the horizontal passed every
assertion in it -- all three of those were found this way. Three contracts now hold
what the pictures found: `nothing moves faster than a body can` bounds how far
any joint may travel between two frames, measured against the athlete's own
pelvis; `the body does not pass through itself` puts every point of both forearms
against the trunk's own rings and the skull, both shoes against each other, and
each leg against the other -- as the true distance between the two segments, not
between points at the same height on each, which reported five centimetres of
daylight through a pair of shins that were touching -- and the ball the athlete
is holding against their own skull. `turns no segment faster than the joint
under it can` is the same question about rotation, which points cannot see: a
head is a sphere on the end of a neck and can spin through a half-turn while its
centre moves two centimetres, and a high gather had one doing a thousand degrees
a second; it holds the pelvis, the chest and the head, and the angles the rig
carries as numbers rather than as frames -- the foot's pitch, yaw and roll and
the hand's roll and curl, where a step launched early took a whole push-off in
one frame and the grip a throw opens snapped back onto the idle carriage as the
engine's window closed.

## Verification

```sh
npm test
npm run build
npx playwright install chromium
npm run test:browser
```

Headless Chromium rasterises in software at roughly a frame per second on this
scene, which makes every Playwright actionability check take tens of seconds, so
the flow tests pin `?render=plain`; they verify behaviour, and `npm run look`
covers the picture.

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

All surface detail is generated at boot -- the court grain, brushed brass,
concrete, the LED board strips and the sky -- because the broadcast may not touch
the network. The noise behind those maps is a hashed lattice rather than
`Math.random`, so two boots bake byte-identical textures and a screenshot is
reproducible. `src/render/**` reads no match state at all: presentation-only
motion runs off the viewer's own clock, which keeps running while the match is
paused and is never read back into the engine.

Bodies are posed from the ground up. `src/rig/motion.ts` plans each footstep with
its own immutable liftoff and landing times and measures the athlete's ground
velocity and acceleration; `src/rig/pose.ts` solves the skeleton from those feet
alone. The hips compress through the support foot's own stance and arc through
the flight, so the bob is in phase with the footfalls whatever the planner does
with the timing; the trunk leans against the measured acceleration at atan(a/g),
so an athlete drives out of a start, sits into a brake and banks into a bend; the
shoulder girdle and the forearms each trail the joint above them by a fraction of
a cycle. Standing is a pose too -- the weight parks on one hip and swaps, the
unloaded foot rests on its ball, stance width and carriage are drawn per athlete,
and anyone with nothing nearer to look at watches the play.

Tactical stances also travel through that recorded history. Mark, close, press,
guard, shield, set and show blend from the posture already reached, retaining each
duty's target when another action interrupts it. Cross-body carries pass in front
of the ribs, and a release starts from the visible carry at that instant. The
Player Lab's **Mark / close / press / recover** and **Shield / set / change mind**
clips exercise these handovers; change movement speed to inspect them over a stride.

Receivers ease from a two-handed show into a running signal across walking and
jogging speeds. The gesture has a slower arrival and recovery than defensive
stances, and shares the raised hand by the carrier's bearing. **Show** and **Cut**
previews include entry, hold and recovery before looping; **Show / cut / recover**
combines acceleration, a carrier crossing ahead, an interrupted request and a stop
using the broadcast's recorded motion.

Throws, blocks and strips also have independent timed layers. A short pass can
finish its follow-through after the catch while the passer runs and shows for the
next ball. Contact recovery overlaps the next movement in the same way. Targets
and release posture are recorded in film time, so pause, slow motion and scrubbing
produce the same blend. A new possession takes priority over an old throw.
`src/rig/actions.ts` records these layers; `PoseInput.actions` combines them with
the current gait and weighted tactical stances before solving the skeleton.

A stride is not the only way a body covers ground, and it used to be the only one
the rig knew. `src/rig/gait.ts` now carries a posture -- how much of the travel
goes across the athlete and how much behind -- so a defender holding an angle
slides with the chest square to his man and one giving ground backpedals, each
with its own step length, support rhythm, foot pitch and base. A slide's base is
the load-bearing part: the line of travel is the line between the feet, so the
base widens to the whole excursion a foot makes against the hips, and the step is
bounded so it never opens further than a hip does. The engine decides which gait
it is by deciding where an athlete looks: a marker watches his man until the
travel across his chest passes what a slide carries, and then turns and races for
the ground. Athletes also leave the floor. A leap is a hip height the engine rules
(TDD 6.5) and the rig draws: the planner suspends the gait, holds the feet against
the take-off, gathers them under the hips and lands into a footfall it carries on
from, while the pose takes the arc rather than the gait's hip curves. The player
lab has a clip for each of them.

The body itself is surfaces rather than primitives. `src/rig/skin.ts` is a tube of
rings threaded on a curve that is re-solved every frame, and everything but the
face is one: the trunk bends at the waist on a spine whose bend is spent low and
whose twist is spent high, a knee and an elbow are surface rather than a ball
parked in the gap two cylinder ends leave between them, and each ring carries its
own front-to-back scale because a calf is deeper than it is wide. The rest normals
are built once and only rotated per frame -- what a skinned mesh does, without the
skinning. The kit is rings of the same curves, so a jersey hem hangs over a
waistband rather than meeting it at a seam that can open, and its loose edges
trail what the athlete is doing. The hands are hands, and they grip, contest or
close into a loose fist depending on what the athlete is doing with them.

The anatomy pays for itself in the pose: the pelvis drops toward the swing leg and
the trunk gives some of it back over the leg that is carrying, the arm adducts on
the forward swing so the hand arrives at the sternum, the shoulder girdle rides up
with an arm going overhead, the foot lands on its lateral border and pronates
flat, and the head leads a bank rather than answering it. Each athlete draws their
own stance, carriage, swing, elbow, hip/shoulder separation, skull shape and
haircut off their id, because a squad whose proportions differ but whose gaits are
identical still reads as one athlete instanced fourteen times.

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
third and the picture-in-picture instant replay - mounted from
`src/broadcast/shell.ts` over
frames the league worker produces instead of a simulation worker of its own.
The league chrome swaps the studio's seed-and-format form and match export for
a jump to the final whistle and a way back to the league; the transactional
controller worker and IndexedDB persistence are unchanged.

Run `npm run test:franchise` against a local app at port 5178 (override with
`GYRE_TEST_URL`). See the root README for controls and save behavior.
