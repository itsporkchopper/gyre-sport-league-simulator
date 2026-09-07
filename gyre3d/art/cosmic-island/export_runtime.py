"""Export the authored island shell for gyre3d, retaining the editable hero scene.

Run in Blender through MCP with gyre-cosmic-island.blend open. The game supplies
the regulation court, animated Keep, players, ball, lighting and cosmic sky.
"""
import bpy
import math
from pathlib import Path
from mathutils import Vector, noise

ROOT = Path('/Users/jocole/misc-repos/gyre-sport-league-simulator/gyre3d')
source = bpy.data.scenes['GYRE | The Celestial Keep']
bpy.context.window.scene = source
depsgraph = bpy.context.evaluated_depsgraph_get()
runtime = bpy.data.scenes.new('GYRE | Runtime island export')
runtime['Coordinates'] = 'Meters; source Blender XY/Z-up; glTF export XZ/Y-up; pitch radius 18.'
runtime['Integration'] = 'Decorative shell only. The live game owns court, wall and animated Keep.'

# Merge evaluated world-space geometry by material: hundreds of authoring objects
# become a small set of runtime draw calls. Sample mineral variation into vertex
# colors, so the exported appearance requires no Blender procedural shader nodes.
buckets = {}
for collection in source.collection.children:
    if collection.name[:2] not in {'03', '04', '05'}:
        continue
    for obj in collection.objects:
        if obj.type != 'MESH':
            continue
        evaluated = obj.evaluated_get(depsgraph)
        data = evaluated.to_mesh()
        data.calc_loop_triangles()
        for tri in data.loop_triangles:
            mat = data.materials[tri.material_index] if data.materials else None
            name = mat.name if mat else 'Island stone'
            bucket = buckets.setdefault(name, {'material': mat, 'vertices': [], 'faces': [], 'colors': []})
            base = tuple(mat.diffuse_color[:3]) if mat else (.12, .13, .14)
            start = len(bucket['vertices'])
            for index in tri.vertices:
                co = obj.matrix_world @ data.vertices[index].co
                bucket['vertices'].append(tuple(co))
                variation = .78 + .28 * noise.noise_vector(co * 2.1)[0]
                if name.startswith('Basalt'):
                    variation *= .72
                bucket['colors'].append(tuple(max(0, min(1, c * variation)) for c in base) + (1,))
            bucket['faces'].append((start, start + 1, start + 2))
        evaluated.to_mesh_clear()

for name, bucket in buckets.items():
    mesh = bpy.data.meshes.new('Runtime | ' + name)
    mesh.from_pydata(bucket['vertices'], [], bucket['faces'])
    mesh.update()
    colors = mesh.color_attributes.new(name='Color', type='BYTE_COLOR', domain='POINT')
    colors.data.foreach_set('color', [v for color in bucket['colors'] for v in color])
    material = bpy.data.materials.new('Runtime | ' + name)
    material.use_nodes = True
    shader = material.node_tree.nodes.get('Principled BSDF')
    shader.inputs['Base Color'].default_value = (1, 1, 1, 1)
    original = bucket['material']
    original_shader = original.node_tree.nodes.get('Principled BSDF') if original and original.use_nodes else None
    if original_shader:
        for key in ['Metallic', 'Roughness']:
            shader.inputs[key].default_value = original_shader.inputs[key].default_value
    vertex = material.node_tree.nodes.new('ShaderNodeVertexColor')
    vertex.layer_name = 'Color'
    material.node_tree.links.new(vertex.outputs['Color'], shader.inputs['Base Color'])
    mesh.materials.append(material)
    ob = bpy.data.objects.new('Island | ' + name, mesh)
    runtime.collection.objects.link(ob)

bpy.context.window.scene = runtime
output = ROOT / 'public/arenas/cosmic-island.glb'
output.parent.mkdir(parents=True, exist_ok=True)
bpy.ops.export_scene.gltf(filepath=str(output), export_format='GLB', use_active_scene=True,
                          export_yup=True, export_animations=False, export_cameras=False,
                          export_lights=False, export_apply=True,
                          export_meshopt_compression_enable=True,
                          export_meshopt_extension='EXT_meshopt_compression')
bpy.context.window.scene = source
bpy.ops.wm.save_as_mainfile(filepath=str(ROOT / 'art/cosmic-island/gyre-cosmic-island.blend'))
result = {'file': str(output), 'bytes': output.stat().st_size,
          'meshes': len(buckets), 'triangles': sum(len(b['faces']) for b in buckets.values())}
