"""Celestial observatory art pass. Execute through Blender MCP after refinement.

Adds editable architecture outside the regulation court. Original scene is
backed up before the first run; generated objects live in collection 08.
"""
import bpy
import math
import random
import shutil
from pathlib import Path
from mathutils import Vector, Matrix

OUT = Path(__file__).resolve().parent
scene = bpy.data.scenes['GYRE | The Celestial Keep']
bpy.context.window.scene = scene
scene.frame_set(1)
scene.render.fps=24
scene.frame_start=1
scene.frame_end=2400
if bpy.context.object and bpy.context.object.mode != 'OBJECT':
    bpy.ops.object.mode_set(mode='OBJECT')
backup = Path('/tmp/gyre-cosmic-island-before-observatory.blend')
if not backup.exists():
    shutil.copy2(OUT / 'gyre-cosmic-island.blend', backup)
collection = bpy.data.collections.get('08 | Celestial observatory')
if collection is None:
    collection = bpy.data.collections.new('08 | Celestial observatory')
    scene.collection.children.link(collection)
else:
    for obj in list(collection.objects):
        bpy.data.objects.remove(obj, do_unlink=True)
rng = random.Random(71039)

def material(name, color, metal=0, rough=.45, glow=0):
    mat = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    mat.diffuse_color = (*color, 1)
    mat.use_nodes = True
    shader = mat.node_tree.nodes.get('Principled BSDF')
    shader.inputs['Base Color'].default_value = (*color, 1)
    shader.inputs['Metallic'].default_value = metal
    shader.inputs['Roughness'].default_value = rough
    shader.inputs['Emission Color'].default_value = (*color, 1)
    shader.inputs['Emission Strength'].default_value = glow
    return mat

bronze = material('Observatory | brushed pale gold', (.52,.32,.12), .82,.28)
dark = material('Observatory | midnight enamel', (.024,.033,.076), .48,.31)
stone = material('Observatory | carved blue slate', (.09,.12,.19), .18,.6)
teal = material('Observatory | luminous aquamarine', (.08,.64,.78), .25,.28, 2.4)
violet = material('Observatory | amethyst crystal', (.26,.08,.55), .35,.24,.45)
warm = material('Observatory | starlight inlay', (.9,.57,.22), .5,.27,1.5)
for mat,frequency in [(teal,.65),(warm,.43),(violet,.51)]:
    mat['gyrePulse']={'amplitude':.12,'frequency':frequency,'phase':0.0}

def finish(obj, name, mat):
    obj.name = name
    for coll in list(obj.users_collection):
        coll.objects.unlink(obj)
    collection.objects.link(obj)
    obj.data.materials.clear()
    obj.data.materials.append(mat)
    return obj

def tube(name, points, radius, mat, cyclic=False):
    data = bpy.data.curves.new(name, 'CURVE')
    data.dimensions = '3D'
    data.resolution_u = 1
    data.bevel_depth = radius
    data.bevel_resolution = 2
    spline = data.splines.new('POLY')
    spline.points.add(len(points)-1)
    for p, co in zip(spline.points, points):
        p.co = (*co, 1)
    spline.use_cyclic_u = cyclic
    obj = bpy.data.objects.new(name, data)
    collection.objects.link(obj)
    data.materials.append(mat)
    return obj

def arc(name, radius, z, mat, thickness=.07, start=0, end=math.tau, tilt=0, center=(0,0,0)):
    rotation = Matrix.Rotation(tilt, 3, 'X')
    pts = [Vector(center) + rotation @ Vector((radius*math.cos(t), radius*math.sin(t), z))
           for t in [start+(end-start)*i/192 for i in range(193)]]
    return tube(name, pts, thickness, mat)

def block(name, location, scale, mat, rotation=0, bevel=.04):
    bpy.ops.mesh.primitive_cube_add(size=1, location=location)
    obj = finish(bpy.context.object, name, mat)
    obj.scale = scale
    obj.rotation_euler.z = rotation
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    mod = obj.modifiers.new('Dressed edges', 'BEVEL')
    mod.width = bevel
    mod.segments = 2
    obj.modifiers.new('Corner normals', 'WEIGHTED_NORMAL')
    return obj

