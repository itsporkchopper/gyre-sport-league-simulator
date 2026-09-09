# Gyre 3D

Build a complete local browser match-viewing application in `gyre3d/`, consuming
the existing deterministic engine. The sport and physical feed are specified in
`../docs/gyre-technical-design-document.html` and
`../docs/design/04-visual-match-contract.md`. This is a spectator application;
the simulation controls sporting decisions.

The arena is the primary interface. A slate-blue broadcast frame surrounds a
dark teal circular court, chalk markings, brass apparatus and warm stadium
seating. Harbour wears coral, Northgate wears sky blue. Palette: harbor #182d36,
court #29515a, chalk #e9eee9, coral #ef876f, sky #83c9e0, brass #dfbd75.
System humanist sans typography with large tabular scores keeps controls legible.
The user requested a premium real-life television broadcast presentation. The arena fills the viewport; a compact scorebug, network mark, player lower thirds and commentary ticker frame the action. Rosters and statistics open in an optional panel. Controls wrap on phones.

## Requirements

- Separate TypeScript/Vite/Three.js package; no new engine runtime dependencies.
- Seeded match setup, regulation and explicitly labeled exhibition duration.
- Worker-driven incremental match simulation, no blocking whole-match solve.
- Actual geometry constants, clockwise bearings mapped to Three coordinates,
  marked pitch, clock numerals, coping/gates, Collar, Ring, Cinder and Verge.
- A rotating physical Keep, open Window and opposite Spout, roof and Halo.
- Articulated procedural athletes: gait, throws, holds, blocks, gate visibility,
  contrasting Warden armbands, ball on its authoritative trajectory. A held ball
  is the one exception: the engine records possession on the carrier's own
  vertical axis at hand height, which is inside their head, so the rig shifts it
  into the hands that hold it -- under a quarter of a metre in plan, faded in
  with the gather and out through a throw's launch window (`rig/carry.ts`).
- Athletes carry their own momentum. `rig/motion.ts` measures each body's ground
  acceleration and the pose solver leans against it at the real angle, atan(a/g):
  forward out of a start, back into a stop, and banked into the inside of a bend,
  as a rotation of the trunk and a displacement of the hips together. The hips
  themselves are read off the feet -- compression through the support foot's own
  stance, a ballistic arc through the flight, and a vault over the nearest planted
  foot at a walk -- not off the stride clock, which in the broadcast is not the
  clock the feet are actually on. The shoulder girdle trails the pelvis and the
  forearm trails the upper arm by a fraction of a cycle each. A standing athlete
  parks their weight on one hip and swaps, and every athlete with nothing nearer
  to look at watches the play.
- A stride is not the only way a body covers ground. A defender holding an angle
  travels across their own chest with the eyes still on their man, and one giving
  ground travels backwards the same way; both are gaits in their own right, with
  their own step length, support rhythm and feet, and posing either as a run laid
  along the line of travel puts one leg through the other -- when the line of
  travel IS the line between the feet, a swing foot that passes its partner passes
  through it. `rig/gait.ts` carries a posture (how much of the travel is across the
  athlete, how much behind) that widens a slide's base to hold the feet apart,
  bounds its step so the base never opens further than a hip does, keeps a foot on
  the floor, takes the heel strike out of a backpedal, squares the shoulders and
  takes the run's swing out of the arms. Every term is an exact no-op for an
  athlete running where they look. The engine supplies the facing that makes the
  distinction: a marker watches his man until the travel across his chest passes
  what a slide carries, and then turns and races for the ground instead.
- Defenders defend. The engine names five things a defender does (`mark`, `close`,
  `press`, `guard`, `strip`) and publishes the man or the ball each is played
  against with a weight it fades over the approach; before that, one word,
  `block`, and every marker, closer and set Warden was posed as a bystander on a
  formation point. The four duties share a ready stance -- the hips sink, the base
  widens (widest for the Warden), the trunk comes over the feet and the hands come
  up where they can play a ball, which is the guard a slide already carried -- and
  it is gated off the run on the gait's own curve, so a marker sprinting to recover
  is a runner and takes the stance as he arrives. A close-out sets the arms up and
  wide with the one on the ball's side highest; the Warden carries both lower and
  wider, palms open, where the shot comes at the chest. A press is a hand that
  keeps going for the ball at the carrier's chest and coming back short of it, the
  trunk going with the jab, because a strip attempt is a movement and not a place
  to park a hand. A strip is the body that went and got the ball: the hips lunge
  into the carrier's space over the engine's own gather and pull back in with it,
  and both ends of it are the carry. Every term is an exact no-op with nothing to
  defend, and with a weight arriving on any other word.
