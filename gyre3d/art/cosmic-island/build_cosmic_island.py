"""Run inside Blender through the Blender MCP. Creates an isolated editable scene."""
import bpy
import math
import random
from pathlib import Path
from mathutils import Vector, noise

random.seed(714)
OUT = Path('/Users/jocole/misc-repos/gyre-sport-league-simulator/gyre3d/art/cosmic-island')
scene = bpy.data.scenes.new('GYRE | The Celestial Keep')
bpy.context.window.scene = scene
scene.unit_settings.system = 'METRIC'
scene['Design'] = '36 m Gyre court; 0.9 m padded wall; 1.6 x 2 m Keep; rings at 1.5, 3, 8 m.'
collections = {}
for name in ['01 | Court', '02 | Keep', '03 | Terrace', '04 | Island geology', '05 | Alpine growth', '06 | Cosmos', '07 | Lighting and cameras']:
    c = bpy.data.collections.new(name)
    scene.collection.children.link(c)
    collections[name[:2]] = c

def move(obj, group, name, mat=None):
    obj.name = name
    for c in list(obj.users_collection):
        c.objects.unlink(obj)
    collections[group].objects.link(obj)
    if mat:
        obj.data.materials.append(mat)
    return obj

def material(name, color, metal=0, rough=.5, texture=0):
    m = bpy.data.materials.new(name)
    m.diffuse_color = (*color, 1)
    m.use_nodes = True
    n, l = m.node_tree.nodes, m.node_tree.links
    p = n.get('Principled BSDF')
    p.inputs['Base Color'].default_value = (*color, 1)
    p.inputs['Metallic'].default_value = metal
    p.inputs['Roughness'].default_value = rough
    if texture:
        tex = n.new('ShaderNodeTexNoise')
        tex.inputs['Scale'].default_value = texture
        tex.inputs['Detail'].default_value = 5
        tc = n.new('ShaderNodeTexCoord')
        l.new(tc.outputs['Object'], tex.inputs['Vector'])
        ramp = n.new('ShaderNodeValToRGB')
        ramp.color_ramp.elements[0].position = .18
        ramp.color_ramp.elements[0].color = (*(v*.48 for v in color), 1)
        ramp.color_ramp.elements[1].position = .82
        ramp.color_ramp.elements[1].color = (*(v*1.35 for v in color), 1)
        l.new(tex.outputs['Fac'], ramp.inputs[0])
        l.new(ramp.outputs[0], p.inputs['Base Color'])
        fine = n.new('ShaderNodeTexNoise')
        fine.inputs['Scale'].default_value = texture*14
        fine.inputs['Detail'].default_value = 3
        l.new(tc.outputs['Object'], fine.inputs['Vector'])
        bump = n.new('ShaderNodeBump')
        bump.inputs['Strength'].default_value = .32
        bump.inputs['Distance'].default_value = .055
        l.new(fine.outputs['Fac'], bump.inputs['Height'])
        l.new(bump.outputs['Normal'], p.inputs['Normal'])
    return m

def emission(name, color, strength):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    n = m.node_tree.nodes
    n.clear()
    e = n.new('ShaderNodeEmission')
    e.inputs[0].default_value = (*color,1)
    e.inputs[1].default_value = strength
    o = n.new('ShaderNodeOutputMaterial')
    m.node_tree.links.new(e.outputs[0], o.inputs['Surface'])
    return m

floor = material('Court | honed volcanic graphite', (.125,.145,.16), .12,.72, 2.8)
blue = material('Wall | midnight blue padded panels', (.036,.085,.17), .28,.4, 5)
black = material('Keep | anthracite titanium', (.032,.045,.054), .78,.3, 9)
bronze = material('Hardware | satin champagne bronze', (.48,.30,.115), .8,.29, 5)
lines = material('Markings | ivory mineral inlay', (.78,.71,.51), .4,.38)
stone = [material('Basalt | stratum %02d'%i, (.065+i*.014,.076+i*.014,.088+i*.014), .13,.89, 2.1) for i in range(6)]
pavers = [material('Terrace | aged stone %02d'%i, (.16+i*.022,.16+i*.018,.145+i*.016), .06,.84, 3) for i in range(4)]
moss = material('Botany | silver sage', (.12,.185,.088), 0,.9)
lavender = material('Botany | alpine violet', (.29,.15,.4), 0,.6)
ice = emission('Light | ice blue guide', (.22,.63,1), 2.2)
amber = emission('Light | Keep warm scoring window', (1,.48,.11), 3)
crystal = material('Geology | amethyst mineral', (.15,.10,.25), .45,.26, 3)

