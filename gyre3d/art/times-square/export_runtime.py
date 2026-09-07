"""Export the city shell, keeping the regulation preview court out of gameplay."""
import bpy
from pathlib import Path

OUT = Path(__file__).resolve().parent
source = bpy.data.scenes["GYRE | Times Square Afterglow"]
bpy.context.window.scene = source
depsgraph = bpy.context.evaluated_depsgraph_get()
# Re-exporting replaces only this script's derived scenes, never the authoring scene.
for old in list(bpy.data.scenes):
    if not old.name.startswith("GYRE | Times Square runtime"):
        continue
    for obj in list(old.objects):
        data = obj.data
        bpy.data.objects.remove(obj, do_unlink=True)
        if data.users == 0:
            bpy.data.meshes.remove(data)
    bpy.data.scenes.remove(old)
for k in range(5):
    image = bpy.data.images["TS | Cosmic motion %d" % k]
    png = (OUT / ("billboard-%d.png" % k)).read_bytes()
    image.pack(data=png, data_len=len(png))
runtime = bpy.data.scenes.new("GYRE | Times Square runtime")
runtime["Coordinates"] = "Meters. Source XY/Z-up, glTF XZ/Y-up. Court radius 18m."
runtime["Integration"] = "Decorative city only. Runtime owns court, players and Keep."
for col in source.collection.children:
    if col.name.startswith(("TS | 05", "TS | 06")):
        continue
    for obj in col.objects:
        if obj.type not in {"MESH", "FONT"}:
            continue
        data = bpy.data.meshes.new_from_object(obj.evaluated_get(depsgraph))
        clone = bpy.data.objects.new(obj.name, data)
        clone.matrix_world = obj.matrix_world.copy()
        runtime.collection.objects.link(clone)
bpy.context.window.scene = runtime
output = OUT.parent.parent / "public/arenas/times-square.glb"
output.parent.mkdir(parents=True, exist_ok=True)
bpy.ops.export_scene.gltf(filepath=str(output), export_format="GLB", use_active_scene=True,
    export_yup=True, export_animations=False, export_cameras=False, export_lights=False,
    # Blender's Meshopt position filter merges the 2cm screen/housing clearance
    # at city scale. Preserve full positions to prevent distant z-fighting.
    export_apply=True, export_meshopt_compression_enable=False)
bpy.context.window.scene = source
bpy.ops.wm.save_as_mainfile(filepath=str(OUT / "gyre-times-square.blend"))
result = {"path": str(output), "bytes": output.stat().st_size, "meshes":len(runtime.objects)}
