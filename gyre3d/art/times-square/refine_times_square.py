"""Refine the authored scene's illumination, original screen art and facade detail.

Run once after build_times_square.py, before export_runtime.py.
"""
import bpy
import math
import numpy as np
from pathlib import Path
from mathutils import Vector

OUT=Path(__file__).resolve().parent
scene=bpy.data.scenes["GYRE | Times Square Afterglow"]
bpy.context.window.scene=scene

def shader(name):
    return bpy.data.materials["TS | "+name].node_tree.nodes.get("Principled BSDF")

shader("Warm windows").inputs["Emission Strength"].default_value=.26
shader("Warm windows").inputs["Base Color"].default_value=(.24,.12,.045,1)
shader("Cool windows").inputs["Emission Strength"].default_value=.14
shader("Cool windows").inputs["Base Color"].default_value=(.04,.08,.13,1)
shader("Stair light").inputs["Emission Strength"].default_value=1.2
for i in range(5):
    p=shader("Granite %02d"%i)
    p.inputs["Base Color"].default_value=(.075+i*.004,.081+i*.004,.1+i*.006,1)
    p.inputs["Roughness"].default_value=.42

# Cloud fields and fine starbursts replace the repeated line art. Each campaign
# has a different composition, with five packed maps shared by all screen banks.
for k in range(5):
    im=bpy.data.images["TS | Cosmic motion %d"%k]; w,h=im.size
    yy,xx=np.mgrid[0:h,0:w].astype(np.float32); u=xx/w; v=yy/h
    rnd=np.random.default_rng(9200+k)
    turbulence=np.zeros((h,w),np.float32)
    for octave in range(1,7):
        phase=rnd.uniform(0,math.tau,3); f=2**octave
        turbulence+=(np.sin(u*f*2.2+phase[0]+np.sin(v*f*.8+phase[2]))*np.cos(v*f*1.7+phase[1]))/(octave*1.8)
    if k==1:
        flow=v-.43-.17*np.sin(u*6)-turbulence*.1
        envelope=np.exp(-flow**2*18)
        threads=(.5+.5*np.sin(flow*320+u*8))**22
        intensity=envelope*(.16+.55*threads+.2*turbulence)
        rgb=intensity[:,:,None]*np.array([.03,.95,.7])+np.array([.004,.022,.04])
    elif k==2:
        dx=(u-.5)*.8; dy=v-.59; radius=np.sqrt(dx*dx+dy*dy)
        globe=radius<.30
        limb=np.clip(1-radius/.3,0,1)**.35
        veins=np.clip(.28+turbulence*.45,0,1)
        rgb=np.zeros((h,w,3))+np.array([.013,.005,.045])
        rgb+=np.exp(-((radius-.304)/.012)**2)[:,:,None]*np.array([.36,.2,.9])
        rgb+=globe[:,:,None]*limb[:,:,None]*(veins[:,:,None]*np.array([.12,.29,.8])+np.array([.06,.025,.15]))
        rgb+=np.exp(-((radius-.30)/.004)**2)[:,:,None]*np.array([.7,.55,1])
    else:
        cx,cy=[(.72,.38),(.5,.6),(.5,.6),(.25,.63),(.6,.45)][k]
        dx=(u-cx)*.75; dy=v-cy; radius=np.sqrt(dx*dx+dy*dy)+.003
        angle=np.arctan2(dy,dx)
        beams=np.clip(np.sin(angle*19+np.sin(angle*11)*2+turbulence*.45),0,1)**22
        core=np.exp(-radius*27)*2.4
        rays=beams*np.exp(-radius*5)*(.15+.4*np.sin(radius*95+turbulence*3)**2)
        cloud=np.exp(-(v-.35-u*.27-turbulence*.11)**2*20)*(.3+.2*turbulence)
        hue=np.array([.15,.23,1]) if k in [0,4] else np.array([1,.23,.018])
        rgb=(core+rays)[:,:,None]*np.array([.65,.8,1] if k!=3 else [1,.8,.34])
        rgb+=cloud[:,:,None]*hue
        if k==0: rgb+=np.exp(-(v-.76+u*.27-turbulence*.14)**2*38)[:,:,None]*np.array([.65,.025,.23])*.6
        rgb+=np.array([.008,.01,.035])
    star=rnd.random((h,w)); sparks=np.where(star>.998,((star-.998)/.002)**3,0)
    rgb+=sparks[:,:,None]*.85
    rgba=np.ones((h,w,4),np.float32); rgba[:,:,:3]=np.clip(rgb,0,1)
    im.pixels.foreach_set(rgba.ravel()); im.filepath_raw=str(OUT/("billboard-%d.png"%k)); im.save()
    # Saving clears is_dirty; explicitly replace the previous packed payload.
    png=Path(im.filepath_raw).read_bytes(); im.pack(data=png, data_len=len(png))
    shader("Cosmic LED %d"%k).inputs["Emission Strength"].default_value=2.1

