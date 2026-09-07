"""Build an original Times Square arena via Blender MCP. No downloaded assets.

Execute with __file__ set to this file. Uses meters, XY ground, Z up.
City geometry is batched by material; the preview court is excluded from export.
"""
import bpy
import math
import random
import numpy as np
from pathlib import Path
from mathutils import Vector

OUT = Path(__file__).resolve().parent
ROOT = OUT.parent.parent
OUT.mkdir(parents=True, exist_ok=True)
rng = random.Random(7142026)
scene = bpy.data.scenes.new("GYRE | Times Square Afterglow")
bpy.context.window.scene = scene
scene.unit_settings.system = "METRIC"
scene["Reference"] = "docs/concepts/gyre-court-times-square.png"
scene["Court contract"] = "36m diameter; runtime owns all court geometry and animated Keep."
collections = {}
for name in ["01 | Plaza", "02 | Architecture", "03 | Billboards", "04 | Street life", "05 | Preview court", "06 | Lighting"]:
    col = bpy.data.collections.new("TS | " + name)
    scene.collection.children.link(col)
    collections[name[:2]] = col

def material(name, color, metal=0.0, rough=.5, emission=0):
    mat = bpy.data.materials.new("TS | " + name)
    mat.diffuse_color = (*color, 1)
    mat.use_nodes = True
    p = mat.node_tree.nodes.get("Principled BSDF")
    p.inputs["Base Color"].default_value = (*color, 1)
    p.inputs["Metallic"].default_value = metal
    p.inputs["Roughness"].default_value = rough
    p.inputs["Emission Color"].default_value = (*color, 1)
    p.inputs["Emission Strength"].default_value = emission
    return mat

steel = material("Graphite architectural metal", (.025,.038,.063), .65, .32)
glass = material("Midnight curtain glass", (.018,.037,.064), .5, .19)
stone = material("Limestone", (.24,.225,.20), .1, .7)
asphalt = material("Broadway asphalt", (.025,.031,.048), .06, .52)
pavers = [material("Granite %02d" % i, (.085+i*.012,.095+i*.010,.125+i*.013), .15, .36) for i in range(5)]
silver = material("Brushed aluminum", (.26,.32,.4), .8, .3)
white = material("Traffic paint", (.60,.65,.69), 0, .6)
yellow = material("Taxi yellow", (.95,.51,.025), .25, .3)
red = material("Ruby glass stair", (.38,.008,.03), .28, .22, .3)
redlight = material("Stair light", (1,.02,.07), 0, .4, 2)
warm = material("Warm windows", (1,.59,.24), 0, .4, 1.5)
cool = material("Cool windows", (.23,.48,.72), 0, .4, .7)
darkwindow = material("Unlit windows", (.02,.028,.045), .35, .2)
cyan = material("Electric cyan", (.01,.65,.85), 0, .35, 2.5)
pink = material("Electric orchid", (.72,.025,.32), 0, .4, 2)
leaf = material("Plaza planting", (.035,.075,.056), 0, .9)
bark = material("Tree bark", (.075,.05,.04), 0, .9)
wood = material("Bench walnut", (.18,.095,.05), .1, .5)
courtmat = material("Slate performance surface", (.025,.075,.105), 0, .62)
pad = material("Navy padded coping", (.018,.035,.085), .08, .5)
brass = material("Keep bronze", (.5,.26,.08), .75, .32)
chalk = material("Court chalk", (.7,.78,.8), 0, .8)

# Indexed geometry buckets retain UVs and export in a handful of draw calls.
buckets = {}
def face(points, mat, col="02", uv=None):
    b = buckets.setdefault((col,mat.name), [[],[],[],mat])
    start = len(b[0]); b[0].extend(points)
    b[1].append(tuple(range(start,start+len(points))))
    b[2].extend(uv or [(0,0),(1,0),(1,1),(0,1)][:len(points)])

