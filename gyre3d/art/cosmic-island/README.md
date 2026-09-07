# Gyre — The Celestial Keep

An editable Blender environment created through the Blender MCP from
`../../docs/concepts/gyre-court-cosmic-island.png`.

- `gyre-cosmic-island.blend`: full scene, procedural materials, hero camera and lighting.
- `gyre-cosmic-island-hero.png`: final 2400 × 1760 Cycles render.
- `gyre-cosmic-island-preview.png`: initial material study, before refinement.

The active scene is **GYRE | The Celestial Keep**. The original Blender startup
scene is preserved separately. Seven named collections organize the court,
Keep, promenade, geology, vegetation, cosmos, and lighting/cameras.

The clear playing surface is 36 meters in diameter. Marking radii are 1.5, 3,
and 8 meters. The low padded enclosure is approximately 0.9 meters high, and
the central Keep has a 1.6-meter barrel diameter and approximately 2-meter
height. The island extends to roughly 44 meters across and 18 meters beneath
the court. The scoring window is a recessed opening beneath a closed roof.

All visible environment elements are modeled geometry or procedural shaders;
the reference image is not used as a backdrop. No external textures are required.

To reproduce in Blender's Python environment, execute `build_cosmic_island.py`
then `refine_cosmic_island.py`, updating the `OUT` path in both scripts if needed.
The scripts create and save the scene; render the active hero camera with F12.
The refinement script is intended to run once after a fresh build.

The scene is integrated with gyre3d. In **League settings → Match arena**, choose
**Cosmic Island**, then use **Watch game**. The choice persists in this browser;
it changes broadcast presentation without changing league saves or simulation.

`export_runtime.py` exports the promenade, geology, and plants to
`../../public/arenas/cosmic-island.glb`. The export merges authoring objects into
13 meshes, samples material variation into vertex colors, and uses Meshopt
compression (approximately 6 MB and 129,208 triangles). The decoder ships with
the existing Three.js dependency and loads only when this arena is selected.
The Blender file also includes a separate **GYRE | Runtime island export** scene.

The game supplies its regulation floor, walls, markings, rotating Keep, players,
ball, and spherical cosmic sky. Blender Z-up converts to glTF Y-up at export;
the island uses meters with the court centered at the origin. Decorative rock
geometry does not enter match physics. Keeping the live apparatus preserves
the scoring Window, Spout, Halo, and all authoritative match behavior.