def crystal(name, location, radius, height, mat, lean=0):
    vertices = []
    for z, r in [(0,.75*radius),(.18*height,radius),(.74*height,.72*radius)]:
        for i in range(6):
            a=i*math.tau/6
            vertices.append((r*math.cos(a),r*math.sin(a),z))
    vertices.append((radius*.25,0,height))
    faces=[tuple(reversed(range(6)))]
    for level in range(2):
        for i in range(6):
            j=(i+1)%6
            faces.append((level*6+i,level*6+j,(level+1)*6+j,(level+1)*6+i))
    faces += [(12+i,12+(i+1)%6,18) for i in range(6)]
    mesh=bpy.data.meshes.new(name)
    mesh.from_pydata(vertices,[],faces)
    obj=bpy.data.objects.new(name,mesh)
    collection.objects.link(obj)
    obj.location=location
    obj.rotation_euler=(lean,-lean*.6,rng.random()*math.tau)
    mesh.materials.append(mat)
    return obj

def arch_segment(name, inner, outer, start, end, y, depth, mat):
    vertices=[]
    for yy in (y-depth/2,y+depth/2):
        for r in (inner,outer):
            for i in range(9):
                a=start+(end-start)*i/8
                vertices.append((r*math.cos(a),yy,1+r*math.sin(a)))
    faces=[]
    for i in range(8):
        faces += [(i,i+1,10+i,9+i),(18+i,27+i,28+i,19+i),
                  (i,18+i,19+i,i+1),(9+i,10+i,28+i,27+i)]
    faces += [(0,9,27,18),(8,26,35,17)]
    mesh=bpy.data.meshes.new(name)
    mesh.from_pydata(vertices,[],faces)
    mesh.update()
    obj=bpy.data.objects.new(name,mesh)
    collection.objects.link(obj)
    mesh.materials.append(mat)
    bevel=obj.modifiers.new('Hand-finished segment edges','BEVEL')
    bevel.width=.035
    bevel.segments=2
    obj.modifiers.new('Segment corner normals','WEIGHTED_NORMAL')
    return obj

def rock_shard(name, location, scale, mat):
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=2,radius=1,location=location)
    obj=finish(bpy.context.object,name,mat)
    for v in obj.data.vertices:
        v.co*=rng.uniform(.86,1.14)
    obj.scale=scale
    obj.rotation_euler.z=rng.random()*math.tau
    return obj

def motion_group(name, objects, pivot=(0,0,0), spin=0, bob=0, frequency=.4, phase=0):
    """Same motion metadata drives Blender timeline and the runtime controller."""
    objects=set(objects)
    group=bpy.data.objects.new(name,None)
    collection.objects.link(group)
    group.location=pivot
    group.empty_display_type='PLAIN_AXES'
    group['gyreMotion']={'spin':spin,'bob':bob,'frequency':frequency,'phase':phase}
    bpy.context.view_layer.update()
    for obj in objects:
        if obj.parent in objects:
            continue
        matrix=obj.matrix_world.copy()
        obj.parent=group
        obj.matrix_world=matrix
    if spin:
        group.driver_add('rotation_euler',2).driver.expression=f'{spin}*(frame-1)/24'
    if bob:
        group.driver_add('location',2).driver.expression=f'{pivot[2]}+{bob}*(sin((frame-1)/24*{frequency}+{phase})-sin({phase}))'
    return group

