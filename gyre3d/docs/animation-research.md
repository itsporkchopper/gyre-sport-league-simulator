# Player animation cycles and keyframes

Research date: 2026-09-05. Scope: the actual Gyre broadcast rig and Player Lab. Sports references inform body mechanics; the Gyre engine remains authoritative for position, possession, ball trajectory, release time and contact events.

## Findings that change the implementation

The initial procedural rig improved anatomy and reach, but passing its position tests did not establish credible animation. An independent code investigation measured the following baseline before cycle corrections:

| Issue | Evidence | Required change |
| --- | --- | --- |
| Excessive cadence | `pose.ts` used one 1.3 m full stride at every speed: 129, 369 and 646 steps/min at 1.4, 4 and 7 m/s | Increase stride length as well as cadence with speed; accumulate phase at replay capture boundaries |
| Run behaves like a walk | At 4 m/s, duty factor was .54: 8% double support, no flight | Separate walking and running support profiles |
| Loops jump | For the audit player, 4 s run wrapped with .330/.306 m foot jumps; sprint .547/.570 m | Loop on whole gait cycles, not arbitrary wall-clock durations |
| Releases snap | Lab pass release jumped the hands .937/.549 m and head .262 m; recovery jumped the throwing hand .855 m | Maintain position continuity through the exact release and blend recovery |
| Gather preview misrepresents the engine | Engine gather uses linear interpolation over .25 s; lab used a 1.15 s smoothstep | Share the authoritative gather timing and interpolation |
| Reach direction snaps | Hard direction change at .3 m ball radius moved the head .544 m in a low side gather | Use continuous directional blending |
| Contact checks are incomplete | Constant-speed straight stance had effectively zero world slip; speed changes, turning and sub-.6 m/s amplitude scaling were not protected by stored contact anchors | Measure world velocity during stance, especially across transitions; do not claim all foot sliding is solved |

Relevant source: `src/rig/pose.ts`, `src/rig/motion.ts`, `src/playerlab/clips.ts`; engine timing: `../../src/engine/live.ts`, `../../src/engine/positional/ballMotion.ts`, and the release paths in the positional engine. These measurements describe the initial implementation, not the desired final result.

## What the references establish

### Locomotion needs recognizable weight-bearing poses

Blender's classic walk-cycle example identifies contact, recoil, passing and high-point poses, mirrored for the opposite step. These are useful authoring landmarks, not four equally timed universal biomechanical events. [Blender walk-cycle tutorial](https://docs.blender.org/api/htmlI/x8053.html).