def mesh(name, verts, faces, group, mat):
    me = bpy.data.meshes.new(name)
    me.from_pydata(verts, [], faces)
    me.update()
    ob = bpy.data.objects.new(name, me)
    collections[group].objects.link(ob)
    if mat:
        me.materials.append(mat)
    return ob

def bevel(ob, width=.04, segments=2):
    mod=ob.modifiers.new('Soft machined edges','BEVEL')
    mod.width=width
    mod.segments=segments
    return ob

def cylinder(name, radius, depth, z, mat, group='01', vertices=192):
    bpy.ops.mesh.primitive_cylinder_add(vertices=vertices, radius=radius, depth=depth, location=(0,0,z))
    ob=move(bpy.context.object,group,name,mat)
    bevel(ob, min(.045,depth*.15),3)
    for p in ob.data.polygons:
        p.use_smooth = len(p.vertices)==4
    return ob

def ring(name, radius, width, z, mat, group='01', n=256):
    v=[]
    for r in [radius-width/2, radius+width/2]:
        v.extend([(r*math.cos(i*math.tau/n),r*math.sin(i*math.tau/n),z) for i in range(n)])
    return mesh(name,v,[(i,(i+1)%n,(i+1)%n+n,i+n) for i in range(n)],group,mat)

def wedge(name, r0,r1,a0,a1,z0,z1,mat,group='03', steps=5):
    v=[]
    for z in [z0,z1]:
        for r in [r0,r1]:
            v.extend([(r*math.cos(a0+(a1-a0)*i/steps), r*math.sin(a0+(a1-a0)*i/steps),z) for i in range(steps+1)])
    s=steps+1
    f=[]
    for i in range(steps):
        f.extend([(i,i+1,s+i+1,s+i),(2*s+i,3*s+i,3*s+i+1,2*s+i+1),
                  (i,2*s+i,2*s+i+1,i+1),(s+i,s+i+1,3*s+i+1,3*s+i)])
    f.extend([(0,s,3*s,2*s),(s-1,2*s-1,4*s-1,3*s-1)])
    return bevel(mesh(name,v,f,group,mat),.035,2)

def cube(name,loc,scale,mat,group='02',bevel_width=.02):
    bpy.ops.mesh.primitive_cube_add(size=1,location=loc)
    ob=move(bpy.context.object,group,name,mat)
    ob.scale=scale
    bpy.ops.object.transform_apply(location=False,rotation=False,scale=True)
    if bevel_width:
        bevel(ob,bevel_width,3)
    return ob

# Flat unobstructed regulation court with fine inlaid concentric markings.
cylinder('Court | structural foundation',18.52,.5,-.24,black)
cylinder('Court | continuous playing surface',18,.12,.01,floor)
for r in [1.5,3,8]:
    ring('Regulation inlay | radius %.1f m'%r,r,.044,.074,lines)
ring('Boundary | inner ivory line',17.78,.045,.075,lines)
ring('Boundary | bronze threshold',18.08,.16,.073,bronze)
for i in range(120):
    a=i*math.tau/120
    wedge('Padded wall | panel %03d'%i,18.15,18.73,a+.003,a+math.tau/120-.003,.03,.93,blue,'01',4)
    wedge('Wall | bronze cap %03d'%i,18.15,18.73,a+.005,a+math.tau/120-.005,.932,.962,bronze,'01',4)
    if i%5==0:
        wedge('Wall | inset blue locator %03d'%i,18.735,18.755,a+.008,a+.018,.28,.63,ice,'01',1)
ring('Wall | foundation bronze reveal',18.76,.12,-.06,bronze)
ring('Wall | discreet interior light',18.14,.032,.11,ice)

# Narrow layered stone promenade, radial joints and inset brass edging.
for row in range(3):
    for i in range(128):
        a=(i+(row%2)*.5)*math.tau/128
        wedge('Promenade | course %d slab %03d'%(row,i),18.84+row*.73,19.54+row*.73,
              a+.0018,a+math.tau/128-.0018,-.24,random.uniform(-.01,.025),random.choice(pavers),'03',2)
ring('Promenade | outer bronze seam',20.96,.055,.025,bronze,'03')