def box(pos, size, mat, col="02", angle=0):
    x,y,z = pos; w,d,h = (v/2 for v in size)
    cs,sn = math.cos(angle),math.sin(angle)
    points = [(x+u*cs-v*sn,y+u*sn+v*cs,z+t) for u,v,t in
              [(-w,-d,-h),(w,-d,-h),(w,d,-h),(-w,d,-h),(-w,-d,h),(w,-d,h),(w,d,h),(-w,d,h)]]
    for inds in [(0,3,2,1),(4,5,6,7),(0,1,5,4),(1,2,6,5),(2,3,7,6),(3,0,4,7)]:
        face([points[i] for i in inds],mat,col)

def ring(radius, width, height, mat, col="05", segments=192, start=0, arc=math.tau):
    for i in range(segments):
        a=start+arc*i/segments; b=start+arc*(i+1)/segments
        face([(r*math.sin(t),r*math.cos(t),height) for r,t in [(radius,a),(radius,b),(radius+width,b),(radius+width,a)]],mat,col)

def cylinder(pos, radius, height, mat, col="04", segments=12):
    x,y,z=pos
    for i in range(segments):
        a=i*math.tau/segments; b=(i+1)*math.tau/segments
        p=(x+radius*math.cos(a),y+radius*math.sin(a)); q=(x+radius*math.cos(b),y+radius*math.sin(b))
        face([(*p,z),(*q,z),(*q,z+height),(*p,z+height)],mat,col)
        face([(x,y,z+height),(*p,z+height),(*q,z+height)],mat,col,[(.5,.5),(0,0),(1,1)])

def text(body, pos, size, mat, col="03", rotation=(math.pi/2,0,0)):
    data=bpy.data.curves.new("TS text | "+body,"FONT"); data.body=body
    data.align_x="CENTER"; data.size=size; data.extrude=.006
    ob=bpy.data.objects.new("TS | "+body,data); collections[col].objects.link(ob)
    ob.location=pos; ob.rotation_euler=rotation; data.materials.append(mat)
    return ob

# Original nebula art, embedded as emission maps. Pixels are authored analytically.
screens=[]
palettes=[((.12,.04,.7),(1,.04,.42)),((.005,.2,.45),(.02,1,.8)),((.14,.02,.34),(.4,.25,1)),((.22,.025,.08),(1,.42,.04)),((.015,.045,.3),(.1,.65,1))]
for k,(low,high) in enumerate(palettes):
    w,h=768,1024
    yy,xx=np.mgrid[0:h,0:w].astype(np.float32); u=xx/w; v=yy/h
    wave=v-.42-.21*np.sin(u*5+k)-.09*np.sin(u*13+k*.7)
    cloud=np.exp(-wave*wave*22)
    filaments=(.5+.5*np.sin(wave*210+np.sin(u*21)*5))**14
    detail=(.5+.5*np.sin(u*65+v*47+np.sin(v*18)*4))
    glow=cloud*(.14+.33*detail+.55*filaments)
    rgb=np.asarray(low)[None,None,:]*(.025+cloud[:,:,None]*.13)+glow[:,:,None]*np.asarray(high)
    # A luminous orbital arc gives each screen a graphic focal point.
    dist=np.sqrt(((u-.65)*.85)**2+(v-.62)**2)
    arc=np.exp(-((dist-(.23+k*.017))/.004)**2)*.7
    rgb+=arc[:,:,None]*np.asarray(high)
    random_pixels=np.random.default_rng(714+k).random((h,w))
    stars=np.where(random_pixels>.9989,((random_pixels-.9989)/.0011)**3,0)
    rgb+=stars[:,:,None]*1.5
    rgba=np.ones((h,w,4),dtype=np.float32); rgba[:,:,:3]=np.clip(rgb,0,1)
    im=bpy.data.images.new("TS | Cosmic motion %d"%k,width=w,height=h)
    im.pixels.foreach_set(rgba.ravel()); im.filepath_raw=str(OUT/("billboard-%d.png"%k)); im.file_format="PNG"; im.save(); im.pack()
    mat=material("Cosmic LED %d"%k,(1,1,1),.0,.42,1.7)
    p=mat.node_tree.nodes.get("Principled BSDF"); tex=mat.node_tree.nodes.new("ShaderNodeTexImage"); tex.image=im
    mat.node_tree.links.new(tex.outputs["Color"],p.inputs["Base Color"])
    mat.node_tree.links.new(tex.outputs["Color"],p.inputs["Emission Color"])
    screens.append(mat)

