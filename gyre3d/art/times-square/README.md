# Times Square — Afterglow

A Blender-authored Gyre arena based on
`../../docs/concepts/gyre-court-times-square.png`. The plaza is surrounded by
oversized cosmic LED screens, a layered Manhattan skyline, ruby illuminated
steps, storefronts, granite paving, benches, planting, streetlights and taxis.
All geometry and screen artwork are locally authored; there are no remote
runtime assets or new dependencies.

Choose **League settings → Match arena → Times Square**, then **Watch game**.
The selection is remembered in this browser. Standalone exhibitions also use
the saved preference, or accept `broadcast.html?arena=times-square`.
The landscape main camera includes the court and billboard canyon; the other
match cameras remain available for close play and free exploration.

- `gyre-times-square.blend`: editable scene, grouped materials/geometry,
  packed screen textures, lighting, preview court and hero camera.
- `gyre-times-square-hero.png`: 2100 × 1400 Cycles render.
- `billboard-*.png`: five original cosmic screen textures, embedded in the GLB.
- `../../public/arenas/times-square.glb`: optimized runtime city shell.

The active authoring scene is **GYRE | Times Square Afterglow**. The runtime
scene contains only the surroundings. Source coordinates are meters with
Blender XY ground / Z up; glTF converts them to Three.js XZ ground / Y up.
The 36-meter court stays centered at the origin. Gyre3d supplies its regulation
floor, markings, padded coping, animated Keep, players and ball. Decorative
city geometry never enters match physics or the deterministic league save.

To reproduce, run these scripts in order through Blender MCP, setting
`__file__` to each script's path when using `exec`:

1. `build_times_square.py`
2. `refine_times_square.py` (once per fresh build)
3. `export_runtime.py`

The build creates a new authoring scene and preserves existing Blender scenes.
The runtime shell has 44 meshes, 141,792 triangles and embedded screen maps
(approximately 12.3 MB). Positions retain full precision: Blender's Meshopt
filter collapsed narrow billboard gaps at city scale and caused flicker.
Explicit texture repacking keeps the GLB artwork identical to the authored PNGs.
Render the authoring scene with F12 to regenerate the hero image.

Validation from `gyre3d/`:

```sh
npm run build
npm test
GYRE_TEST_ARENA=times-square node tests/arena-browser.mjs
node tests/times-square-views.mjs
```

Browser checks use the preview server at `http://127.0.0.1:4181` by default.
Override with `GYRE_TEST_URL` for the league test, or `GYRE_TEST_ORIGIN` for
the camera test. Screenshots and results go to `artifacts/arenas/times-square/`.