# The Keep: compact closed mechanical drum, with a real recessed front window.
cylinder('Keep | foot bronze edge',1.02,.09,.115,bronze,'02')
cylinder('Keep | plinth',.91,.17,.22,black,'02')
cylinder('Keep | lower barrel',.8,.55,.545,black,'02')
cylinder('Keep | upper barrel',.8,.64,1.58,black,'02')
for i in range(96):
    a=i*math.tau/96
    mid=a+math.pi/96
    # Front opening faces the hero camera.
    delta=math.atan2(math.sin(mid+math.pi/2),math.cos(mid+math.pi/2))
    if abs(delta)>.38:
        wedge('Keep | window-height shell %02d'%i,.71,.8,a,a+math.tau/96,.82,1.26,black,'02',1)
cube('Keep | recessed scoring glass',(0,-.69,1.04),(.51,.035,.32),amber)
for x in [-.32,.32]:
    cube('Keep | vertical window surround',(x,-.755,1.04),(.065,.11,.52),bronze)
for z in [.81,1.27]:
    cube('Keep | horizontal window surround',(0,-.755,z),(.7,.11,.065),bronze)
for z in [.32,.76,1.36,1.86]:
    cylinder('Keep | bronze compression collar',.819,.038,z,bronze,'02')
cylinder('Keep | closed roof',.825,.10,1.975,black,'02')
ring('Keep | luminous upper halo',.815,.028,2.028,amber,'02')
ring('Keep | roof bronze rim',.71,.045,2.031,bronze,'02')
cylinder('Keep | roof center plate',.47,.025,2.043,black,'02')
for i in range(24):
    a=i*math.tau/24
    ob=cube('Keep | roof radial detail',(math.cos(a)*.59,math.sin(a)*.59,2.04),(.10,.022,.012),bronze)
    ob.rotation_euler.z=a

# Continuous irregular rock core; layered triangulated fracture surfaces.
N=112
levels=[(.0,21.6),(-1.2,21.9),(-3.6,21),(-6.1,19.6),(-8.5,17.2),(-11.0,14.3),(-13.4,11),(-15.2,7.5),(-17,3.6),(-18.3,.3)]
verts=[]
radial=[random.uniform(-.65,.65) for _ in range(N)]
for j,(z,r) in enumerate(levels):
    for i in range(N):
        a=i*math.tau/N
        rr=r+radial[i]+random.uniform(-.6,.6)
        jitter=random.uniform(-.55,.22)
        verts.append((rr*math.cos(a),rr*math.sin(a),min(-.28,z+jitter) if j==0 else z+jitter))
faces=[]
for j in range(len(levels)-1):
    for i in range(N):
        a=j*N+i;b=j*N+(i+1)%N;c=b+N;d=a+N
        faces.extend([(a,b,c),(a,c,d)])
faces.append(tuple(range(N-1,-1,-1)))
core=mesh('Island | monumental fractured basalt core',verts,faces,'04',stone[0])
for m in stone[1:]: core.data.materials.append(m)
for p in core.data.polygons: p.material_index=random.randrange(6)

def rock(name, loc, scale, mat=None, subdivisions=1):
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=subdivisions,radius=1,location=loc)
    ob=move(bpy.context.object,'04',name,mat or random.choice(stone))
    for v in ob.data.vertices:
        v.co *= random.uniform(.82,1.2)
    ob.scale=scale
    ob.rotation_euler=(random.uniform(-.18,.18),random.uniform(-.18,.18),random.random()*math.tau)
    return ob

for layer,(r,z,count,s) in enumerate([(21,-2.2,95,1),(19,-5.6,83,1.25),(16,-9,68,1.25),(11.9,-12.3,48,1.15),(7,-15,30,.9)]):
    for i in range(count):
        a=i*math.tau/count+random.uniform(-.022,.022)
        rock('Cliff | stratum %d fracture %03d'%(layer,i),(r*math.cos(a),r*math.sin(a),z+random.uniform(-.6,.6)),
             (random.uniform(.65,1.35)*s,random.uniform(.7,1.25)*s,random.uniform(1.4,2.7)*s),subdivisions=1)
for i in range(125):
    a=random.random()*math.tau;r=random.uniform(21.02,22.15)
    rock('Rim | weathered outcrop %03d'%i,(r*math.cos(a),r*math.sin(a),random.uniform(-.2,.18)),(random.uniform(.25,.95),random.uniform(.25,.85),random.uniform(.22,.68)),subdivisions=2)