# Precision-machined orbital bands cradle the irregular geology.
arc('Orrery | equatorial gold rail',25.2,-4.2,bronze,.15,tilt=.10)
arc('Orrery | equatorial light channel',25.2,-3.98,teal,.032,tilt=.10)
outer=arc('Orrery | outer celestial orbit',29.4,-10.0,bronze,.095,tilt=-.19)
outer_light=arc('Orrery | outer orbit luminous edge',29.4,-9.84,warm,.025,tilt=-.19)
motion_group('Motion | slow outer orbit',[outer,outer_light],spin=.024)
# Small wandering stars trace a separate orbit beneath the court.
motes=[]
for i in range(5):
    a=i*math.tau/5
    bpy.ops.mesh.primitive_uv_sphere_add(segments=12,ring_count=6,radius=.13,location=(27.3*math.cos(a),27.3*math.sin(a),-6.8))
    motes.append(finish(bpy.context.object,'Orrery | orbiting star %d'%i,teal))
    motes.append(arc('Orrery | starlight wake %d'%i,27.3,-6.8,teal,.018,start=a-.09,end=a))
motion_group('Motion | wandering stars',motes,spin=-.055)
for i in range(96):
    a=i*math.tau/96
    length=.7 if i%8==0 else .28
    pts=[(r*math.cos(a),r*math.sin(a),-4.2+.10*r*math.sin(a)) for r in (25.0,25.0+length)]
    tube('Orrery | engraved index %03d'%i,pts,.025,warm if i%8==0 else bronze)

# A grand astrolabe rises behind the island; its open arch frames the court.
for radius,thickness,mat in [(20.8,.24,bronze),(20.35,.055,teal),(21.25,.07,bronze)]:
    pts=[(radius*math.cos(a),24.5,1.0+radius*math.sin(a)) for a in [math.pi*i/160 for i in range(161)]]
    tube('Astrolabe | crown %.2f'%radius,pts,thickness,mat)
for i in range(49):
    a=math.pi*i/48
    r1,r2=(20.82,21.8) if i%4==0 else (20.82,21.15)
    tube('Astrolabe | radial graduation %02d'%i,[(r*math.cos(a),24.5,1+r*math.sin(a)) for r in (r1,r2)],.035,bronze)
for i in range(32):
    start=math.pi*i/32+.009
    end=math.pi*(i+1)/32-.009
    arch_segment('Astrolabe | enamel voussoir %02d'%i,20.48,21.10,start,end,24.5,.46,dark)
    arch_segment('Astrolabe | gilded facing %02d'%i,20.48,20.57,start,end,24.22,.07,bronze)
    a=(start+end)/2
    for r in (20.67,20.96):
        bpy.ops.mesh.primitive_uv_sphere_add(segments=8,ring_count=4,radius=.064,
            location=(r*math.cos(a),24.21,1+r*math.sin(a)))
        finish(bpy.context.object,'Astrolabe | flush gold rivet',bronze)
for x in (-20.8,20.8):
    block('Astrolabe | anchored pedestal',(x,24.5,-.2),(2.6,2.6,2.4),stone,bevel=.15)
    block('Astrolabe | pedestal gold cornice',(x,24.5,1),(2.9,2.9,.16),bronze)
    rock_shard('Astrolabe | ancient foundation',(x,24.5,-4),(3.3,3.2,5.3),stone)
    for j in range(7):
        a=j*math.tau/7
        rock_shard('Astrolabe | buttress stratum',(x+2*math.cos(a),24.5+2*math.sin(a),-3-rng.random()*3),(.8,1.0,3.6),stone)
    for offset in (-.65,0,.65):
        tube('Astrolabe | foundation gold channel',[(x+offset,22.89,-1.1),(x+offset,22.89,.75)],.028,bronze)
    crystal('Astrolabe | pedestal geode',(x+1.5,24.5,-.5),.45,1.8,teal)

# Keystone: a suspended four-point star set into a concentric gold instrument.
for radius in (1.0,1.25):
    pts=[(radius*math.cos(a),24.0,21.8+radius*math.sin(a)) for a in [math.tau*i/64 for i in range(65)]]
    tube('Astrolabe | keystone bezel',pts,.055,bronze)