def billboard(center,width,height,angle,index):
    x,y,z=center; cs,sn=math.cos(angle),math.sin(angle)
    box((x,y,z),(width+.6,.6,height+.6),steel,"03",angle)
    # Local -Y is the screen front, with outward winding and standard UVs.
    face([(x+a*cs+.32*sn,y+a*sn-.32*cs,z+b) for a,b in
          [(-width/2,-height/2),(width/2,-height/2),(width/2,height/2),(-width/2,height/2)]],screens[index%5],"03")
    for dz in [-height/2-.23,height/2+.23]:
        box((x+.36*sn,y-.36*cs,z+dz),(width+.4,.09,.055),cyan if index%2 else pink,"03",angle)

# Plaza stays below the live floor. Broad tiled pedestrian island, two avenues.
box((0,25,-.48),(240,310,.65),asphalt,"01")
for x in range(-41,42,2):
    for y in range(-43,82,2):
        if x*x+y*y<19.0**2: continue
        box((x,y,-.16),(1.975,1.975,.14),rng.choice(pavers),"01")
ring(18.8,.25,-.045,silver,"01")
for x in [-44,44]:
    box((x,20,-.12),(.28,132,.32),stone,"01")
for x in [-48,-52,48,52]:
    for y in range(-100,130,8): box((x,y,-.142),(.1,3,.018),yellow if abs(x)==52 else white,"01")
for y in [-43,52]:
    for x in list(range(-60,-43,2))+list(range(44,61,2)):
        box((x,y,-.13),(1.1,6,.025),white,"01")

def building(x,y,w,d,h,index):
    mat=glass if index%3 else stone
    box((x,y,h/2-.1),(w,d,h),mat)
    box((x,y,4),(w+.6,d+.6,8),steel)
    for z in range(10,int(h),5):
        box((x,y,z),(w+.1,d+.1,.17),silver if index%4==0 else steel)
    # Facade ribs, gridded lit and unlit windows, on all four sides.
    for side in range(4):
        angle=side*math.pi/2; cs,sn=math.cos(angle),math.sin(angle)
        fw,depth=(w,d) if side%2==0 else (d,w)
        count=max(2,int(fw/2.5))
        for j in range(count):
            t=(j+.5)*fw/count-fw/2
            for z in range(11,int(h)-1,3):
                xx=x+t*cs+depth/2*sn; yy=y+t*sn-depth/2*cs
                color=rng.choices([warm,cool,darkwindow],[.26,.17,.57])[0]
                ww=fw/count*.48
                face([(xx+a*cs+.025*sn,yy+a*sn-.025*cs,z+b) for a,b in [(-ww,-.8),(ww,-.8),(ww,.8),(-ww,.8)]],color)
        for t in [-fw/2,0,fw/2]:
            box((x+t*cs+depth/2*sn,y+t*sn-depth/2*cs,h/2),(.12,.15,h),silver if index%3==0 else steel,angle=angle)
    box((x,y,h+.4),(w+.9,d+.9,.7),steel)
    box((x,y,h+2.4),(w*.68,d*.65,4),glass)
    for j in range(3): box((x+(j-1)*2,y,h+4.8),(1.3,2.4,.8),silver)
    # Warm shopfront bays and bronze mullions at pedestrian level.
    for j in range(max(2,int(w/3))):
        xx=x-w/2+1.5+j*3
        box((xx,y-d/2-.04,2.3),(2.2,.06,3.6),warm)
        box((xx,y-d/2-.12,2.2),(.07,.1,4),steel)
    box((x,y-d/2-.8,4.8),(w,1.8,.22),steel)

# Architectural canyon: camera mounts remain inside the building line.
for side in [-1,1]:
    for j,y in enumerate([-48,-22,5,33,62,92]):
        x=side*(67+(j%2)*3); w=18+(j%3)*3; d=23
        h=[68,94,78,116,90,132][j]+(side+1)*8
        building(x,y,w,d,h,j+(side+1)*4)
        angle=-side*math.pi/2
        billboard((x-side*(w/2+.5),y,24),d-1,25,angle,j+(side+1))
        billboard((x-side*(w/2+.6),y,49),d-2,19,angle,j+2)
    for j in range(5): building(side*(88+j%2*17),j*37-42,22,27,100+rng.random()*80,j)