- Catches are the catch the engine ruled. The engine records on the gather how
  it took the ball -- clean or bobbled, how far out on the reach, which side, how
  far behind the eyes, one hand or two, how hard -- and the rig reads the same
  posture ahead of the contact off the closest approach it is reaching for, so
  the two agree at the handover. A ball from behind the eyes opens the trunk
  further and turns the head to the neck's limit; a one-handed ball keeps the
  far arm out for balance and brings it in over the gather; a hard ball is
  secured after the gather, drawn in against the chest with the trunk giving; a
  bobble (the engine's own gather pops it) is chased from beneath with the hands
  open; a fumble is grabbed after; an interceptor's hand is a snatch, later and
  faster and lower than a receiver's take. Every term is an exact no-op absent.
- Attackers attack. The engine names four things the side with the ball does
  (`shield`, `set`, `show`, `cut`), the mirror of the five above, and publishes
  the presser, the Keep or the carrier each is played against with the same
  faded weight. A shield takes the ball to the far hip -- the carry's side
  becomes a continuous quantity, so the ball crosses the chest on its way and
  the hands hand it over as it goes -- turns its back on the presser so the body
  is between him and the ball, widens and sinks the base, and holds the free arm
  as a bent guard across the front, because a straight arm fending him off is a
  foul (7.3). A set cocks the ball at the throwing shoulder with both hands on
  it, staggers toward the Keep with the weight on the back foot, closes the
  throwing shoulder and takes the eyes off the hands and onto the Window.
  Showing brings both hands up open to the carrier; cutting raises the near hand
  over the stride while the other arm keeps the gait, and the two cross over on
  the athlete's own movement rather than on the word, which the engine changes
  with the pace and the rig never reads. The shot is one word and two shots: the
  published trajectory's range makes a four-metre jab a push from the chest with
  the trunk barely in it and a thirteen-metre lob a tall finish up and out along
  the arc. The release-and-recover is a roll: the hand swings down beside the
  hip and forward, the trunk folds over it and the eyes follow the ball to the
  floor. Same contract as the defence: every term is an exact no-op at nothing.
- Stances arrive in sequence and are held alive. The engine fades one weight
  over the approach and, since the seams pass, over the beats either side of a
  catch, a release and a decision; the rig spends it as three curves, the hands
  leading and overshooting a few per cent, the trunk following, the hips
  arriving last, so a defender arriving on his man is a body arriving and not a
  statue being lowered into place. A held stance bobs on the balls of the feet,
  rocks its weight foot to foot and drifts its hands at the athlete's own tempo
  and phase; a set shooter pumps the ball; a receiver's hands pulse toward the
  carrier and a cutting one's raised hand pumps with the stride. A throw from a
  set leaves from the cocked ball on the set's own stagger, which the throw
  keeps and lets go over its recovery, off the flight's own record of the play
  it left. Every one of these is nothing on a bystander, a runner and an
  athlete in the air.
- Athletes leave the floor. A leap (TDD 6.5) is a hip height the engine rules and
  the rig draws: the step planner suspends the gait, holds both feet against the
  take-off and gathers them under the hips, and lands into a footfall the planner
  carries on from, while the pose takes the arc instead of the gait's hip curves
  and puts the arms up. The crouch that loads a leap and the absorption that lands
  it are the same number going negative.
- A body made of surfaces rather than primitives. Everything but the face is a
  `rig/skin.ts` tube of rings threaded on a curve that is re-solved every frame,
  so the trunk bends at the waist (`SpineCurve`: a Hermite whose end tangents are
  the pelvis' and the chest's own up axes, with the bend spent low down the spine
  and the twist high) and a knee or an elbow is surface rather than a ball parked
  in the gap two cylinder ends leave. Profiles carry their own front-to-back
  scale, because a calf is deeper than it is wide; the rest normals are built once
  and only rotated per frame, which is what a skinned mesh does without the
  skinning. A joint is not the same size open and shut -- two rigid tubes cannot
  fill the corner they make at a hundred and forty degrees, and one that keeps the
  width it had straight comes to a point there -- so the rings inside a fold widen
  with it (`Curve.swell`), and they crowd there, because a ring can only turn a
  corner in the steps it is given. The kit is rings of the same curves -- a jersey hem hanging over a
  waistband cannot open the seam it covers -- and the loose edges of it trail what
  the athlete is doing (`Pose.drape`), because a hem that never answers a cut is
  the clearest tell that the shirt and the athlete are one object. The hands are
  hands: a palm, fingers off the knuckles and a thumb off the radial edge, closing
  by `Pose.handCurl` and turned about the forearm by `Pose.handRoll`, so a carrier
  grips the ball, a blocker plays it with the fingers open and a runner carries a
  loose fist with the palms facing each other.
- Anatomy that pays for itself in the pose. The pelvis drops toward the swing leg
  and the trunk gives some of it back over the leg that is carrying; the arm
  adducts on the forward swing so the hand arrives at the sternum rather than half
  a metre off the athlete's own line; the shoulder girdle rides up with an arm
  going overhead instead of staying welded to the ribs; the foot lands on its
  lateral border, pronates flat and leaves off the inside of the forefoot
  (`Pose.footRoll`), and a slide is played on the edges because the push is across
  the body; the head leads a bank instead of answering it, and sits up the neck
  rather than on its own stabilised axis, so a body leaning into a drive does not
  plant its skull vertically above its ribs. Every athlete also draws their own
  stance, carriage, swing amplitude, elbow, hip/shoulder separation, trunk
  carriage, skull shape and haircut off their id: a squad whose proportions differ
  but whose gaits are identical still reads as one athlete instanced fourteen
  times, because the eye reads motion long before it reads proportion.
- Bodies with give. The ball is the 0.40 bar bladder TDD section 5 specifies:
  its stiffness follows from the inflation and the radius, its damping from the
  restitution, and every contact the engine publishes -- a segment boundary in the
  trajectory, the end of the last one at a hand, the floor or the drum -- becomes a
  compression over the thirteen milliseconds the ball is on the surface and a
  ringing after it, written in closed form against the frame's own time
  (`soft/pneumatic.ts`, `soft/contacts.ts`). Athletes are fourteen capsules read off
  the solved pose (`soft/bodies.ts`); a neighbour, the coping or a hand inside the
  arc of an arm's swing folds that arm in, and the trunk yields off a body leaning
  on it and off the line of a ball the engine rules a miss through it, from the
  engine's own reaction instant (`soft/crowd.ts`, `PoseInput.crowd`). Flesh is a
  mass on a spring hung off the bone: it lags the measured acceleration and rings
  from each footfall, per ring band, with nothing integrated (`soft/tissue.ts`).
  After every athlete has posed, each skin is pressed out of whatever is in it and
  the ball is rebuilt from rest -- cut flat where it is pressed, bulged to hold its
  volume, dented by the hand on it (`soft/deform.ts`, `Skin.deform`). One
  `SoftWorld` runs the pass per bind, with a contact ledger per pass so the live
  feed and the replay inset never see each other's ball. The engine's output is
  untouched: nothing is deflected, moved or claimed. Off, every vertex is where the
  rig put it; "Soft bodies" in settings, `?soft=0` on the URL, and the Player Lab's
  colliders overlay.
- Fifteen selectable camera angles (broadcast, reverse, tactical, overhead,
  skycam, ball, player, chase, Warden, courtside, rail, Window cam, Spout cam,
  long lens, drone) plus drag/zoom orbit, and an auto director (`camera.ts`)
  that scores every angle each frame from a situation analysis and the match
  story under one of four styles, cuts with television grammar (holds,
  hysteresis, no jump cuts, freshness), queues urgent event plays in priority
  order and requests slow-motion replay packages after scores that the host
  runs from the buffer in a picture-in-picture window, over a live feed that
  keeps covering the match. Deterministic in its inputs.
- Pause/play, speed, restart, progress, bounded two-minute instant replay,
  return to latest play, jump forward, and final result/export.
- Scores, Turn and match clock, direction, possession, event feed, team stats,
  selectable rosters and athlete details derived from the same event history.
- Optional arena guide, number labels, ball trail, sound with explicit toggle,
  fullscreen, keyboard shortcuts and responsive controls.
- A composited picture, not a direct render: `render/pipeline.ts` runs
  render -> bloom -> tone map and colour space -> FXAA -> grade
  (`render/grade.ts`: shadow tint, highlight warmth, contrast and saturation trim,
  lens vignette, edge chromatic aberration, sensor grain). Four tiers -- cinematic,
  broadcast, clean, plain -- differ in bloom, grade strength, device pixel ratio and
  shadow-map cost. They are picked by a driver probe, offered as a "Picture quality"
  setting, overridable with `?render=`, and demoted automatically when frames run
  slow (a stalling frame counts eightfold, and each promotion doubles the evidence
  the next one needs, so the tier settles instead of oscillating). There is
  deliberately no ambient-occlusion pass; see the module header for why.
- Generated surroundings, since nothing may be fetched: a gradient sky dome, a
  PMREM environment prefiltered from the arena's own emitters so metals reflect the
  lamps that are actually there, a key/fill/rim rig with additive lamp flares, and
  canvas-baked maps (`render/textures.ts`) for the poured court, brushed brass,
  concrete and the scrolling LED boards. Every map is hashed value noise, never
  `Math.random`, so two boots bake byte-identical textures.
- A venue that fills the frame: two seating tiers with vomitories, a concourse
  facade carrying an upper fascia board, a roof truss and canopy whose inner edge
  clears the widest camera mount's sightline, four floodlight pylons and a
  continuous courtside LED ribbon. `createArena` takes a detail level; `lean` drops
  the upper venue for machines that start on the plain tier.
- Loading, buffering, worker failure and WebGL failure recovery; no fake stats.
- Verification: integration tests for deterministic streaming, seek clamping,
  stale/future state boundaries, mapping, plus production build and browser
  interactions/screenshots at desktop and mobile sizes. Headless Chromium
  rasterises in software, so the flow tests pin `?render=plain`; `npm run look`
  boots the same build at a real tier and saves one frame per angle for judging
  the picture. `npm run pose` does the same for the athlete: the Player Lab is
  entirely URL-driven, so a frame is a query string, and it saves a contact sheet
  of the poses a rig gets wrong -- the stride at three speeds, both ends of a
  throw, a carry, a slide, a block, the top of a leap, the five defensive
  duties and the four attacking ones with the jab, the lob and the roll, and
  the five catches (a bobble, a ball over the shoulder, one hand, a snatch and
  a drop). Two contracts came out
  of what those pictures found and now hold the rig to it: no joint may move
  further between two frames than a limb of that mass reaches (measured against
  the athlete's own pelvis, because a sprinter's hand really does do seventeen
  metres a second past a fixed camera), and no part of the body may pass through
  another -- every point of both forearms against the trunk's own rings and the
  skull, both shoes against each other, each leg against the other and a held ball
  against the athlete's own head, over every clip and three athletes. A third does
  the same for rotation, which points cannot see: a head is a sphere on the end of
  a neck and can spin through a half-turn while its centre moves two centimetres.

## Boundaries

`render/**` owns the picture and nothing else: `pipeline.ts` the pass chain and
the tier ladder, `environment.ts` the sky, environment map and light rig,
`textures.ts` the baked maps, `grade.ts` the look. It reads no match state, so a
change to the grade can never change what is simulated. Presentation-only motion
(the LED boards, the lamp flares) runs off the viewer's own wall clock, which
keeps running while the match is paused and is never read back into engine state.

`match.ts` adapts seeded teams and engine APIs; `simulation.worker.ts` performs
bounded work; `playback.ts` owns replay time/history; `arena.ts`, `athlete.ts`
and `viewer.ts` own presentation; `camera.ts` owns the shot catalogue and the
auto director as renderer-free math; `broadcast/shell.ts` and
`broadcast/shell.css` own the television interface, mounted over a
`BroadcastSource` so the standalone page (`main.ts`, its own simulation worker)
and the franchise app (`franchise/broadcast.ts`, the league worker's fixture)
show the identical broadcast; `style.css` is only the standalone page frame.
The worker captures at 20 Hz using the live API; replay is a sampled live feed,
not the lossless film collector. Event history remains complete. Only state at
or before the playhead may enter stats, commentary or scoreboard. Renderer
animations never write to engine state. Hidden tabs pause instead of catching
up an unbounded wall-clock gap. Final export contains the original request,
seed and engine result. No assets require external network access.

## Evidence baseline

No gyre3d application existed at start. Root typecheck passed. Existing league
changes are preexisting and outside this implementation. In-app browser reports
no available backend; standalone local browser verification is the fallback.