for i in range(42):
    a=random.random()*math.tau;r=random.uniform(11,25);z=random.uniform(-20,-7)
    s=random.uniform(.12,.62)
    rock('Orbit | suspended basalt fragment %02d'%i,(r*math.cos(a),r*math.sin(a),z),(s,s*.8,s*random.uniform(1.3,2.7)))

# Alpine tufts and small violet flowers, all outside the playing enclosure.
v=[];f=[];fv=[];ff=[]
for i in range(650):
    a=random.random()*math.tau;r=random.uniform(20.6,21.85)
    x,y=r*math.cos(a),r*math.sin(a)
    h=random.uniform(.10,.42)
    for j in range(5):
        theta=random.random()*math.tau
        dx,dy=math.cos(theta),math.sin(theta)
        b=len(v)
        v.extend([(x-dy*.022,y+dx*.022,.0),(x+dy*.022,y-dx*.022,.0),(x+dx*h*.5,y+dy*h*.5,h)])
        f.append((b,b+1,b+2))
    if i%3==0:
        for j in range(4):
            xx=x+random.uniform(-.12,.12);yy=y+random.uniform(-.12,.12);zz=h*random.uniform(.65,1.2)
            b=len(fv);s=.048
            fv.extend([(xx-s,yy,zz),(xx,yy-s,zz),(xx+s,yy,zz),(xx,yy+s,zz),(xx,yy,zz+.07)])
            ff.extend([(b,b+1,b+4),(b+1,b+2,b+4),(b+2,b+3,b+4),(b+3,b,b+4)])
mesh('Botany | windswept alpine grasses',v,f,'05',moss)
mesh('Botany | violet saxifrage clusters',fv,ff,'05',lavender)

# Camera: elevated three-quarter architectural hero view.
bpy.ops.object.camera_add(location=(37,-61,43))
cam=move(bpy.context.object,'07','Camera | HERO')
target=Vector((0,0,-4.5))
cam.rotation_euler=(target-cam.location).to_track_quat('-Z','Y').to_euler()
cam.data.type='ORTHO';cam.data.ortho_scale=66
cam.data.lens=48
scene.camera=cam
bpy.context.view_layer.update()
right=cam.rotation_euler.to_matrix()@Vector((1,0,0))
up=cam.rotation_euler.to_matrix()@Vector((0,1,0))
back=cam.rotation_euler.to_matrix()@Vector((0,0,-1))

# Procedural nebula backcloth, textured in object coordinates and fully editable.
neb=bpy.data.materials.new('Cosmos | layered indigo and amethyst nebula');neb.use_nodes=True
n=neb.node_tree.nodes;l=neb.node_tree.links;n.clear()
tc=n.new('ShaderNodeTexCoord')
mapping=n.new('ShaderNodeVectorMath');mapping.operation='MULTIPLY';mapping.inputs[1].default_value=(2.2,4.5,1)
l.new(tc.outputs['Generated'],mapping.inputs[0])
tex=n.new('ShaderNodeTexNoise');tex.inputs['Scale'].default_value=2.5;tex.inputs['Detail'].default_value=7;tex.inputs['Roughness'].default_value=.72
l.new(mapping.outputs[0],tex.inputs['Vector'])
ramp=n.new('ShaderNodeValToRGB')
stops=[(.22,(.001,.002,.007,1)),(.40,(.004,.007,.021,1)),(.51,(.015,.022,.065,1)),(.60,(.075,.027,.125,1)),(.68,(.19,.075,.18,1)),(.78,(.25,.23,.38,1))]
cr=ramp.color_ramp
cr.elements.remove(cr.elements[1])
cr.elements[0].position=stops[0][0];cr.elements[0].color=stops[0][1]
for pos,col in stops[1:]: cr.elements.new(pos).color=col
l.new(tex.outputs['Fac'],ramp.inputs[0])
em=n.new('ShaderNodeEmission');em.inputs[1].default_value=.7
l.new(ramp.outputs[0],em.inputs[0]);o=n.new('ShaderNodeOutputMaterial');l.new(em.outputs[0],o.inputs[0])
bgcenter=target+back*85
v=[tuple(bgcenter+right*x+up*y) for x,y in [(-65,-50),(65,-50),(65,50),(-65,50)]]
mesh('Cosmos | procedural nebula backdrop',v,[(0,1,2,3)],'06',neb)