# Northern perspective and the One Times Square stack.
for x,h in [(-40,85),(-19,111),(22,98),(45,130)]: building(x,107,17,23,h,int(abs(x)))
building(0,90,13,16,107,8)
for j in range(4): billboard((0,81.2,18+j*23),12,21,0,j+1)
text("GYRE",(0,80.75,106),2.7,chalk)
for x in [-40,40]: billboard((x,94.8,32),16,29,0,int(abs(x)/10))
# Low southern theatre frontage completes reverse shots, beyond the camera ring.
for x in [-37,-10,18,44]:
    building(x,-91,23,18,37+abs(x)*.3,int(abs(x)))
    billboard((x,-81.4,22),20,20,math.pi,int(abs(x)))

# Iconic ruby steps, centered in the pedestrian square, with lighted risers.
for i in range(24):
    box((0,31+i*.58,i*.19),(13.8,.59,.38),red,"04")
    box((0,30.71+i*.58,i*.19+.12),(13.5,.04,.045),redlight,"04")
for x in [-7.3,0,7.3]:
    for i in range(0,25,3): cylinder((x,30.8+i*.58,i*.19),.045,1.05,silver)
    # Raking handrails follow the stair slope.
    for i in range(24): box((x,31+i*.58,1+i*.19),(.065,.63,.075),silver,"04")
for x in [-9.2,9.2]:
    box((x,32,2.5),(1.3,.8,5),red,"04")
    text("tkts",(x,31.56,3.0),.82,chalk,"04")
text("TIMES SQUARE",(0,45.8,6.6),1.15,chalk,"04")
text("THE WORLD'S STAGE",(0,45.75,5.5),.48,warm,"04")

# A ring of practical detail gives the 36m court a human scale.
for side in [-1,1]:
    for y in range(-34,65,11):
        x=side*25
        box((x,y,.38),(2.8,1.3,.85),steel,"04")
        for j in range(7):
            cylinder((x+rng.uniform(-1.2,1.2),y+rng.uniform(-.45,.45),.8),.3+rng.random()*.2,.5+rng.random()*.45,leaf,segments=7)
        for j in range(5): box((x-side*3,y+(j-2)*.13,.55),(2.4,.1,.12),wood,"04",math.pi/2)
        for dy in [-.8,.8]: box((x-side*3,y+dy,.28),(.5,.1,.55),steel,"04")
    for y in range(-36,74,17):
        x=side*39
        cylinder((x,y,0),.23,.42,steel)
        cylinder((x,y,.4),.08,7,steel)
        box((x-side*.6,y,7.2),(1.4,.14,.16),steel,"04")
        box((x-side*1.1,y,7.1),(.65,.4,.08),warm,"04")
        box((x,y,4.7),(.8,.11,1.8),pink if y%2 else cyan,"04")
    for y in range(-40,80,4): cylinder((side*42,y,0),.12,.8,steel)
    for y in [-29,4,60]:
        x=side*33; cylinder((x,y,0),.18,4.7,bark)
        for j in range(10):
            cylinder((x+rng.uniform(-1.1,1.1),y+rng.uniform(-1.1,1.1),3.7+rng.random()),.65,1.3,leaf,segments=7)
# Yellow cabs on Broadway, outside pedestrian gameplay space.
for x,y in [(-49,35),(-49,65),(49,-29),(49,66)]:
    box((x,y,.65),(1.8,4.4,.9),yellow,"04")
    box((x,y,1.37),(1.6,2.2,.65),glass,"04")
    box((x,y,1.74),(1.64,2.25,.13),yellow,"04")
    box((x,y,1.94),(.65,.4,.28),warm,"04")
    for dx in [-.88,.88]:
        for dy in [-1.4,1.4]: box((x+dx,y+dy,.4),(.2,.65,.65),steel,"04")

