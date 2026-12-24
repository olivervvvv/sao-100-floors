"""Build the old spreading tree on the duel isle."""
import math
import random
from pathlib import Path

import bpy
import numpy as np
from mathutils import Vector

bpy.ops.wm.read_factory_settings(use_empty=True)
rng = random.Random(24)
tau = math.tau
V = Vector
out = Path(__file__).resolve().parents[1] / "docs/demos/floor-024/tree.glb"


def painted(name, pixels, cutout=False, relief=None):
    h, w = pixels.shape[:2]
    image = bpy.data.images.new(name, w, h, alpha=cutout)
    image.pixels.foreach_set(pixels.astype(np.float32).ravel())
    image.pack()
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    tex = nodes.new("ShaderNodeTexImage")
    tex.image = image
    shader = nodes.get("Principled BSDF")
    mat.node_tree.links.new(tex.outputs["Color"], shader.inputs["Base Color"])
    shader.inputs["Roughness"].default_value = .92
    if cutout:
        mat.node_tree.links.new(tex.outputs["Alpha"], shader.inputs["Alpha"])
    if relief is not None:
        bump = bpy.data.images.new(name + " relief", w, h)
        # The colour space comes first: changing it empties a picture that is not saved yet, and a black normal map turns every surface inside out.
        bump.colorspace_settings.name = "Non-Color"
        bump.pixels.foreach_set(relief.astype(np.float32).ravel())
        bump.pack()
        node = nodes.new("ShaderNodeTexImage")
        node.image = bump
        normal = nodes.new("ShaderNodeNormalMap")
        mat.node_tree.links.new(node.outputs["Color"], normal.inputs["Color"])
        mat.node_tree.links.new(normal.outputs["Normal"], shader.inputs["Normal"])
    return mat


def field(shape, scale, seed):
    """Smooth noise that repeats at the picture's edges: random values filtered in frequency, `scale` the feature size in pixels (y, x)."""
    white = np.random.default_rng(seed).standard_normal(shape)
    fy, fx = np.fft.fftfreq(shape[0])[:, None], np.fft.fftfreq(shape[1])[None, :]
    smooth = np.real(np.fft.ifft2(np.fft.fft2(white) * np.exp(-((fy * scale[0]) ** 2 + (fx * scale[1]) ** 2))))
    return (smooth - smooth.mean()) / smooth.std()


def furrowed():
    """Old oak bark that tiles: long plates split by deep furrows along the fibre, pale lichen, a little moss in the furrows.
    One tile is about 1.1 m around and 1.6 m up the trunk. Returns colour and a tangent-space normal picture."""
    size = 512
    plates = field((size, size), (14, 3.2), 5) + .45 * field((size, size), (5, 1.6), 6)
    ridge = 1 - np.clip(np.abs(plates) * 1.15, 0, 1)
    split = np.clip(field((size, size), (3.5, 6), 7) * .5 + .5, 0, 1)
    furrow = np.clip((ridge * (.55 + .45 * split) - .2) / .45, 0, 1)
    height = furrow + .15 * field((size, size), (1.2, .8), 8)
    tone = np.clip(field((size, size), (40, 40), 9) * .5 + .5, 0, 1)[:, :, None]
    light, dark, deep = np.array([178, 158, 130]) / 255, np.array([134, 112, 88]) / 255, np.array([52, 40, 30]) / 255
    rgb = dark + (light - dark) * tone
    rgb = deep + (rgb - deep) * furrow[:, :, None] ** .8
    lichen = np.clip((field((size, size), (6, 6), 10) - 1.3) * 1.6, 0, 1) * furrow
    rgb = rgb + (np.array([190, 186, 156]) / 255 - rgb) * (.75 * lichen)[:, :, None]
    moss = np.clip((field((size, size), (10, 10), 11) - .4), 0, 1) * (1 - furrow) ** 2
    rgb = rgb + (np.array([84, 102, 46]) / 255 - rgb) * (.8 * moss)[:, :, None]
    rgb = rgb ** 2.2
    gy = (np.roll(height, -1, 0) - np.roll(height, 1, 0)) / 2
    gx = (np.roll(height, -1, 1) - np.roll(height, 1, 1)) / 2
    normal = np.dstack([-gx * 3.2, -gy * 3.2, np.ones_like(gx)])
    normal /= np.linalg.norm(normal, axis=2, keepdims=True)
    one = np.ones((size, size, 1))
    # Blender pictures start at the bottom row.
    return np.dstack([rgb, one])[::-1], np.dstack([normal * .5 + .5, one])[::-1]