# Thousands of tiny emissive points, with a restrained handful of diffraction crosses.
stars=[emission('Stars | color %d'%i,c,s) for i,(c,s) in enumerate([((.55,.73,1),2),((1,.84,.62),2.5),((.8,.87,1),4)])]
v=[];f=[]
for i in range(2200):
    x=random.uniform(-43,43);y=random.uniform(-32,32)
    center=target+back*78+right*x+up*y
    s=random.choices([random.uniform(.008,.024),random.uniform(.025,.048)],[.92,.08])[0]
    b=len(v)
    v.extend([tuple(center+right*dx+up*dy) for dx,dy in [(-s,0),(0,-s),(s,0),(0,s)]])
    f.append((b,b+1,b+2,b+3))
ob=mesh('Cosmos | distant star field',v,f,'06',stars[0])
for m in stars[1:]:ob.data.materials.append(m)
for p in ob.data.polygons:p.material_index=random.randrange(3)
for i,(x,y,s) in enumerate([(-27,9,.23),(24,16,.25),(18,-12,.16),(-22,-16,.18),(9,19,.2)]):
    center=target+back*76+right*x+up*y
    v=[tuple(center+right*dx+up*dy) for dx,dy in [(-s,0),(-.025,-.025),(0,-s),(.025,-.025),(s,0),(.025,.025),(0,s),(-.025,.025)]]
    mesh('Cosmos | bright star %02d'%i,v,[tuple(range(8))],'06',stars[2])

planetmat=material('Planet | ancient cobalt world',(.055,.11,.21),.2,.85,1.7)
def planet(name,x,y,r,depth,mat):
    pos=target+back*depth+right*x+up*y
    bpy.ops.mesh.primitive_uv_sphere_add(segments=96,ring_count=64,radius=r,location=pos)
    ob=move(bpy.context.object,'06',name,mat)
    for p in ob.data.polygons:p.use_smooth=True
    return ob
planet('Cosmos | distant blue planet',-23,15,4.3,55,planetmat)
planet('Cosmos | companion moon',-17.5,14,1,58,stone[3])

def area(name,loc,energy,color,size,target=(0,0,-3)):
    bpy.ops.object.light_add(type='AREA',location=loc)
    ob=move(bpy.context.object,'07',name)
    ob.data.energy=energy;ob.data.color=color;ob.data.shape='DISK';ob.data.size=size
    ob.rotation_euler=(Vector(target)-ob.location).to_track_quat('-Z','Y').to_euler()
    return ob
area('Light | warm celestial key',(-22,-30,38),23000,(1,.83,.63),22)
area('Light | glacial rim',(18,24,27),31000,(.38,.60,1),18)
area('Light | soft front fill',(12,-38,3),12500,(.47,.62,1),25,(0,0,-7))
area('Light | amethyst lower bounce',(-20,4,-15),7500,(.51,.25,1),14,(0,0,-9))
bpy.ops.object.light_add(type='SUN',location=(-30,-30,40))
sun=move(bpy.context.object,'07','Light | distant sun');sun.data.energy=1.4;sun.data.angle=.12
sun.rotation_euler=(math.radians(24),math.radians(-24),math.radians(-28))
world=bpy.data.worlds.new('Cosmos | quiet ambient');world.use_nodes=True
world.node_tree.nodes['Background'].inputs[0].default_value=(.055,.085,.16,1)
world.node_tree.nodes['Background'].inputs[1].default_value=.32
scene.world=world
scene.render.engine='CYCLES'
scene.cycles.samples=48
scene.cycles.use_denoising=True
scene.render.resolution_x=1800;scene.render.resolution_y=1320;scene.render.resolution_percentage=60
scene.render.image_settings.file_format='PNG'
scene.render.filepath=str(OUT/'gyre-cosmic-island-preview.png')
scene.view_settings.view_transform='AgX'
scene.render.film_transparent=False
# Preserve the original scene and expose an organized model in the active viewport.
for area_ui in bpy.context.screen.areas:
    if area_ui.type=='VIEW_3D':
        area_ui.spaces.active.region_3d.view_perspective='CAMERA'
        area_ui.spaces.active.shading.type='MATERIAL'
        area_ui.spaces.active.overlay.show_overlays=False
bpy.ops.wm.save_as_mainfile(filepath=str(OUT/'gyre-cosmic-island.blend'))
result={'scene':scene.name,'objects':len(scene.objects),'file':bpy.data.filepath,'camera':cam.name}