star_points=[(0,23.97,23.5),(.27,23.97,22.08),(1.1,23.97,21.8),(.27,23.97,21.52),
             (0,23.97,20.1),(-.27,23.97,21.52),(-1.1,23.97,21.8),(-.27,23.97,22.08)]
tube('Astrolabe | keystone star',star_points,.07,warm,True)

# Visible couplings and braces make the orbital rails feel fabricated.
for i in range(12):
    a=i*math.tau/12
    z=-4.2+.10*25.2*math.sin(a)
    block('Orrery | expansion-joint saddle',(25.2*math.cos(a),25.2*math.sin(a),z),(.58,.46,.45),dark,a,.055)
    for offset in (-.16,.16):
        block('Orrery | gold joint strap',(25.2*math.cos(a),25.2*math.sin(a),z+offset),(.65,.5,.055),bronze,a,.015)
    if i%2==0:
        tube('Orrery | bronze structural outrigger',[(20.2*math.cos(a),20.2*math.sin(a),-2.4),
            (22.7*math.cos(a),22.7*math.sin(a),z-.8),(25.2*math.cos(a),25.2*math.sin(a),z)],.09,bronze)

# Bespoke terrace jewelry: thin concentric brass inlays and compass medallions.
for radius in (19.15,20.45,20.62):
    arc('Promenade | brass inlay %.2f'%radius,radius,.18,bronze,.025)
for i in range(12):
    a=i*math.tau/12
    center=Vector((19.85*math.cos(a),19.85*math.sin(a),.19))
    arc('Promenade | compass bezel %02d'%i,.32,0,bronze,.035,center=center)
    for j in range(4):
        b=j*math.pi/2+a
        tube('Promenade | compass engraving', [center+Vector((.27*math.cos(b),.27*math.sin(b),0)),center],.02,warm)

# Three asymmetrical watchstones establish scale beyond the rim.
for index,(angle,height) in enumerate([(28,5.8),(91,8.8),(151,6.8)]):
    a=math.radians(angle)
    x,y=22.7*math.cos(a),22.7*math.sin(a)
    block('Watchstone | stepped plinth %d'%index,(x,y,-.25),(2.4,2.4,.7),stone,a,.12)
    block('Watchstone | foot trim %d'%index,(x,y,.16),(2.55,2.55,.14),bronze,a)
    block('Watchstone | enamel monolith %d'%index,(x,y,height/2),(.95,1.05,height),dark,a,.11)
    for dz in (.4,height-.4):
        block('Watchstone | collar',(x,y,dz),(1.15,1.25,.12),bronze,a)
    tube('Watchstone | luminous spine',[(x,y-.54,.8),(x,y-.54,height-.7)],.045,teal)
    crystal('Watchstone | star tip',(x,y,height),.45,1.1,warm)

# Mineral outcrops: deliberate clusters with varied proportions, never on court.
for index,(angle,radius) in enumerate([(12,22),(65,22),(118,22),(177,22),(213,22),(280,22),(325,22)]):
    a=math.radians(angle)
    x,y=radius*math.cos(a),radius*math.sin(a)
    for j in range(5):
        crystal('Minerals | cluster %d shard %d'%(index,j),(x+rng.uniform(-.85,.85),y+rng.uniform(-.85,.85),-.5),rng.uniform(.18,.4),rng.uniform(.8,2.5),teal if j==0 else violet,rng.uniform(-.25,.25))

# Hanging luminous seams split the dark cliff, with interrupted branching paths.
for i in range(17):
    a=math.tau*i/17+.08
    pts=[]
    for j in range(8):
        z=-.6-j*1.65
        r=22.0-j*.82+rng.uniform(-.3,.35)
        aa=a+rng.uniform(-.025,.025)
        pts.append((r*math.cos(aa),r*math.sin(aa),z))
    tube('Geode | luminous fissure %02d'%i,pts,.035,teal)

