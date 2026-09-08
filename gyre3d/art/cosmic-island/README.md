# Gyre — The Celestial Keep

An editable Blender environment created through the Blender MCP from
`../../docs/concepts/gyre-court-cosmic-island.png`.

- `gyre-cosmic-island.blend`: full scene, procedural materials, hero camera and lighting.
- `gyre-cosmic-island-hero.png`: final 2400 × 2000 Cycles render.
- `gyre-cosmic-island-preview.png`: initial material study, before refinement.

The active scene is **GYRE | The Celestial Keep**. The original Blender startup
scene is preserved separately. Eight named collections organize the court,
Keep, promenade, geology, vegetation, cosmos, lighting/cameras, and celestial observatory.

The clear playing surface is 36 meters in diameter. Marking radii are 1.5, 3,
and 8 meters. The low padded enclosure is approximately 0.9 meters high, and
the central Keep has a 1.6-meter barrel diameter and approximately 2-meter
height. The island extends to roughly 44 meters across and 18 meters beneath
the court. The scoring window is a recessed opening beneath a closed roof.

All visible environment elements are modeled geometry or procedural shaders;
the reference image is not used as a backdrop. No external textures are required.

To reproduce in Blender's Python environment, execute `build_cosmic_island.py`,
`refine_cosmic_island.py`, then `elevate_cosmic_island.py`, updating the `OUT`
path in the first two scripts if needed. Supply each script's path as `__file__`
when executing through MCP. The elevation pass can be repeated: it replaces its
own generated collection and keeps a pre-pass backup in `/tmp` on first use.
The scripts create and save the scene; render the active hero camera with F12.
The refinement script is intended to run once after a fresh build.

The scene is integrated with gyre3d. In **League settings → Match arena**, choose
**Cosmic Island**, then use **Watch game**. The choice persists in this browser;
it changes broadcast presentation without changing league saves or simulation.

`export_runtime.py` exports the promenade, geology, plants, and observatory to
`../../public/arenas/cosmic-island.glb`. The export merges authoring objects into
40 meshes beneath static and animated groups, samples material variation into
vertex colors, preserves emissive materials, and uses Meshopt compression
(approximately 11.8 MB and 275,328 triangles). The decoder ships with
the existing Three.js dependency and loads only when this arena is selected.
The Blender file also includes a separate **GYRE | Runtime island export** scene.

The game supplies its regulation floor, walls, markings, rotating Keep, players,
ball, and spherical cosmic sky. Blender Z-up converts to glTF Y-up at export;
the island uses meters with the court centered at the origin. Decorative rock
geometry does not enter match physics. Keeping the live apparatus preserves
the scoring Window, Spout, Halo, and all authoritative match behavior.

The observatory adds a segmented gold-and-enamel astrolabe, compass inlays,
watchstones, aquamarine cliff seams, mineral outcrops, orbital bands, and four
floating satellite shrines. Ten named `Motion | ...` groups carry `gyreMotion`
metadata; luminous materials carry `gyrePulse`. The exporter preserves group
pivots and nesting in GLB extras, merging geometry within each group/material.

Play the Blender timeline to preview slow orbital rotation, wandering stars,
independently rotating armillary rings, floating shrines, and gentle mineral
light pulses. Drivers use seconds at 24 fps. The live map reproduces these
motions through `src/arenas/cosmic-motion.ts` using the existing presentation
clock, including when the match is paused. System reduced-motion preference
restores the static authored pose and emission. Court and match physics stay
at their regulation dimensions.