bark_color,bark_relief=furrowed()
bark=painted("Furrowed bark",bark_color,relief=bark_relief)
import tempfile
from collections import defaultdict
pixels=np.zeros((1024,1024,4),dtype=np.float32)
# Keep the accepted wood seed independent of the atlas.
for _ in range(224):
    rng.random()
paint=random.Random(31)
dark=np.array([53,89,31])/255
core=np.array([63,98,41])/255
for cell in range(4):
    x0,y0=512*(cell%2),512*(cell//2)
    tile=pixels[y0:y0+512,x0:x0+512]
    tile[:,:,:3]=dark
    phase=paint.random()*tau
    blades=[]
    stems=np.zeros_like(tile)
    yy,xx=np.indices((512,512))/512
    wide=cell<2
    for twig in range(5):
        spread=(twig-2)/2
        height=(.74 if wide else .89)-.18*abs(spread)
        def stem(t):
            return .5+spread*(.41 if wide else .34)*t+.023*np.sin(t*5+phase)*t
        t=(yy-.035)/height
        mask=(abs(xx-stem(t))<.0025*(1-.65*t))&(t>=0)&(t<=1)
        stems[mask]=(.29,.40,.16,1)
        for j in range(22):
            t=(j+paint.uniform(.2,.9))/22
            side=(-1)**j
            a=math.atan2(height,spread*.4)+side*math.radians(paint.uniform(30,70))
            blades.append((stem(t)+.045*math.cos(a),.035+t*height+.045*math.sin(a),a))
    for j in range(80):
        candidates=[]
        for _ in range(55):
            a=paint.random()*tau
            r=math.sqrt(paint.random())*(.94+.06*math.sin(5*a+phase))
            x=.5+(.465 if wide else .40)*r*math.cos(a)
            y=.5+(.40 if wide else .465)*r*math.sin(a)
            candidates.append((min((x-bx)**2+(y-by)**2 for bx,by,_ in blades),x,y))
        _,x,y=max(candidates)
        blades.append((x,y,paint.random()*tau))
    shades=[(165,191,80)]*29+[(71,112,44)]*28+[(111,150,56)]*133
    paint.shuffle(shades)
    details=[(paint.uniform(.105,.156),np.maximum([58,94,38],np.array(color)*paint.uniform(.78,1.22))/255) for color in shades]
    for scale in np.arange(1,2.5,.07):
        tile[:]=stems
        for (cx,cy,a),(length,col) in zip(blades,details):
            length*=scale
            radius=math.ceil(length*256)
            ix=np.arange(max(0,int(cx*512)-radius),min(512,int(cx*512)+radius+1))
            iy=np.arange(max(0,int(cy*512)-radius),min(512,int(cy*512)+radius+1))
            dx,dy=ix[None,:]/512-cx,iy[:,None]/512-cy
            u=(dx*math.cos(a)+dy*math.sin(a))/(length*.5)
            v=(-dx*math.sin(a)+dy*math.cos(a))/(length*.23)
            alpha=np.round(np.clip((1-u*u-abs(v)**1.55)*5,0,1)*3)/3
            patch=tile[iy[0]:iy[-1]+1,ix[0]:ix[-1]+1]
            patch[:,:,:3]=np.where(alpha[:,:,None]>0,col*(1+.1*(abs(v)<.08))[:,:,None],patch[:,:,:3])
            patch[:,:,3]=np.maximum(patch[:,:,3],alpha)
        if np.mean(tile[:,:,3]>.45)>=.605: break
    # Flood nearest painted colour into the transparent margin via jump flooding.
    yy,xx=np.indices((512,512))
    sy=np.where(tile[:,:,3]>.45,yy,-1024)
    sx=np.where(tile[:,:,3]>.45,xx,-1024)
    for step in (256,128,64,32,16,8,4,2,1):
        for dy,dx in ((0,step),(0,-step),(step,0),(-step,0)):
            ny=np.roll(sy,(dy,dx),(0,1))
            nx=np.roll(sx,(dy,dx),(0,1))
            closer=(ny-yy)**2+(nx-xx)**2<(sy-yy)**2+(sx-xx)**2
            sy=np.where(closer,ny,sy)
            sx=np.where(closer,nx,sx)
    empty=tile[:,:,3]==0
    tile[:,:,:3][empty]=tile[sy[empty],sx[empty],:3]
# Reserve a central opaque texel for the recessed foliage.
pixels[255:258,255:258]=(*core,1)
pixels[:,:,:3]=np.round(pixels[:,:,:3]*63)/63
pixels[:,:,:3]=np.minimum(1,pixels[:,:,:3]*1.265**(1/2.2))
pixels[255:258,255:258]=(*core,1)
leaf = painted("Leaf sprays",pixels,True)


with tempfile.TemporaryDirectory() as folder:
    path=str(Path(folder)/"atlas.png")
    atlas=bpy.data.images["Leaf sprays"]
    atlas.filepath_raw=path
    atlas.file_format="PNG"
    atlas.save()
    check=bpy.data.images.load(path,check_existing=False)
    data=np.empty(1024*1024*4,dtype=np.float32)
    check.pixels.foreach_get(data)
    alpha=data.reshape(1024,1024,4)[:,:,3]
    for cell in range(4):
        x0,y0=512*(cell%2),512*(cell//2)
        mask=alpha[y0:y0+512,x0:x0+512]>.45
        assert .60<=mask.mean()<=.72
        corners=sum(mask[y:y+62,x:x+62].sum() for y in (0,450) for x in (0,450))
        peaks=[]
        for axis in (0,1):
            sums=mask.sum(axis=axis)
            power=abs(np.fft.rfft(sums-sums.mean()))**2
            peaks.append(round(power[8:].max()/power[8:].sum(),3))
        print("Atlas cell",cell,"coverage",round(mask.mean(),3),"corner pixels",corners,"spectral peak shares",peaks)
    bpy.data.images.remove(check)


class Batch:
    def __init__(self):
        self.v, self.f, self.uv, self.norm, self.tint = [], [], [], [], []

    def face(self, indices, uv):
        self.f.append(indices)
        self.uv.extend(uv)

    def finish(self, mat):
        mesh = bpy.data.meshes.new(mat.name)
        mesh.from_pydata(self.v, [], self.f)
        mesh.update()
        layer = mesh.uv_layers.new()
        layer.data.foreach_set("uv", np.array(self.uv,dtype=np.float32).ravel())
        for p in mesh.polygons:
            p.use_smooth = True
        if self.norm:
            mesh.normals_split_custom_set_from_vertices(self.norm)
        if self.tint:
            colors = mesh.color_attributes.new(name="Moss", type="FLOAT_COLOR", domain="POINT")
            colors.data.foreach_set("color", np.array([(*c, 1) for c in self.tint], dtype=np.float32).ravel())
        obj = bpy.data.objects.new(mat.name,mesh)
        bpy.context.collection.objects.link(obj)
        mesh.materials.append(mat)


wood, leaves = Batch(), Batch()


def limb(points, radii, n=9, ref=V((0,1,0)), flat=1):
    """A tube through `points`. Bark tiles about 1.1 m around and 1.6 m along."""
    start = len(wood.v)
    s = 0
    for j,(p,r) in enumerate(zip(points,radii)):
        axis = (points[min(j+1,len(points)-1)]-points[max(0,j-1)]).normalized()
        side = axis.cross(ref).normalized()
        up = axis.cross(side)
        for i in range(n):
            angle = tau*i/n
            wood.v.append(p+r*(math.cos(angle)*side+flat*math.sin(angle)*up))
        if j:
            end = s+(p-points[j-1]).length/1.6
            around = max(1,round(tau*r/1.1))
            for i in range(n):
                k = start+(j-1)*n
                a,b = k+i,k+(i+1)%n
                wood.face((a,b,b+n,a+n),((around*i/n,s),(around*(i+1)/n,s),(around*(i+1)/n,end),(around*i/n,end)))
            s = end


def branch(p, angle, length, rise, radius, level):
    direction = V((math.cos(angle),math.sin(angle),0))
    end = p+direction*length+V((0,0,rise))
    mid = p.lerp(end,.52)+V((-direction.y*.23,direction.x*.23,.25))
    limb([p,mid,end],[radius,radius*.68,radius*.30])
    if level:
        for sign in (-1,1):
            branch(end,angle+sign*rng.uniform(.4,1),length*.65,rise*.48+.14,radius*.47,level-1)


# Continuous fluted rings extend directly into the ten spreading roots.
angles=[(i+rng.uniform(-.22,.22))*tau/8 for i in range(8)]
reach=[rng.uniform(2.65,3.12) if math.sin(a)>.42 else rng.uniform(4.2,5.7) for a in angles]
rings=[(-.08,2.5,1),(.08,2.40,.94),(.32,2.17,.53),(.54,2.0,.19),(1,1.84,.05),(2,1.51,0),(3,1.17,0),(4,1.39,0),(5,1.55,0),(6.3,.97,0),(7.4,.16,0)]
# Hermite interpolation keeps the buttress and waist tangent through each station.
from bisect import bisect_right
stations=rings
def sample(z,c):
    k=min(len(stations)-2,bisect_right([v[0] for v in stations],z)-1)
    lo,hi=stations[k:k+2]
    span=hi[0]-lo[0]
    t=(z-lo[0])/span
    def slope(i):
        a=stations[max(0,i-1)]
        b=stations[min(len(stations)-1,i+1)]
        return (b[c]-a[c])/(b[0]-a[0])
    return ((1+2*t)*lo[c]+t*span*slope(k))*(1-t)**2+(hi[c]*(3-2*t)+(t-1)*span*slope(k+1))*t*t
heights=sorted(set([v[0] for v in stations]+list(np.arange(.15,6.2,.44))))
rings=[(z,sample(z,1),max(0,sample(z,2))) for z in heights]
widths={}
root_max=0
for j,(z,r,flare) in enumerate(rings):
    ring=[]
    for i in range(120):
        a=tau*i/120
        bumps=[]
        for k,base in enumerate(angles):
            delta=math.remainder(a-base-.088*z-.052*math.sin(z+k)-.12*math.sin(flare*7+k)*flare,tau)
            lobe=math.exp(-(delta/(.145+.045*math.sin(k)))**2)
            bumps.append(lobe*((reach[k]-2.5)*.55*flare+.23*(1-flare)))
        radius=r+max(bumps)-.08*(1-flare)
        if math.sin(a)>=math.cos(math.radians(50)):
            radius=min(3.19,radius)
            if z<.6: root_max=max(root_max,radius)
        point=(radius*math.cos(a)+.0699*z,radius*math.sin(a),z)
        ring.append(point)
        wood.v.append(point)
        if j:
            k=(j-1)*120+i
            m=(j-1)*120+(i+1)%120
            wood.face((k,m,m+120,k+120),((8*i/120,rings[j-1][0]/1.6),(8*(i+1)/120,rings[j-1][0]/1.6),(8*(i+1)/120,z/1.6),(8*i/120,z/1.6)))
    widths[z]=max(v[0] for v in ring)-min(v[0] for v in ring)
for j,(z,r,flare) in enumerate(rings):
    factor=1+sum((target/widths[level]-1)*math.exp(-((z-level)/.57)**2) for level,target in ((1,4.1913),(3,2.6012)))
    for idx in range(j*120,(j+1)*120):
        x0,y0,h=wood.v[idx]
        wood.v[idx]=((x0-.0699*z)*factor+.0699*z,y0*factor,h)
for level,target in ((1,4.1913),(3,2.6012)):
    widths[level]=np.ptp([v[0] for v in wood.v if v[2]==level])
# Long surface roots that snake out from the flutes and sink into the turf; towards the duel ring they stay short.
roots=random.Random(77)
for k,a in enumerate(angles):
    north=math.sin(a)>.42
    for twin in ((0,) if north or k%2 else (0,1)):
        b=a+(.24 if twin else 0)*(1 if k%3 else -1)+roots.uniform(-.08,.08)
        far=(2.6 if north else roots.uniform(5.2,7.4))-(1.4 if twin else 0)
        path=[]
        for t in (j/6 for j in range(7)):
            radius=1.45+(far-1.45)*t
            bend=b+.22*math.sin(3.1*t+k)*t
            lift=.55*(1-t)**1.6-.06*t
            path.append(V((radius*math.cos(bend)+.0699*lift,radius*math.sin(bend),lift)))
        thick=(.36 if not twin else .24)*(.8 if north else 1)
        limb(path,[float(thick*(1-.78*t)+.03) for t in np.linspace(0,1,7)],n=8,ref=V((0,0,1)),flat=.62)
        if north:
            root_max=max(root_max,max(math.hypot(q.x,q.y)+thick for q in path))
for i in range(8):
    z=4+i*.34
    a=angles[i]+.088*z
    d=V((math.cos(a),math.sin(a),0))
    base=V((.0699*z,0,z))
    start=base+d*1.95+V((0,0,.8))
    limb([base-d*.2-V((0,0,1.6)),base+d*.87,base+d*1.38+V((0,0,.49)),start],[.69,.61,.49,.4])
    branch(start,a+.13,3.45,1.0,.40,2)

# A recessed continuous leaf layer carries each cloud through distant mip levels.
card_colors={}
for i in range(15):
    outer=i<10
    a=i*tau/(10 if outer else 4)
    d=6.55 if outer else (0 if i==14 else 3.15)
    center=V((d*math.cos(a),d*math.sin(a),7.45+.36*math.sin(3*a) if outer else 9.55))
    axes=V((3.44+.22*math.sin(a),3.48,2.12 if outer else 2.68))
    start=len(leaves.v)
    # Coarse recessed shell with a shared random displacement at the seam.
    for j in range(7):
        lat=math.pi*(j/6-.5)
        for k in range(12):
            lon=tau*k/12
            n=V((math.cos(lat)*math.cos(lon),math.cos(lat)*math.sin(lon),math.sin(lat)))
            leaves.v.append(center+axes*n*.60*rng.uniform(.85,1.15))
            leaves.norm.append(n)
    for j in range(6):
        for k in range(12):
            idx=start+j*12+k
            nxt=start+j*12+(k+1)%12
            leaves.face((idx,nxt,nxt+12,idx+12),[(.2505,.2505)]*4)
    if i==0: grid=defaultdict(list)
    for j in range(100):
        while True:
            h=rng.uniform(-1,1)
            t=rng.random()*tau
            n=V((math.sqrt(1-h*h)*math.cos(t),math.sqrt(1-h*h)*math.sin(t),h))
            pos=center+axes*n*(1 if j<70 else rng.uniform(.75,.95))
            key=tuple(math.floor(v/.3) for v in pos)
            if all((pos-q).length>=.3 for dx in (-1,0,1) for dy in (-1,0,1) for dz in (-1,0,1)
                   for q in grid.get((key[0]+dx,key[1]+dy,key[2]+dz),())): break
        grid[key].append(pos)
        normal=V(tuple(n[k]/axes[k] for k in range(3))).normalized()
        from mathutils import Quaternion
        tangent=Quaternion(normal,rng.random()*tau) @ normal.orthogonal().normalized()
        normal=Quaternion(tangent,math.radians(rng.uniform(0,75))) @ normal
        side=Quaternion(normal,rng.random()*tau) @ tangent
        up=normal.cross(side)
        size=.45+.60*rng.random()**(1.8 if j<70 else .65)
        factor=(.7+.45*(1+h*(pos-center).length/(axes*n).length)/2)*rng.uniform(.9,1.1)
        card_colors[len(leaves.v)]=factor
        k=len(leaves.v)
        for dx,dy in ((-1,-1),(1,-1),(1,1),(-1,1)):
            leaves.v.append(pos+size*(dx*side+dy*up))
            leaves.norm.append((pos-V((0,0,5.5))).normalized())
        cell=rng.randrange(4)
        u,v=(cell%2)*.5,(cell//2)*.5
        leaves.face(tuple(range(k,k+4)),((u,v),(u+.5,v),(u+.5,v+.5),(u,v+.5)))
coords=np.array(leaves.v)
for v in leaves.v:
    for axis in (0,1):
        v[axis]*=20/np.ptp(coords[:,axis])
    v.z=4.5+8*(v.z-coords[:,2].min())/np.ptp(coords[:,2])
for q in wood.v:
    low=min(1,max(0,(1.1-q[2])/.9))
    wood.tint.append((1-.22*low,1-.06*low,1-.42*low))
wood.finish(bark)
leaves.finish(leaf)
mesh=bpy.data.meshes[leaf.name]
colors=mesh.color_attributes.new(name="Canopy shade",type="FLOAT_COLOR",domain="POINT")
values=np.ones((len(leaves.v),4),dtype=np.float32)
for start,factor in card_colors.items():
    values[start:start+4,:3]=factor/1.265
colors.data.foreach_set("color",values.ravel())

if hasattr(leaf,"surface_render_method"):
    # A threshold node makes the glTF exporter emit MASK.
    nodes=leaf.node_tree.nodes
    threshold=nodes.new("ShaderNodeMath")
    threshold.operation="GREATER_THAN"
    threshold.inputs[1].default_value=.45
    links=leaf.node_tree.links
    links.new(nodes.get("Image Texture").outputs["Alpha"],threshold.inputs[0])
    links.new(threshold.outputs[0],nodes.get("Principled BSDF").inputs["Alpha"])
bpy.ops.export_scene.gltf(filepath=str(out),export_format="GLB",export_yup=True,export_vertex_color="ACTIVE",export_image_format="WEBP",export_image_quality=80)
counts=[sum(len(f)-2 for f in batch.f) for batch in (wood,leaves)]
points=np.array(wood.v+leaves.v)
print("Triangles bark/leaves",counts,"Blender bounds",points.min(0),points.max(0))
print("Trunk widths at 1/3 m",widths[1],widths[3],"crown width",np.ptp(np.array(leaves.v)[:,0]),"ring root reach",root_max,"bytes",out.stat().st_size)
assert sum(counts)<=16000 and out.stat().st_size<=1300000 and root_max<=3.2