# Satellite fragments carry small antique armillary instruments.
for index,(x,y,z,size) in enumerate([(-31,9,-4,2.5),(28,19,-1,2.0),(31,-14,-15,1.4),(-25,-21,-12,1.1)]):
    before=set(collection.objects)
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=2,radius=1,location=(x,y,z))
    rock=finish(bpy.context.object,'Satellite | carved fragment %d'%index,stone)
    for v in rock.data.vertices:
        v.co*=rng.uniform(.85,1.18)
    rock.scale=(size,size*.8,size*1.9)
    for j in range(6):
        a=j*math.tau/6
        rock_shard('Satellite | hanging stratum',(x+size*.65*math.cos(a),y+size*.55*math.sin(a),z-size*.6),
            (size*.32,size*.34,size*rng.uniform(.8,1.4)),stone)
    arc('Satellite | crown stone rim',size*.63,0,bronze,.08,center=(x,y,z+size*1.4))
    for j in range(3):
        crystal('Satellite | mineral crown',(x+rng.uniform(-.6,.6),y+rng.uniform(-.6,.6),z+size*1.5),.22,.9,violet)
    if index<2:
        for j,tilt in enumerate((.15,1.25)):
            ring=arc('Satellite | armillary ring',size*.9,0,bronze,.055,tilt=tilt,center=(x,y,z+size*2.8))
            motion_group('Motion | armillary %d-%d'%(index,j),[ring],pivot=(x,y,z+size*2.8),spin=.18 if j else -.12)
        crystal('Satellite | trapped starlight',(x,y,z+size*2.8-.3),.2,.65,teal)
    motion_group('Motion | floating shrine %d'%index,set(collection.objects)-before,
        pivot=(x,y,z),spin=.018*(-1 if index%2 else 1),bob=.35+index*.07,frequency=.38+index*.04,phase=index*.9)

# Permanent art direction adjustments are absolute, making this pass repeatable.
for mat in bpy.data.materials:
    if mat.name.startswith('Basalt |'):
        n=int(mat.name[-2:])
        color=(.038+n*.009,.052+n*.009,.095+n*.014,1)
        mat.diffuse_color=color
        shader=mat.node_tree.nodes.get('Principled BSDF')
        shader.inputs['Base Color'].default_value=color
        shader.inputs['Metallic'].default_value=.16
    if mat.name.startswith('Terrace |'):
        mat.node_tree.nodes.get('Principled BSDF').inputs['Roughness'].default_value=.52
planet=bpy.data.objects['Cosmos | distant blue planet']
limb=bpy.data.objects['Cosmos | blue atmospheric limb']
planet.scale=(2.35,)*3
limb.scale=(2.35*1.013,)*3
# Keep the cobalt planet in the upper left of the wider composition.
planet.location=(-50,32,-17)
limb.location=planet.location
moon=bpy.data.objects['Cosmos | companion moon']
moon.location=(-37,35,-9)
scene.camera.data.ortho_scale=85
target=Vector((0,0,-2))
scene.camera.rotation_euler=(target-scene.camera.location).to_track_quat('-Z','Y').to_euler()
scene.render.resolution_x=2400
scene.render.resolution_y=2000
scene.render.resolution_percentage=100
scene.cycles.samples=48
scene.cycles.use_denoising=True
scene['Art direction']='Celestial observatory: carved slate, pale gold astrolabes, aquamarine geodes, satellite shrines.'
scene['Observatory revision']=1
for mat in (teal,warm,violet):
    shader=mat.node_tree.nodes.get('Principled BSDF')
    strength=shader.inputs['Emission Strength']
    base=strength.default_value
    mat['gyreEmission']=base
    pulse=mat['gyrePulse']
    strength.driver_add('default_value').driver.expression=f'{base}*(1+{pulse["amplitude"]}*sin((frame-1)/24*{pulse["frequency"]}))'
scene.frame_set(1)
bpy.context.view_layer.update()
bpy.ops.wm.save_as_mainfile(filepath=str(OUT/'gyre-cosmic-island.blend'))
result={'new_objects':len(collection.objects),'blend':str(OUT/'gyre-cosmic-island.blend'),'backup':str(backup)}
