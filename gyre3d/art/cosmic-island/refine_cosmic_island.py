"""Material and geometry polish after the first camera render. Run after build."""
import bpy
import bmesh
import random
import math
import ast
from pathlib import Path
from mathutils import Vector, noise

random.seed(881)
scene=bpy.context.scene
OUT=Path('/Users/jocole/misc-repos/gyre-sport-league-simulator/gyre3d/art/cosmic-island')
collections={c.name[:2]:c for c in scene.collection.children}
source=ast.parse((OUT/'build_cosmic_island.py').read_text())
helpers=ast.Module(body=[n for n in source.body if isinstance(n,ast.FunctionDef)],type_ignores=[])
exec(compile(helpers,'build_helpers','exec'))
floor=bpy.data.materials['Court | honed volcanic graphite']
for node in floor.node_tree.nodes:
    if node.type=='VALTORGB':
        node.color_ramp.elements[0].color=(.088,.096,.105,1)
        node.color_ramp.elements[1].color=(.115,.122,.13,1)
    elif node.type=='BUMP':
        node.inputs['Strength'].default_value=.19
        node.inputs['Distance'].default_value=.016
    elif node.type=='TEX_NOISE' and node.inputs['Scale'].default_value<10:
        node.inputs['Scale'].default_value=.8

# Blue wall cap with fine bronze piping instead of broad gold blocks.
blue=bpy.data.materials['Wall | midnight blue padded panels']
bronze=bpy.data.materials['Hardware | satin champagne bronze']
for obj in list(scene.objects):
    if obj.name.startswith('Wall | bronze cap'):
        obj.data.materials.clear();obj.data.materials.append(blue)
for rad in [18.19,18.69]:
    ring('Wall | fine bronze crown piping',rad,.025,.965,bronze)

# Extra fracture detail within existing crags, keeping hard geological planes.
count=0
for obj in scene.objects:
    if obj.name.startswith('Cliff |'):
        bm=bmesh.new();bm.from_mesh(obj.data)
        bmesh.ops.subdivide_edges(bm,edges=list(bm.edges),cuts=2,use_grid_fill=True)
        bm.normal_update()
        for vert in bm.verts:
            p=vert.co.copy()
            amount=noise.noise_vector(p*9+Vector((count*.37,0,0)))[0]*.065
            vert.co += vert.normal*amount
        bm.to_mesh(obj.data);bm.free()
        count+=1
for mat in bpy.data.materials:
    if mat.name.startswith('Basalt |'):
        for node in mat.node_tree.nodes:
            if node.type=='VALTORGB':
                for e in node.color_ramp.elements:
                    col=e.color[:]
                    e.color=(col[0]*.62,col[1]*.60,col[2]*.58,1)
            if node.type=='BUMP':
                node.inputs['Distance'].default_value=.11
                node.inputs['Strength'].default_value=.5
scene.objects['Light | soft front fill'].data.energy=8000
scene.objects['Light | warm celestial key'].data.energy=27000

# Thin atmospheric scattering shell around the distant planet.
planet=scene.objects['Cosmos | distant blue planet']
atm=bpy.data.materials.new('Planet | luminous blue atmospheric limb');atm.use_nodes=True
n=atm.node_tree.nodes;l=atm.node_tree.links;n.clear()
fresnel=n.new('ShaderNodeFresnel');fresnel.inputs['IOR'].default_value=1.08
transparent=n.new('ShaderNodeBsdfTransparent')
em=n.new('ShaderNodeEmission');em.inputs[0].default_value=(.13,.42,1,1);em.inputs[1].default_value=.6
mix=n.new('ShaderNodeMixShader')
l.new(fresnel.outputs[0],mix.inputs[0]);l.new(transparent.outputs[0],mix.inputs[1]);l.new(em.outputs[0],mix.inputs[2])
out=n.new('ShaderNodeOutputMaterial');l.new(mix.outputs[0],out.inputs[0])
ob=planet.copy();ob.data=planet.data.copy();ob.name='Cosmos | blue atmospheric limb'
collections['06'].objects.link(ob);ob.scale*=1.013
ob.data.materials.clear();ob.data.materials.append(atm)

# Soft bloom from the Keep, guide lights and bright stars.
tree=bpy.data.node_groups.new('GYRE | optical finishing','CompositorNodeTree')
tree.interface.new_socket(name='Image',in_out='OUTPUT',socket_type='NodeSocketColor')
scene.compositing_node_group=tree
rl=tree.nodes.new('CompositorNodeRLayers');rl.scene=scene
glare=tree.nodes.new('CompositorNodeGlare')
glare.inputs['Type'].default_value='Fog Glow'
glare.inputs['Threshold'].default_value=1.3
glare.inputs['Strength'].default_value=.18
out=tree.nodes.new('NodeGroupOutput')
tree.links.new(rl.outputs['Image'],glare.inputs['Image'])
tree.links.new(glare.outputs['Image'],out.inputs['Image'])
scene.render.resolution_x=2400
scene.render.resolution_y=1760
scene.render.resolution_percentage=100
scene.cycles.samples=96
scene.render.filepath=str(OUT/'gyre-cosmic-island-hero.png')
for area_ui in bpy.context.screen.areas:
    if area_ui.type=='VIEW_3D':
        area_ui.spaces.active.shading.type='SOLID'
        area_ui.spaces.active.shading.color_type='MATERIAL'
bpy.ops.wm.save_as_mainfile(filepath=str(OUT/'gyre-cosmic-island.blend'))
result={'refined_cliffs':count,'objects':len(scene.objects),'output':scene.render.filepath}