Walking and running need different vertical motion. The walking center of mass rises as the body passes over the supporting leg; the running body compresses during stance and rises into flight. Ordinary walk cycles retain support; ordinary running cycles include flight. These are reference patterns rather than a claim that every specialized human gait fits a single template. [University of Waikato running gait chapter](https://researchcommons.waikato.ac.nz/server/api/core/bitstreams/f8717547-b713-4d87-bfd7-2edc68f05139/content).

Speed equals full-stride length times full-stride frequency. Dorn, Schache and Pandy measured speed-dependent changes in both length and frequency, with shorter contact times at higher running speeds. This rules out making sprinting by simply playing the same short stride faster. Their measurements are an experimental reference, not coefficients to copy into a differently proportioned model. [Original study, Journal of Experimental Biology](https://journals.biologists.com/jeb/article/215/11/1944/10883/Muscular-strategy-shift-in-human-running).

### Contact is a constraint over an interval

A low foot can still slide. During a stance interval, the planted contact point should remain fixed in world space while the root advances. Footskate cleanup operates on those plant constraints. [University of Wisconsin implementation and paper](https://research.cs.wisc.edu/graphics/Gallery/FootskateSolver/).

Daniel Holden's implementation preserves source poses while correcting a leg chain, uses contact labels and locks a toe target, and blends transitions into and out of contact. He also cautions against forcing excessive knee flexion merely to satisfy locking. For this rig, that means heel/toe orientation, reach limits and a stance-velocity readout matter alongside sole height. [Inverse Kinematics and Foot Locking](https://theorangeduck.com/page/inverse-kinematics-foot-locking).

### Throwing and catching involve the whole body

IHF teaching material describes catching with extended arms followed by elbow flexion to absorb the ball. Low catches use a different hand orientation. A basic overarm pass coordinates an opposite-leg step, torso rotation, shoulder motion, arm extension, then wrist/fingers and follow-through. Handball is a useful mechanical reference for Gyre's small-ball overarm actions; it does not define Gyre's rules or ball path. [IHF Teaching Handball, passing and catching, p. 66](https://www.ihf.info/sites/default/files/2020-03/H%40S_Booklet_1.pdf).

For an elevated shooting reference, Jr. NBA teaches coordinated knee/arm extension and a held wrist follow-through. This informs silhouette and sequencing; it does not justify adding an unmodeled jump or replacing Gyre's throw with a basketball shot. [Jr. NBA shooting](https://jr.nba.com/shooting/).

### Transitions must preserve phase and timing

Epic documents matching animation samples to movement distance and synchronizing related clips using named foot-contact markers. We can apply those concepts in Three.js without introducing Unreal or another runtime. [Distance matching](https://dev.epicgames.com/documentation/en-us/unreal-engine/distance-matching-in-unreal-engine), [marker synchronization](https://dev.epicgames.com/documentation/en-us/unreal-engine/animation-sync-groups-in-unreal-engine).

Blender distinguishes linear, constant and curved interpolation. Smooth interpolation is useful for body arcs, but an eased foot trajectory during a planted interval creates speed mismatch. Likewise, interpolation cannot repair a wrong release endpoint. [Blender keyframe interpolation](https://docs.blender.org/manual/id/5.1/animation/keyframes/introduction.html).

## Proposed keyframe sheets

The normalized percentages below are **authoring starting points**, not timings measured from motion capture. Final contact and lift-off markers must agree with the chosen speed profile. A full stride means one left contact to the next left contact; a step is half that cycle. Store seconds/phase internally and use frames only as an inspection display.

| Motion | Ordered keys | Main inspection targets |
| --- | --- | --- |
| Walk | Left contact → loading/down → passing → heel rise/push-off → right contact; mirror for completion | Weight shifts onto support foot; swinging knee clears the planted leg; heel-to-toe progression; opposite arm swing |
| Run | Left contact → compression → toe-off → flight/recovery → right contact; mirror | Shorter contact, visible flight, shin folds behind, leg reaches forward before landing, body compresses at support |
| Sprint | Same contact order with longer stride and faster cadence | Increased swing recovery and arm drive; no frantic short-step shuffle |
| Carry | Locomotion keys underneath a ball-contact layer | Hands track the real ball while hips/legs continue the gait; head clears the ball |
| Pass / wall pass | Preparation if known → exact release → extension → follow-through → recovery | Torso/shoulder/elbow coordination; continuous release hand position; distinct recovery instead of a pose switch |
| Shot | Set if known → extension/release → elevated follow-through → recovery | Clear release silhouette and hand direction; no invented sporting jump |
| Low gather | Reach/contact → absorb → transfer → hold | Foot support, hip hinge/crouch, fixed limb lengths, no hand detachment during the engine's .25 s gather |
| High gather | Reach → absorb → settle to hold | Head clearance and elbow articulation without moving the ball to suit the rig |
| Block | Ready → reach/contact → recoil → ready | Contact with the sampled ball, appropriate arm selection, no two-second frozen overhead pose |
| Start / stop / turn | Establish support → transfer weight → next contact | No phase reset, planted-foot skating, or rotation around a foot that should already be released |

A useful walk authoring worksheet is 24 frames at 24 fps: frames 0/3/6/9 for left contact/down/passing/up, 12/15/18/21 mirrored, and frame 24 equal to frame 0. This is an example blocking sheet. Playback excludes the duplicate endpoint. A 60 fps renderer interpolates the resulting curves; it does not require 60 separately authored poses.

For releases, use event-relative keys rather than fixed global frames: release at 0, early follow-through around +.08 s, extension around +.16 s, recovery completed by the production action boundary near +.35 s. These offsets are proposed starting values. The engine currently emits release immediately when it decides the action: there is no exposed pre-release intention to animate honestly. A lab preparation preview must be labeled as a preview; broadcast anticipation requires an actual scheduled engine action, not guessed future play.

## Player Lab requirements derived from the research

- Named keyframe buttons plus previous/next key and exact frame stepping.
- Separate time, full-stride phase, movement speed and playback rate.
- Contact strips for both feet; heel/toe heights and planted-point world velocity.
- Position and velocity continuity at loop boundaries and action transitions.
- Front, side, rear, overhead and close foot cameras; skeleton, joint dots, mesh and foot paths.
- Release/contact markers tied to engine clocks. Match-time gathers must not use presentation time during stopped-clock procedures.
- Captures that store action, speed, phase, camera and exact ball target. Rewinding must reproduce the same pose without relying on previous render frames.
- An audit that reports reach errors and collisions through the full curve, not only the endpoints. Separate numerical contact checks from visual-quality review.

## Reference motion data and practical next step

CMU supplies walking, running and basketball motion capture. Subject 102 lists running straight, running without a ball and turning; subject 6 contains dribbling and shooting. These are suitable visual/timing references before retargeting a handful of carefully selected clips. No motion files were imported or retargeted in this research. [CMU database](https://mocap.cs.cmu.edu/), [subject index](https://mocap.cs.cmu.edu/subjects.php), [basketball subject 102](https://mocap.cs.cmu.edu/search.php?subjectnumber=102).

CMU allows use in projects and commercial products but prohibits selling the raw data itself, including converted data. It also notes noisy toe/hand tracks and that finger/thumb channels were not captured. Therefore this data does not solve ball grip or finger animation automatically. [CMU usage and data notes](https://mocap.cs.cmu.edu/).

Recommendation: correct cycle timing, event alignment and transitions first; then use selected motion-capture references to refine silhouettes, torso rotation, foot roll and wrist articulation. Higher mesh detail will not hide an incorrect contact rhythm or a discontinuous release.

## Corrections applied to the rig (2026-09-06)

The cycle work above fixed timing, contact rhythm and release continuity. What it
did not fix was the body itself, and that is what the poses still read as wrong.
Three omissions accounted for nearly all of it.

| Omission | What it produced | Correction |
| --- | --- | --- |
| The trunk had no orientation. `solvePose` returned points only, and the hips and shoulders were fixed offsets on the athlete's heading | Legs scissored in one plane under a torso square to the direction of travel at every phase. No pelvic rotation, no shoulder counter-rotation, no list toward the swing leg | `Pose` now carries `pelvisQuat`, `chestQuat` and `headQuat`. Hips ride the pelvis frame, shoulders ride the chest frame, and the mesh takes the orientations, so a stride actually turns the body |
| Arms were IK'd to a point hanging below the shoulder, swung only in `z` | The lead arm straightened and reached out in front at chest height; the hand rose above the shoulder at speed. There was no elbow angle to speak of, only whatever the target distance implied | Arms are built by forward kinematics — shoulder flexion, abduction, humeral rotation, a real elbow angle — then converted to an IK target so bone lengths stay exact. Flexion and elbow are separate speed curves, with a short folded forward swing and a long opened backswing |
| Every stationary pose was the same locked mannequin | Feet 18 cm apart, knees straight, arms pinned to the ribs, and nothing moved while `speed` was 0 | A ready base: 35 cm stance, toe-out, knee flexion, elbows clear of the ribs. Breathing, settle and weight shift are driven from `input.time` and the player's own phase, so they stay stateless and deterministic and never touch foot placement |

Two further consequences of the engine's own conventions had to be absorbed
rather than argued with. A held ball sits at `BALL_HAND_HEIGHT` on the athlete's
own vertical axis, which is exactly where a standing head is; the trunk now
leans off a ball that is both close and high, and a bounded neck relaxation
turns the head out of the remaining overlap. And a release has no wind-up to
animate, so the throw is posed at the instant the engine gives: trunk laid back
and rotated over a staggered base, throwing shoulder into the aim, whipping
forward through the follow-through into the recovery blend.

Reaches are no longer a table of cases. The trunk hinge is solved by
intersecting the arc the shoulders sweep with the sphere of a comfortable arm's
length from the ball, so a floor gather, a chest carry and an overhead catch all
come out of one continuous solve, the trunk stops moving as soon as the arms can
cover the distance, and it never folds past a target that was close to begin
with.

## Second correction pass: the throw and the stride (2026-09-06)

The first pass fixed the trunk's orientation, gave the arms real joints and replaced
the locked mannequin. What it did not fix was any of the *motion*: measured against
the rendered frames rather than against the tests, a release never came forward and a
run never opened up. Six defects accounted for it.

| Defect | Measurement | Correction |
| --- | --- | --- |
| A release was posed by the reach solver, which stands the shoulders a comfortable arm's length off the ball. The engine parks the release point on the athlete's own vertical axis, so the only solution is to lean away from it | The chest sat .333 m *behind* the pelvis at the release and stayed there, to the frame, through .12 s. There was no forward phase anywhere in the throw | A release now has its own trunk: hips already open with the shoulders closed on the ball, the chest whipping through the aim and flexing over the front foot, then the unwind. The chest passes .22 m in front of the pelvis |
| The reach solver's `want` floor of .30 m was larger than the distance from the shoulders to a ball held at face height, so it moved a trunk that was already in the right place -- and the branch it chose to do that with laid the trunk back | Standing hold: chest .250 m behind the pelvis for a ball the athlete is simply holding | The floor only has to keep the ball out of the chest (.18 m); the ceiling is what protects the arms. The same hold now sits .098 m off vertical |
| Both arms in the throw were placed at chest-local offsets, and a throwing chest is turned far enough that "in front" is not | The free hand sat .47 m *behind* the athlete for the whole release | Both arms are built on the aim frame: ground bearing, lateral, and the aim vector itself. The free hand leads toward the target and is pulled to the ribs |
| The release replaced the carry instead of leaving it | Hold to release, in one frame: head .434 m, chest .351 m, free hand .480 m, feet .240 m | The carry is solved first and blended out over .13 s; the head's deference to the ball fades over .05 s, as the ball itself does. Every joint now matches to within a millimetre at the boundary, and to 2 cm where the action ends |
| The swing foot rose on a symmetric arch, so it was still a quarter of a metre up while it was already reaching forward | Peak lift .480 m at 4 m/s, still .27 m at 85% of the swing | The arch is skewed early and closed before the landing: .30 m peak at 4 m/s, under a third of it left at 85% |
| The stance was split evenly around the hips, planting a running foot on a nearly straight leg well out in front | .425 m ahead at contact at 4 m/s | `footLead` -- shared by the pose solver and the production footstep planner -- lands a runner at .36 of the stance and pushes the rest behind. The stance travel is unchanged, so the planted foot still holds still in the world |

Two amplitude corrections went with them. Forward shoulder flexion of eighteen
degrees under a seventy-degree elbow swung the hand half a metre out in front at
navel height, which is a speed-walker: the hand now rises to 1.29 m at 4 m/s against
a 1.49 m shoulder. And the head's ball-avoidance is now applied by fading the
*finished* rotation rather than the crowding that drives it, because scaling the
input to an iterative constraint that stops as soon as it is satisfied is not a
smooth function of the scale, and the head jerked as the term died.

The one thing still not animated is anticipation. `HeldAction` is `hold`, `carry` or
`releaseRecover`; a pass or a shot is executed at the instant it is decided, with
`releaseT` equal to the tick's own time. The replay buffer does hold frames beyond
the playhead, but reading them would make the same match render differently live and
scrubbed, so it is not used. A throw therefore does all of its rotation after the
ball has gone, and the windows are spread across the .35 s the engine gives the
action rather than crammed into its first tenth.

Not addressed here: the block still plays a generic two-arm raise rather than
reaching for the sampled ball, and the engine's held-ball height keeps a carrier's
hands beside their own head at every speed.

## Third correction pass: the carry (2026-09-06)

The first pass gave the body joints and orientation; the second fixed the throw and
the stride. Neither touched the carry, and the carry was the worst pose in the game.
It had one cause, named at the end of the second pass and not acted on: the engine
records a held ball at `BALL_HAND_HEIGHT` on the carrier's own vertical axis, and the
rig posed that point literally.

| Defect | Measurement | Correction |
| --- | --- | --- |
| Both hands were welded to the possession point, which is exactly where a standing head is | Hands at 1.685 m and z within 3 cm of the spine at every speed from 0 to 7 m/s; head shoved .25 m forward and .08 m sideways for the whole carry to clear a ball inside it | `rig/carry.ts` holds the ball where a hand can be: cradled at the chest standing, tucked to the carrying side at the ribs running. Head-to-ball clearance .265 m -> .46-.62 m, and the head comes back onto the spine |
| A carrier had no arm swing at all | .001 m of hand travel over a full cycle at 7 m/s, against .908 m running free | One hand keeps the ball at every speed and the other lets go as the athlete breaks into a run. The free arm now swings .87 m at 7 m/s; a walk still carries with both hands |
| The reach solve assigned the trunk outright, replacing the gait's | Zero pelvic rotation and zero shoulder counter-rotation under legs that were still running; the `carryTurn` clip was pose-identical from 0 s to 8 s through a 90-degree turn | A ball now claims only part of the trunk, and less of it at speed. Shoulder counter-rotation is back at .04-.09 m through the cycle, and the chest leads the pelvis at pace |
| The trunk chased the rig's own presentation | The bearing and the crouch were read off the offset point, so a tucked ball turned the athlete toward their own ribs | The rig's offset never feeds back: bearing and crouch come from the engine's point, the metric reach from the presented one |
| A throw jumped the ball to the release origin | The carry held the ball at the chest and the trajectory started on the axis at 1.7 m | The shift is faded out over the throw's .13 s launch window, in the pose and on the drawn ball alike. Every joint and the ball match to within a millimetre at the release frame, at rest and at 4 m/s |
| The deepest part of a gather came up faster than the ball did | Head at 13 m/s against a ball moving 6.6 m/s, in a single-frame spike, because the hip hinge was pinned at its 1.05 rad clamp | The clamp opens to 1.30 rad, which a floor pickup genuinely needs. The peak is now 11 m/s and no frame exceeds 1.6x the one before it |
| A block played one generic overhead raise | The same pose whatever the ball did, and a 1.2 m arm drop whose fastest part was in the middle of the .25 s window | The block is posed against the ball the engine says was touched: near arm leading, trunk and gaze turning into it, and an eased recovery that reaches the ready stance exactly at the .25 s boundary |

The offset is presentation and nothing else. The engine's point is unchanged, and the
displacement in plan stays under a quarter of a metre -- well inside the .55 m the
engine itself treats as "at the player" for a contact. One value serves the rig and
the ball mesh, so the ball and the hands cannot disagree: `Pose.carry` is where the
hands have it, `Pose.ballShift` is what the ball mesh adds to the engine's point, and
the broadcast, the Player Lab and the lab's own audit all read them.

Not addressed here: the engine still emits a release at the instant it decides the
action, so there is no anticipation to animate, and a gather is still a .25 s linear
interpolation that the athlete has to follow at six metres a second.

## Fourth correction pass: the second derivative (2026-09-07)

The first three passes gave the body joints and orientation, fixed the throw and the
stride, and rebuilt the carry. All three were judged from single frames -- the pose
sheet, the audit, the tests -- and every one of those is blind to the thing the eye
actually reads as "cheap", which is not a pose at all. A frame of a stride can be
flawless while the frame either side of it costs the knee eleven metres a second of
reversal. Smoothness is the second derivative of a pose, and nothing in the suite could
see it.

`node --run probe:motion` is that instrument. Four readings, all taken off the
production path (recorded footfalls, the path the broadcast draws): joint flexion
against the running literature; the worst joint speed and **acceleration** at 120 Hz,
per clip, with the joint and the timestamp; how much of a swing is spent pinned at the
leg's own length; and how far the solver moves a foot the planner put on the floor.
Everything below was found with it.

**The knee is the amplifier, and the hips are the cause.** Near full extension a knee
sits seven centimetres off the line between hip and ankle, so one millimetre of leg
length is three millimetres of knee. Every worst acceleration measured anywhere in the
rig was a knee on a frame something small had happened to the hips. Chasing the knee is
chasing the wrong end.

| Defect | Measurement | Correction |
| --- | --- | --- |
| The swing arch was a sine of `u^(1/k)`. A power below one has an unbounded slope at zero, and a gate over the first six per cent of the swing was there to cover for it | A foot at four metres a second spent 56% of the arch's height inside the first 6% of the swing: ten metres a second of foot, seventeen hundred m/s^2, right after toe-off. At a sprint, twenty-eight metres a second | Two quintic eases either side of the peak. Same peak, same place, same low foot before the landing, at a third of the speed and a twentieth of the acceleration |
| The hips took the flight rise off how far the LEADING foot had run past its landing point, which starts long before the other foot has finished pushing | The hips bought all five centimetres of the arc while a foot was still down, could then not be reached, and the solver hauled the planted foot up off the ground -- a fifth of a metre of it by the end of a canonical stance at 4 m/s | Flight is read off the LOWER of the two feet, which is the one quantity that IS the athlete being off the floor, and is exactly zero whenever either foot is down. Rounded where the two cross, and proportional rather than clamped, so the arc is a hump rather than a plateau with a ramp at each end |
| Both hip curves are zero at toe-off by construction, which puts the pelvis at full standing height on the one frame a foot is half a metre behind it and up on its toe | Three centimetres came out of `drop`, and all three were handed back on the single frame the contact flag cleared: six centimetres of shoulder in one frame | `sunk`, how far behind the athlete the rearmost foot is whether it is down or not, keeps rising through the last of a stance and falls as the swing brings that foot home. One continuous quantity across a boundary where the flag is a step |
| Every limit in the solver was a `Math.min`. A limit reached rather than approached is one the body arrives at all at once | A swing leg spent a fifth of every stride pinned at exactly its own length; the correction that put it there was seven metres a second of foot on the frame it fired | `softCap` matches the identity in value, slope AND curvature where it engages, so the frame a limit starts to bite costs no acceleration at all. `HIP_GIVE` could rise to .03 because of it: what it bounds is a displacement rather than a jump |
| `stance` is zero when nothing is planted, which costs nothing in an ordinary stride and everything in one cut short | An athlete leaping out of mid-stance had 4.5 cm of compression on one frame and none on the next; the pelvis went up six centimetres in a frame | Each foot carries its own stance clock and its own share of the weight -- how much floor it still has, not what its flag says -- and the compression is whichever is deeper |
| The stride's flight arc was read off how far the feet are from the FLOOR, and a leaping athlete's feet come up because the hips did | The hips were paid a stride's arc a second time on top of the leap's own: 86 mm of pelvis in one frame at a take-off | Clearance is measured against the hips, which is the height off the floor exactly for anyone who is not leaping |
| `stride * duty` is a distance the leg has to span, and nothing checked that it could | Between 1.4 and 2 m/s the trailing foot was asked for 56 cm where the leg reaches 49; the leg spent the last frames of every stance in that band locked dead straight | The duty cycle is capped by `stanceSpan`. At a walking pace it lands on the .62 a walk was authored with -- the leg was sized against that stance -- so it changes nothing but the hole |
| The leap's arm raise was keyed on hip height plus hip RATE, and the engine's `leapHeightAt` is a bare parabola with no crouch, so the rate is largest on the frame the feet leave | The whole raise happened in 130 ms of a 600 ms leap: 1.5 m of hand at eighteen metres a second, the fastest thing in the rig by a factor of two | The band is the ascent and the rate keeps a twelfth of its weight. A smoothstep has zero slope where the hips are quickest |
| Posture is a direction, and a velocity passing through zero has none -- which is what a slide reversing does | `sideways` read 1, 0, 1 across a hard cut, and a defender dropped their guard and pumped their arms for two frames | The track settles the posture over a tenth of a second and publishes it. Absent, the solver reads `moveDirection` exactly as before |
| The step planner let a foot leave before its partner was down whenever `run` was set, which is true of a slide at four metres a second | Single frames with both feet up in a gait whose duty cycle leaves no airtime, read by the pose as a whole stance ending: 45 mm of pelvis up and back inside three frames | The condition is the gait's own airtime. A gait with no flight phase never has one |
| The elbow floor was written down rather than derived | .26 m is the hand-to-shoulder distance at 132 degrees of flexion, well short of what an elbow shuts to, and it pushed a carrying hand eight centimetres off its own ball whenever a turn brought the shoulder round | The law of cosines on the two segments at 145 degrees |

Worst joint acceleration at 120 Hz, m/s^2, per clip, before and after:

| | before | after | | before | after |
| --- | --- | --- | --- | --- | --- |
| walk | 947 | 820 | slide left / right | 144 / 149 | 144 / 149 |
| jog | 952 | 459 | slide and reverse | 1658 | 923 |
| run | 1339 | 456 | backpedal | 674 | 226 |
| sprint | 1759 | 853 | slide, then open up | 1461 | 974 |
| accelerate | 1272 | 660 | left turn | 1542 | 966 |
| brake | 1344 | 495 | right turn | 1466 | 979 |
| start / stop | 1164 | 716 | carry through a turn | 1531 | 981 |
| running leap | 1746 | 1063 | standing leap | 1067 | 768 |

The solver no longer moves a foot the planner put on the floor in any clip -- the worst
correction anywhere is now zero, against 24.7 mm through a turn before this work -- and
the stance knee stops locking: 7 degrees of floor at a run and a sprint before, 33 now,
inside the reach budget's band at every pace, with the swing peak still at 111 and 124.

Three things were added rather than corrected, because measuring the rig this closely
made their absence obvious. A running athlete did not breathe at all -- the idle's
respiration is gated out the moment one moves -- and now heaves on the stride rather
than on a clock, one breath to two of them, which is the coupling every distance athlete
falls into and also the reason a running cycle no longer closes on itself. The carriage
wanders slowly, counted in strides so the lab's four-stride loop still closes exactly,
because a cycle repeated to the millimetre reads as machinery inside about three of
them. And the trunk had no sagittal oscillation whatsoever: its forward lean did not
move by a hundredth of a degree from one end of a steady run to the other, where a
running trunk flexes three or four degrees as it takes the weight and gives it back
through the drive.

**Not addressed, and now understood.** The relief for an over-extended leg is paid by
the hips while a foot is planted (bounded by `HIP_GIVE`) and by the foot once it is not
(bounded by `SWING_RISE`), and the two are not the same size, so the frame a contact flag
clears still hands the foot about thirty millimetres of rise. It is the largest single
artefact left and it is at every toe-off in every clip. Four attempts:

1. Weight the hips' claim by how much floor the foot still has. Worse: a foot that has
   just left the floor falls behind the body faster than the weight fades, so the hips
   are pinned at their limit and released later and harder (7.4 m/s of pelvis).
2. As above but capping before weighting, and only for a foot behind the hips. Same.
3. Ramp the foot's rise in with the lift. Worse: the rise is a large number and the ramp
   a small one, and the product is worse than either (50 mm of pelvis in a frame).
4. Ramp the LIMIT rather than the correction -- loose at the floor, so the leg the hips
   left is already inside it and the boundary frame costs exactly nothing, tightening to
   the swing limit as the foot clears. This is the right shape and it fails for a
   different reason: a loose limit early in swing lets the leg approach full extension,
   which is precisely where the knee sits five centimetres off the hip-ankle line and
   amplifies any change in leg length by three. Every knee in the rig went from 441-978
   to 1100-1300 m/s^2.

Which leaves the trade explicit. A swing leg must be kept off full extension at all
times, so its limit cannot be loosened at the boundary; and the geometry genuinely puts a
PLANTED leg near full extension at toe-off -- holding it to the swing limit instead would
need the duty cycle at four metres a second cut from .34 to .227, which is a different
gait, not a smoother one. So either the foot steps thirty millimetres on one frame or
every knee wobbles for the whole stride. Thirty millimetres of foot is the better trade,
and it is what the rig does. Undoing it properly needs state -- the relief the hips were
giving at the instant of release, carried forward and faded -- which `solvePose` does not
have and should not grow for this.

## Fifth correction pass: reacting to a ball that has not arrived (2026-09-07)

Every pass before this one asked what the body does. This one asks what it does
*because of something that has not happened yet* -- and the answer turned out not to
need any invention at all.

Nobody on the floor reacted to a ball in flight. The contest pose is keyed on the touch
the engine rules, and a touch is ruled at the instant the hand meets the ball, so the
arms went up over the tenth of a second AFTER the contact -- an athlete reaching for a
ball that had already gone -- and every other athlete the ball flew past stood with
their hands by their hips. The third pass wrote "there is no exposed pre-release
intention to animate honestly", and for a *release* that is still true. For a ball
already in the air it is not: `FlightState.trajectory` is analytic, authoritative and
published, so the presentation can read where the ball will be exactly as the engine
reads it, with the engine's own sampler, and `flight.hands` carries each athlete's own
reaction time -- when the engine says their hand may start moving.

`rig/contest.ts` is that reader. What it returns is a reaction, not a play: the path is
untouched, no contact is claimed, and an athlete who reaches and misses is drawn
reaching and missing, which is what the engine said happened. Measured over a full
match: 883 flights, 78% of them now drawing a reach from somebody, on half a per cent
of athlete-ticks. That is the difference between a floor that reacts and a floor that
waves.

Two engine quantities were published to make it possible, both read-only and both
alongside `lift`, which is the other engine number the rig exists to draw:
`players[].fatigue` and `ball.flight.hands`.

**Fatigue.** The engine has always known how tired every athlete is and it reached the
picture only through the speed cap. A tired body does not simply move slower: it carries
itself lower, leans further over the work, stops driving the arms and breathes harder,
and nothing in a velocity says any of that. Measured across a full match, fatigue sits
around a tenth and reaches about a third in the last minutes of a Turn, so that band is
what the curves are written against rather than the nominal nought-to-one.

| fatigue | trunk lean | hip height | hand travel | shoulder rise |
| --- | --- | --- | --- | --- |
| 0.00 | 12.0..17.8 | .888..0.975 | 0.794 m | -50.5 mm |
| 0.20 | 13.7..19.9 | .877..0.964 | 0.721 m | -46.0 mm |
| 0.35 | 15.4..22.1 | .866..0.953 | 0.631 m | -40.8 mm |

**What the reach exposed.** Every seam below was already in the rig; a ball arriving at
an athlete is simply the first thing that drove them hard enough to see.

| Defect | Measurement | Correction |
| --- | --- | --- |
| A bearing wraps at a half turn and a clamped look answers by flipping between its stops | A ball passing directly behind an athlete swung the head ninety-two degrees between two frames, and the trunk fourteen each way on alternate frames | Both are let go at a half turn. Which way to turn for something square behind you is not a question with an answer, and the head coming back to centre is what losing sight of something looks like |
| The gaze reached .55 of the way to a forty-six-degree clamp | Twenty-five degrees of head for a ball anywhere on the floor. That is not watching the play, it is noticing it | A neck turns seventy or eighty. Standing, the head now reaches 61 degrees at a ball 120 degrees off, and the shoulders take what the neck cannot -- but only for a ball far enough away to have a bearing, because something two metres off sweeps ten radians a second going past |
| Which arm is the near one was a step on the sign of the ball's lateral position | A catch arrives on the athlete's own axis by definition, so the lead handed from one arm to the other between two frames: half a metre of hand | A band, and inside a hand's width of the midline both arms go, which is what two hands to a ball at the chest is |
| The contest and the carry each decided separately which hand was on the ball | An athlete catches with whichever hand the ball came in on and carries on their own side; keyed separately, the catching hand let go and the carrying hand jumped on inside one frame | One `committed`, read by both. A hand on the ball stays on it; one that was not comes onto it over the gather, which is a transfer, and a gather is exactly long enough for one |
| A far contest arm parked in a raised guard has to leave it the moment the ball is caught, into a carry pulling the other way | Four hundred millimetres of hand in one frame, in the middle of a gather | Both arms go to the same place and differ in how far they get |
| Two elbow poles aimed at different places, blended one after the other | A folded arm's elbow sits on a circle wide enough that a hand moving four millimetres took the elbow three hundred and fifty | A contest about to become a carry aims the elbow where the carry wants it |
| A hand reached at the ball's centre | Eight centimetres to travel sideways on the frame a catch landed, because that is where a carry puts it | Beside the ball, which is also where a hand goes |
| A gather began from nothing whatever the athlete had been doing | Eight hundred millimetres of hand and elbow on the frame a catch landed | `contest` fades on the mirror of the curve that brings the carry in, so the two sum to exactly one across it. 796 mm -> 289 mm |

The whole of the arm work also turned up the counterpart of the leg's own singularity: a
straight arm puts the elbow ON the line between shoulder and hand, where the direction
it leaves that line in is not a direction at all. A floor gather held the arm dead
straight for the first half of the engine's quarter second and the frame it began to
bend cost eighty-one millimetres of elbow. Both limbs are now held just off full
extension, and every arm in the solver goes through one `stablePole` -- because two paths
to the same pose have to agree at the pose, and the end of a throw is a place where they
did not: the hand matched to two millimetres and the elbow jumped ninety-three.

**Not addressed.** A contest that becomes a carry still costs about two hundred and
ninety millimetres of elbow on its worst frame, and it is a folded arm's bend plane
rather than any of the blends above. Anchoring a folded arm's pole to the athlete's own
outboard fixes it and costs the throw and the sprint their elbow arcs, so it is not the
answer either.

## Sixth correction pass: the gallop and the hop (2026-09-08)

Two things every runner on the floor did, both measured on the broadcast's own path
(20 Hz snapshots through `ReplayBuffer`, `MotionTrack.interpolate` and `solvePose`)
over ninety seconds of a real match, and both invisible to the pose sheet.

**The gallop was the planner.** Each foot was timed off nothing but its own last
footfall, so the two feet had no reason to be half a cycle apart, and whatever offset a
standing start or an acceleration left between them was kept for good: a standing
start lifts the second foot the instant the first one lands, and an acceleration
shortens every stance against the pace the athlete has now while the swing already in
the air keeps the length it was planned with. Measured over the match, 72% of
consecutive running steps differed by more than a third in duration (median ratio
1.67), the two feet's stride phases sat anywhere round the circle, and 3% of running
samples had them in lock-step -- a two-footed hop. The lab's `accelerate` clip settled
at 13-frame and 25-frame steps alternating, forever. The landing is now timed against
the other foot: half a cycle from its last footfall, or its next, pulled no further than
a third of the swing (`SYNC` in `rig/motion.ts`). One step puts a stride back in phase.

| match floor, running | before | after |
| --- | --- | --- |
| feet within .05 of half a cycle apart | 17% | 54% |
| feet in lock-step | 3.3% | 0.5% |
| consecutive steps differing by > 1.3x | 72% | 11% |
| median consecutive-step ratio | 1.67 | 1.08 |

**The hop was a constant with two holes in it.** `HIP_EXTEND` -- the 28 mm the hips
sit lower to reach a trailing foot at toe-off -- was keyed on how far behind the body
the rearmost foot was, and gated off in flight. Decomposed on the phase, the rearmost
foot is more than .7 of a stance behind for all but a sixth of the cycle (a swing
overshoots its toe-off point by ten centimetres before it comes forward), so the term
was on at the footfall, on at the toe-off and on at the landing, off only under
mid-stance and in mid-flight. The pelvis therefore went up 40 mm over three frames in
the middle of every flight and came back down over three more: 72 m/s^2 at 60 Hz,
seven times gravity, for a body under gravity alone. Made the constant it measured as,
the excursion is unchanged (74 mm at a run, 91 at a sprint), the top of the curve sits
28 mm lower, the pelvis's worst acceleration at a run is 26 m/s^2, and the swing foot
is hauled 66 mm off its planned arc instead of 90 -- because the hips are no longer at
their highest at the exact moment the trailing foot is furthest behind.

Removing the term outright was tried first and is not the answer: with the hips at the
curve height the trailing leg runs out of length on the last planted frame, the reach
relief takes over and hands 14 mm of hip back on the toe-off frame, and the feet get
worse everywhere (352 -> 678 m/s^2 at a run, planted feet dragged 13 mm through turns).
A one-centimetre sink on the foot's own phase, centred on the toe-off (`TOE_SINK`),
halves the seam that remains -- 3.5 mm asked on the last planted frame and 4.3 handed
back on the first swing frame, at 120 Hz -- and closing it wants twice that, which is a
pelvis that visibly sits down at every push-off. The rest is the fourth pass's trade.

**Contracts.** `tests/locomotion.test.ts` now asserts one rise of the pelvis per step
at a jog, a run and a sprint (a rise being a climb after a fall of more than a
centimetre), and that the feet are within .06 of half a cycle apart with even steps
after an acceleration and a start-stop. The running leap clip's "ends on the floor"
assertion, and the rig test's, used to pass only because the stances overlapped.

## Seventh correction pass: the defence (2026-09-08)

Every defender on the floor who was not touching the ball was posed as a
bystander. The engine's action vocabulary had one defensive word, `block`, and
it fired for the quarter of a second after a ruled touch; a marker holding his
stance on the shelf, the Pivot closing the carrier, the defender inside a stride
of him being charged the strip hazard every tick and the Warden set on the axis
all reached the rig as `run` or `idle`, which is what an attacker standing on a
formation point sends too. The slide and the backpedal had given a MOVING
defender a body -- the guard, the sunk stance, the square shoulders -- and the
moment he arrived and stood still all of it went away, because every one of
those terms was keyed on the posture and a standing athlete has none.

**What the engine now says.** Five words, none of them decided for the picture:
`mark`, `close`, `press`, `guard`, `strip`, each read off state the engine had
already resolved (the duty `assignTargets` records where it sets the target; the
strip hazard's own nearest-defender search, factored out without moving a draw;
the possession the loop took). Beside the action, `engage: { at, weight }` -- the
man or the ball the action is played against and how much of the body is on it,
faded by the engine over the metres of approach so the stance arrives with the
athlete rather than switching on at a threshold. For a strip the weight is what
is left of the window, which is how a stateless pose times the snatch.

**What the rig does with it.** The four duties share a ready stance: the hips
sink (`sink`, past the slide's own where the two overlap, never on top of it),
the base widens (a quarter, the Warden nearly a half), the trunk braces over the
feet, the hands come up on the guard the slide already carried -- `stance` is
simply a third thing `guard` takes its maximum over. It is gated off `run` on
the gait's own curve, so a marker at pace is a runner. A close-out and the
Warden set the arms: the parameters of the one `armSwing` the free arm is built
on are blended toward a raised, abducted, half-bent set rather than a second
solve being crossed over from, with the near arm highest for a closer and both
lower and wider for the Warden. A press is a hand that keeps going for the ball
at the carrier's chest -- `reachToward` at well under one, so it stops short --
and the trunk goes with the jab, because a standing defender's arm alone
saturates at the reach cap an arm's length from a carrier a stride away. A
strip lunges the hips into the carrier's space over the engine's own gather and
pulls them back in with the ball; both ends are the carry, measured.

**Contracts.** `tests/rig.test.ts` "defending": every duty at nothing is the
bystander to the bit, and so is a weight on the wrong word; the stance sinks,
widens and raises the hands; the close-out's near arm leads; the Warden is lower
and wider than a mark with open palms and every sole on the floor; the press
reaches to within thirty centimetres and never within eight, and keeps going;
the engagement sweep has no step in it; a running marker is a runner; the strip
enters from and returns to the carry and adds no step to the gather under it.
The joint-speed and self-intersection sweeps in `tests/locomotion.test.ts` run
over the five new clips. `probe:motion` is unchanged on every cycle, continuity,
reach, plant and action reading.

**A contest reached through the back.** Found on the lab's own contest clip, which
had its lane at engine `y = -.55`: the lab's athlete faces `+y`, so the ball crossed
behind them, and the side camera showed both hands folded behind the back, palms up,
holding a ball at the kidneys. The lane is in front now. The rig's half of it was
real: the engine's resolver reads reach and not facing, so it can rule a touch on a
ball passing behind an athlete, and the contest arm was sent to the ball wherever it
was. `front` in the contest branch reads the ball's bearing in the chest's own frame
(after the turn the trunk makes toward it) and gives the ball's pull on the hand
back to the generic raise past a hundred and fifteen degrees, gone by a hundred and
fifty. The band starts that far round on purpose: the gather that follows a catch
goes to the ball wherever the engine put it, and a band that gave way at a hundred
degrees handed `contest.test.ts`'s handover a hand half a metre from the ball on the
frame the catch began. A catch ruled further behind than that still crosses the
band at the handover; it is rare and it is noted. Pinned in `tests/rig.test.ts`
"does not reach through its own back for a ball behind it".

## Eighth correction pass: the attack (2026-09-08)

The defence pass gave every defender a body and left the side with the ball
exactly where it was. A carrier with a defender inside a stride of him -- the
one the engine charges the strip hazard every tick, and the one the press now
drew with a hand at the ball -- cradled the ball at his chest an arm's length
from that hand. A carrier the engine had decided to hold, which is a carrier
waiting for the Window, stood watching his own hands. And every teammate on a
route arrived on his point and stood there as a bystander stands, with the ball
two passes away and nothing on him saying he wanted it.

**What the engine now says.** Four words, none of them decided for the picture,
the mirror of the five: `shield` (the carrier, read off the same presser search
the press reads, with the same fade, so both athletes engage on the same frame),
`set` (a carrier whose held action is a hold; the hold records the tick it was
decided and the weight rises over half a second from it, fading with the
carrier's own speed), `show` and `cut` (a formation-mode teammate of the carrier,
standing or moving, fading out over the last metres of pass range). `engage`
carries the presser, the Keep and the carrier. The golden is untouched.

**What the rig does with it.** The shield goes through the carry: `carryFrame`
takes a play, and the ball's side becomes a continuous quantity -- a presser
straight ahead has no side, and a ball that flipped hips as he crossed the
athlete's own axis would cross the chest in a frame -- so the ball goes to the
far hip, lower and further back than a running tuck, and the hands hand it over
as it crosses. The trunk turns its back on the presser (the same bearing the
block turns into, negated and clamped at forty degrees), the base widens and
sinks, and the free arm -- the one the ball left -- is posed as a bent guard
across the front at fifty degrees of flexion and ninety of elbow, because a
straight arm fending him off is a foul (7.3). The set is the other play the
carry takes: the ball cocked at the throwing shoulder, both hands still on it,
the base staggered toward the Keep by eleven centimetres with the weight three
and a half back, the throwing shoulder closed sixteen degrees, and the gaze
handed from the ball to the Window at a metre and a half up the Keep. A receiver
is one share and two looks: standing, both arms are built to a presented hand
(seventy degrees of flexion, eighty of elbow) nudged eight centimetres toward
the carrier, open; moving, the arm on the carrier's side is built to a raised
one instead, and the two cross over on `moving` rather than on the word -- the
engine changes the word with the pace, and a receiver slowing onto his point
brings the second hand up as the first comes down to meet it. The shot reads
`releaseRange` off the published trajectory's first leg: a jab shortens the
follow-through to the chest and takes the trunk whip to a third, a lob carries
the hand on up and out along the arc and tips the head after it; absent, both
are zero and the shot is the shot it was. The roll replaces `effort = .45`:
the hand swings down beside the hip and forward -- beside, not across, because
a hand sent down the middle went through the trunk folding forward over it --
the hips dip, the ribs fold, and the eyes go to the floor ahead.

**Contracts.** `tests/rig.test.ts` "attacking": every word at nothing is the
hold or the bystander to the bit, and so is a weight on the wrong word; the
shield puts the ball on the far side at the hip, further from the presser than
the hold left it, lower, with the near arm bent and below the shoulder, and
mirrors; the set carries the ball higher, to the throwing side and off the
chest, staggers, keeps both hands on it and lifts the eyes; showing puts both
hands chest-high, in front, open and on the carrier's side; a cut keeps the
run's feet, raises the near hand and leaves the other arm within six
centimetres of the run's; `show` and `cut` are the same pose to the bit at
three speeds either side of the word's threshold; the engagement sweep has no
step in it; a shield at pace keeps the carry's stride. "The shot by its range,
and the roll": the lob's hand is higher than the jab's and the jab's nearer the
chest with less trunk, the range sweeps without a step, and the roll's hand
finishes below the hip and ahead with the trunk folded and the eyes down, and
is a release at both ends. `tests/attack.test.ts` pins the four words in the
engine. The joint-speed and self-intersection sweeps in
`tests/locomotion.test.ts` run over the six new clips; the roll's first shape
failed both, with the hand through the folded trunk and a forty-eight metre a
second frame, and moving the follow-through beside the hip cleared both.

## Ninth correction pass: smooth, fluid, alive (2026-09-08)

The nine words landed as poses, and a pose landed is a pose switched on. Three
things were wrong with how they moved, and all three were about time rather
than shape.

**The seams.** Every weight faded over the metres of approach and switched at
the instants the ball changed hands: a receiver's hands went up on the frame a
teammate caught the ball and down on the frame he threw it; a carrier answered
a presser already standing on him in one tick; a set carrier's cocked ball
dropped to the chest cradle on the frame the carry was decided; a marker who was
already at his stand-off took the stance on the tick the possession began; and
every throw started from a chest cradle whatever the carry had been doing, so a
shooter set for half a second with the ball at his shoulder threw from the chest.
The engine now owns the carrier's play (`positional/play.ts`): how set and how
shielded he is, off the hold's `sinceT`, the carry's `sinceT` and `fromSet`, the
catch's `heldSinceT` and the press's own search. The loop stamps it on every
flight it makes (`releasePlay`) and every carry it starts, and `live.ts` fades
every word over the beat either side of its seam. The golden is untouched.

**The arrival.** One weight, spent evenly, is a statue being lowered into
place. The rig now spends it as three curves: the hands lead
(`smoothstep(w, 0, .72)` plus a four per cent overshoot that peaks two thirds of
the way in and is gone at one), the trunk follows (`.10..86`), the hips arrive
last (`.22..1`); every share is taken at the depth that part of the body is at,
and all three are exactly 0 at 0 and 1 at 1, so the bystander and the held
stance are what they were. Measured at forty per cent of the engagement, the
hands are more than fifteen points ahead of the hips on every word.

**The hold.** A stance held was a stance frozen, the only movement in it the
bystander's own slow sway. `alive` is the sum of the shares that hold a stance,
gated off movement and the air, and it drives a bob of six to nine millimetres
at 4.4 rad/s, a weight rock foot to foot at 1.35 rad/s with the pelvis rolling
a degree into it, and a pulse at 2.3 rad/s that drifts a guard's hands, pumps
a set shooter's ball two centimetres, works a shield's guard arm and pushes a
receiver's shown hands three centimetres toward the carrier; a cutting
receiver's raised hand pumps on the breath the gait is locked to. All at the
athlete's own tempo and phase, like the breathing, so fourteen of them do not
bob in chorus.

**The throw from a set.** The flight's `releasePlay.set` reaches the rig as
`releaseSet`. The carry offset a throw fades out over its launch is now the
cocked one, so the throwing hand leaves from where the set had the ball rather
than jumping to the cradle first; and the set's stagger and trunk are the base
the throw is taken from -- the throw adds no stagger of its own on top, and the
set's is let go over the whole throw -- so the feet close a base rather than
sliding one shut in the recovery. The first shape of this faded the set over the
launch and stacked the two fades at the recovery: twenty-five millimetres of
foot a frame. Absent, a throw is exactly the throw it was.

The `setShot` clip, which is the first clip to run a carry INTO a throw, found
three seams every throw in the broadcast had and no clip had ever crossed. The
throwing elbow began on the throw's own pole -- up and out -- while the carry
had it down and in, so it flipped a third of a metre on the release frame
(forty-one metres a second); it now leaves the carry's pole over the launch.
The throwing hand began the throw at a fist with a different wrist roll from
the carry's grip -- eleven degrees of wrist in one frame -- and now opens from
the carry's own grip; the free hand, which had the ball too, lets go of its
grip over the launch instead of on the release frame. And at the end of the
window, when the engine hands the athlete back, the look at the play took the
head at full weight on the frame the word changed -- seven hundred and sixty
degrees a second of neck -- so the same look is now blended in over the throw's
own recovery.

**Contracts.** `tests/rig.test.ts` "a stance arrives in sequence and is held
alive": on the defence and the attack alike the hands are ahead of the hips at
forty per cent; the hands overshoot between two and twelve per cent and settle;
every held stance bobs (more than a bystander, under three centimetres), rocks
and drifts, a set pumps the ball, a bystander does not; a throw from a set
leaves from within five centimetres of the set's hand and more than fifteen
from the cradle's, on the set's stagger, with no hand frame worse than the
cradle throw's and no foot frame over twelve millimetres, and is the plain
throw by the end. The engagement sweep bound moved from 2.5 to 3 cm a step,
because the hands now lead it. `tests/attack.test.ts` and `tests/defence.test.ts`
pin every time fade, and one test drives the real loop and finds a throw that
left a set. The sweeps run over the `setShot` clip.

## Tenth correction pass: the catch (2026-09-09)

Every catch in the picture was the same catch. The rig had one procedural reach
and one handover into the carry, and they were good ones -- the hands arrived
first, the elbow came down over the gather, the contest faded on the mirror of
the curve that brought the carry in -- but they were all the picture had, and
the engine gave them nothing to differ by. A ball taken at the fingertips, a ball
taken over the shoulder at a run, a ball juggled and recovered, a ball dropped,
and a defender's hand thrust into a lane were all a chest catch. The engine's
half of that is in `docs/design/02-engine.md` (12.5, "The catch"): a receiver is
now ruled where the ball comes closest to his body, the instant is read as a
posture, one draw grades it, and the posture rides on the gather.

**What the rig reads.** `PoseInput.catch` -- `blind`, `side`, `extension`,
`hands`, `relSpeed`, `grade`, `snatch` -- and `PoseInput.spill`, seconds since
these hands dropped the ball. Before the contact the posture is read off the
closest approach the reach is already going to (`rig/contest.ts` `catchRead`,
with the engine's own `blindness` and two-hand band, so the two sides cannot
disagree about what a blind or a one-handed ball is); after it, the engine's
record on the gather. A defender's hand into a lane is a snatch by the side of
the thrower. A loose flight now carries a `hands` map, so the reach the rig
already had fires for rebounds and knock-downs as it did for passes.

**The seams this found, in the order they were found.**

| What was wrong | How it showed | What was done |
|---|---|---|
| A receiver's eyes were nowhere until the catch | The play's look fades inside a third of a metre, so a ball arriving at the chest was watched by nobody; on the catch frame the carry claimed the ball in its hands outright: 2,100 deg/s of head | The receiver's own ball takes the gaze ahead of the contact at the weight the carry will take it at, and the play's look gives way by the same weight, so the catch frame is the frame before it |
| The reach fell off from the axis outward | A ball at .72 m -- which the engine now rules a one-handed catch at -- had the hands two thirds up when the catch began and all the way up on the frame after: a hand and a wrist snapping the last third at 2,600 deg/s | Whole inside the reach the engine judges a catch on (`REACH_M`), falling to nothing past it |
| The trunk turned onto a ball at the body | A contact a hand's width off the axis swung the hips eight degrees between two frames as the engine's point moved six centimetres | The contest's trunk turn fades to nothing inside a hand's width of the axis, where a chest catch has no bearing worth turning onto |
| The far hand came onto a one-handed ball on the catch frame | The far arm was kept out of the reach and then the carry brought it to the ball at full weight the instant the catch was ruled | The far arm's hold comes in over the gather, on the same curve the elbow already came down on |
| The secure did not read | Drawing the ball in to the chest relaxes the reach solver's own hinge by more than the give added, so a hard catch stood the athlete straighter | The fold is twice what it looks: it has to win over the hinge it relaxes |
| The head tipped the wrong way | `headTip` is positive up (a block looks up at the ball overhead); the secure, the bobble and the spill were written the other way and looked down at a popped ball and up at a dropped one | Signs fixed and the convention written down beside them |

**Contracts.** `tests/rig.test.ts` "catching": nothing recorded, a soft clean
ball and a spill long over are the poses they were (a receiver's own ball may
move the eyes and nothing else); a blind ball turns the trunk further onto it
than a front ball, continuously; a one-handed ball keeps the far hand off it and
the two agree by the end of the gather; a hard ball is drawn in and the trunk
folds at the peak of the secure and not at a gather and a half; a bobbled ball is
chased from beneath with the hands open and the head up; a spill is grabbed
after, smoothly, and gone by half a second; a snatch sits lower with the fingers
spread. `tests/contest.test.ts`: a snatch goes up later and faster; `catchRead`
agrees with the engine about a standing receiver's front and a runner's blind
side. The five clips are in the locomotion sweeps and the `npm run pose` sheet.