# Preview-only regulation-sized court, never part of the city export.
cylinder((0,0,-.12),18,.12,courtmat,"05",192)
for i in range(128):
    a=i*math.tau/128
    box((18.4*math.sin(a),18.4*math.cos(a),.44),(.88,.42,.88),pad,"05",-a)
for r in [1.5,3,8]: ring(r-.035,.07,.022,chalk)
ring(0,1.5,.014,red,segments=128)
for i in range(72): ring(15,.07,.023,chalk,segments=2,start=i*math.tau/72,arc=.05)
for i in range(1,13):
    a=i*math.tau/12
    text(str(i),(17.35*math.sin(a),17.35*math.cos(a),.025),.7,chalk,"05",(0,0,-a))
for x in [-17.7,17.7]: box((x,0,.018),(.65,1.5,.02),yellow,"05")
cylinder((0,0,0),.93,.12,steel,"05",64)
cylinder((0,0,.12),.8,1.86,brass,"05",64)
cylinder((0,0,1.98),.84,.08,steel,"05",64)
box((0,-.797,1.5),(.46,.025,.6),darkwindow,"05")
for x in [-.25,.25]: box((x,-.817,1.5),(.035,.025,.66),warm,"05")
ring(.79,.04,2.18,warm)

for (col,name),(vertices,faces,uvs,mat) in buckets.items():
    data=bpy.data.meshes.new(name+" geometry"); data.from_pydata(vertices,[],faces); data.update()
    data.materials.append(mat)
    uv=data.uv_layers.new(name="UVMap")
    for polygon in data.polygons:
        for li in polygon.loop_indices: uv.data[li].uv=uvs[data.loops[li].vertex_index]
    ob=bpy.data.objects.new(name,data); collections[col].objects.link(ob)

def area(name,pos,target,color,power,size):
    data=bpy.data.lights.new(name,"AREA"); data.energy=power; data.color=color; data.shape="DISK"; data.size=size
    ob=bpy.data.objects.new(name,data); collections["06"].objects.link(ob); ob.location=pos
    ob.rotation_euler=(Vector(target)-ob.location).to_track_quat("-Z","Y").to_euler()
area("TS | Broadcast softbox",(8,-20,38),(0,0,0),(.66,.81,1),21000,32)
area("TS | Violet billboard bounce",(-40,5,24),(0,0,0),(.58,.17,1),17000,25)
area("TS | Cyan billboard bounce",(42,22,29),(0,0,0),(.13,.8,1),23000,26)
area("TS | Amber street bounce",(0,45,20),(0,0,0),(1,.45,.17),14000,20)
world=bpy.data.worlds.new("TS | Blue hour"); world.use_nodes=True
world.node_tree.nodes["Background"].inputs["Color"].default_value=(.025,.065,.15,1)
world.node_tree.nodes["Background"].inputs["Strength"].default_value=.45; scene.world=world
camera=bpy.data.cameras.new("TS | Hero lens"); cam=bpy.data.objects.new("TS | Hero camera",camera)
collections["06"].objects.link(cam); cam.location=(31,-59,27)
cam.rotation_euler=(Vector((0,22,18))-cam.location).to_track_quat("-Z","Y").to_euler()
camera.lens=28; camera.clip_end=600; scene.camera=cam
scene.render.engine="CYCLES"; scene.cycles.samples=32; scene.cycles.use_denoising=True
scene.render.resolution_x=1920; scene.render.resolution_y=1280; scene.render.resolution_percentage=100
scene.view_settings.view_transform="AgX"
scene.render.image_settings.file_format="PNG"
scene.render.filepath=str(OUT/"gyre-times-square-hero.png")
scene.render.film_transparent=False
for screen in bpy.data.screens:
    for a in screen.areas:
        if a.type=="VIEW_3D": a.spaces.active.region_3d.view_perspective="CAMERA"
bpy.ops.wm.save_as_mainfile(filepath=str(OUT/"gyre-times-square.blend"))
result={"scene":scene.name,"objects":len(scene.objects),"faces":sum(len(o.data.polygons) for o in scene.objects if o.type=="MESH"),"blend":str(OUT/"gyre-times-square.blend")}
