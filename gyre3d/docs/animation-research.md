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