# Narrow window apertures and explicit mullions replace broad luminous slabs.
for obj in scene.objects:
    if obj.type!="MESH" or not obj.name.startswith(("TS | Warm windows", "TS | Cool windows")):
        continue
    if "TS | 02 | Architecture" not in [c.name for c in obj.users_collection]:
        continue
    for poly in obj.data.polygons:
        if len(poly.vertices)!=4: continue
        verts=[obj.data.vertices[i] for i in poly.vertices]
        if min(v.co.z for v in verts)<9: continue
        center=sum((v.co for v in verts),Vector())/4
        for vert in verts:
            for axis in [0,1]: vert.co[axis]=center[axis]+(vert.co[axis]-center[axis])*.65

# Ground-floor detailing on the inward-facing tower bases: warm shops, canopy,
# columns and marquee text, so the buildings meet a believable pedestrian street.
col=bpy.data.collections.new("TS | 07 | Facade refinement"); scene.collection.children.link(col)
verts=[]; faces=[]
def cube(pos,size):
    start=len(verts); x,y,z=pos; w,d,h=(t/2 for t in size)
    verts.extend([(x+a*w,y+b*d,z+c*h) for a,b,c in [(-1,-1,-1),(1,-1,-1),(1,1,-1),(-1,1,-1),(-1,-1,1),(1,-1,1),(1,1,1),(-1,1,1)]])
    faces.extend([tuple(start+i for i in inds) for inds in [(0,3,2,1),(4,5,6,7),(0,1,5,4),(1,2,6,5),(2,3,7,6),(3,0,4,7)]])

for side in [-1,1]:
    for j,y in enumerate([-48,-22,5,33,62,92]):
        x=side*(67+(j%2)*3-(18+(j%3)*3)/2-.1)
        for offset in range(-10,11,3): cube((x,y+offset,2.5),(.075,2.3,3.6))
data=bpy.data.meshes.new("TS | Shop glazing"); data.from_pydata(verts,[],faces); data.materials.append(bpy.data.materials["TS | Warm windows"])
ob=bpy.data.objects.new("TS | Illuminated shopfronts",data); col.objects.link(ob)
verts=[]; faces=[]
for side in [-1,1]:
    for j,y in enumerate([-48,-22,5,33,62,92]):
        x=side*(67+(j%2)*3-(18+(j%3)*3)/2-.3)
        cube((x,y,5), (2,23,.24))
        for offset in range(-11,12,3): cube((x,y+offset,2.5),(.22,.2,5))
        for offset in range(-10,11,3):
            for z in [1.6,3]: cube((x,y+offset,z),(.16,2.7,.05))
data=bpy.data.meshes.new("TS | Shop framing"); data.from_pydata(verts,[],faces); data.materials.append(bpy.data.materials["TS | Graphite architectural metal"])
ob=bpy.data.objects.new("TS | Storefront mullions and awnings",data); col.objects.link(ob)

# Lift the court in the composition while keeping a monumental skyline overhead.
cam=scene.camera; cam.location=(24,-52,25)
cam.rotation_euler=(Vector((0,15,11))-cam.location).to_track_quat("-Z","Y").to_euler()
cam.data.lens=29
scene.render.resolution_x=2100; scene.render.resolution_y=1400
scene.render.resolution_percentage=60; scene.cycles.samples=24
scene.render.filepath=str(OUT/"gyre-times-square-hero.png")
bpy.ops.wm.save_as_mainfile(filepath=str(OUT/"gyre-times-square.blend"))
result={"scene":scene.name,"objects":len(scene.objects)}
