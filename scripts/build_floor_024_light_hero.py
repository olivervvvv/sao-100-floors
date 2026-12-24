"""Lighter files of the three heroes of Floor 24, derived from their approved light models; no older file is changed.

  python scripts/build_floor_024_light_hero.py --sample POSES [--game ROOT]   poses from the real game (Playwright, a graphics card)
  python scripts/build_floor_024_light_hero.py --poses POSES [name ...]       the files (Blender, about two minutes a hero)

  hero_<name>_phone.glb   the body on a phone. The face, the eyes and the hands are those of hero_<name>_low.glb, point by point; what no
                          sampled pose, expression or side shows is gone, and the clothes and the hair have fewer edges.
  hero_<name>_shade.glb   what throws the shadow on every device: same bones, no pictures, about 1,300 triangles.

Poses: standing, walking, running, rolling (where the game has it), guarding, all cuts, the skills of the three buttons and the burst.
Reading, ray casting and putting the picture back are taken from build_floor_024_light_folk.py."""
import argparse
import json
from pathlib import Path
import struct
import subprocess
import sys

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
FLOOR = "docs/demos/floor-024/"
SOURCE_REV = "9145fdf4"
BODY = {"kirito": 9150, "asuna": 9400, "yuuki": 8550}  # Yuuki's sword is the heaviest
SHADE = 1300
CARE = .012  # how strongly `give` is heeded
POSES = 30  # of the sampled ones, the most different; a hidden face costs a hundred rays in each
HANDS = ("Hand", "Fingers", "Tips", "Thumb")
BLENDER = r"C:\Users\tas287\AppData\Local\Programs\Blender Foundation\blender-4.5.18-windows-x64\blender.exe"

TYPES = {5120: np.int8, 5121: np.uint8, 5122: np.int16, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}
SIZES = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}


# ---------- the glTF file ----------

class Glb:
    def __init__(self, data):
        n = struct.unpack("<I", data[12:16])[0]
        self.json = json.loads(data[20:20 + n])
        self.bin = data[28 + n:]

    def view(self, i):
        v = self.json["bufferViews"][i]
        at = v.get("byteOffset", 0)
        return self.bin[at:at + v["byteLength"]]

    def read(self, i):
        a = self.json["accessors"][i]
        width, kind = SIZES[a["type"]], np.dtype(TYPES[a["componentType"]])
        out = np.zeros((a["count"], width), kind)
        if "bufferView" in a:
            v = self.json["bufferViews"][a["bufferView"]]
            step = v.get("byteStride", kind.itemsize * width)
            raw = np.frombuffer(self.view(a["bufferView"]), np.uint8)[a.get("byteOffset", 0):]
            rows = np.lib.stride_tricks.as_strided(raw, (a["count"], kind.itemsize * width), (step, 1))
            out = np.ascontiguousarray(rows).view(kind).reshape(-1, width).copy()
        if "sparse" in a:
            s = a["sparse"]
            at = np.frombuffer(self.view(s["indices"]["bufferView"])[s["indices"].get("byteOffset", 0):], TYPES[s["indices"]["componentType"]], s["count"])
            out[at] = np.frombuffer(self.view(s["values"]["bufferView"])[s["values"].get("byteOffset", 0):], kind, s["count"] * width).reshape(-1, width)
        if a.get("normalized"):
            out = out.astype(np.float32) / np.iinfo(kind).max
        return out


def gather(glb):
    """The one mesh of a hero: points, normals, uv, joints, weights, triangles and the moves of the expressions."""
    mesh, = glb.json["meshes"]
    prim, = mesh["primitives"]
    a, names = prim["attributes"], mesh["extras"]["targetNames"]
    out = {k: glb.read(a[v]) for k, v in dict(p="POSITION", n="NORMAL", uv="TEXCOORD_0", j="JOINTS_0", w="WEIGHTS_0").items()}
    out |= {n: glb.read(t["POSITION"]) for n, t in zip(names, prim["targets"])}
    return out | {"f": glb.read(prim["indices"]).reshape(-1, 3).astype(np.int64)}, names


def write(glb, names, body, path, bare=False):
    """The source with its mesh replaced; `bare` leaves out material, pictures and their places."""
    g, blob, views, accessors = json.loads(json.dumps(glb.json)), bytearray(), [], []

    def view(data):
        blob.extend(b"\0" * (-len(blob) % 4))
        views.append({"buffer": 0, "byteOffset": len(blob), "byteLength": len(data)})
        blob.extend(data)
        return len(views) - 1

    def put(array, kind, bounds=False):
        a = {"bufferView": view(array.tobytes()), "componentType": {np.dtype(v): k for k, v in TYPES.items()}[array.dtype], "count": len(array), "type": kind}
        accessors.append(a | ({"min": array.min(0).tolist(), "max": array.max(0).tolist()} if bounds else {}))
        return len(accessors) - 1

    weights = np.round(body["w"] * 255)
    weights[np.arange(len(weights)), weights.argmax(1)] += 255 - weights.sum(1)
    mesh = g["meshes"][0]
    prim = mesh["primitives"][0]
    prim["attributes"] = {"POSITION": put(body["p"].astype(np.float32), "VEC3", True), "NORMAL": put(body["n"].astype(np.float32), "VEC3"),
                          "JOINTS_0": put(body["j"].astype(np.uint8), "VEC4"), "WEIGHTS_0": put(weights.astype(np.uint8), "VEC4")}
    accessors[-1]["normalized"] = True
    prim["indices"] = put(body["f"].astype(np.uint16).reshape(-1, 1), "SCALAR")
    if bare:
        for key in ("materials", "textures", "samplers", "images", "extensionsUsed", "extensionsRequired"):
            g.pop(key, None)
        for old in (prim, mesh):
            for key in ("material", "targets", "extras", "weights"):
                old.pop(key, None)
    else:
        prim["attributes"]["TEXCOORD_0"] = put(body["uv"].astype(np.float32), "VEC2")
        prim["targets"] = [{"POSITION": put(body[n].astype(np.float32), "VEC3", True)} for n in names]
        for old, image in zip(glb.json["images"], g["images"]):
            image["bufferView"] = view(glb.view(old["bufferView"]))
    inverse = glb.json["skins"][0]["inverseBindMatrices"]
    g["skins"][0]["inverseBindMatrices"] = put(glb.read(inverse), "MAT4")
    blob.extend(b"\0" * (-len(blob) % 4))
    g |= {"accessors": accessors, "bufferViews": views, "buffers": [{"byteLength": len(blob)}]}
    g["asset"]["generator"] = Path(__file__).name
    head = json.dumps(g, ensure_ascii=False, separators=(",", ":")).encode()
    head += b" " * (-len(head) % 4)
    path.write_bytes(struct.pack("<4sII", b"glTF", 2, 28 + len(head) + len(blob)) + struct.pack("<I4s", len(head), b"JSON") + head
                     + struct.pack("<I4s", len(blob), b"BIN\0") + bytes(blob))


# ---------- poses out of the game ----------

GRAB = """() => {
  window.got = [];
  window.grab = what => {
    const {face} = review24.heroes()[test24.fight.probe().id], {skeleton} = face, p = test24.player;
    skeleton.bones[0].parent.updateWorldMatrix(true,true);
    skeleton.update();
    got.push([what,[p.x,p.y,p.z],Array.from(skeleton.boneMatrices.slice(0,skeleton.bones.length*16)),skeleton.bones.map(b => b.name)]);
  };
}"""
PLAY = """() => {
  const {fight,actions} = test24, sprint = phase => actions.dispatch({id:'move.sprint',phase});
  const go = (n,every,what) => tick(n,i => { if (i%every === 0) grab(what); });
  put(112,-34); go(4,3,'stand');
  lean(1,0); tick(30); go(48,6,'walk'); sprint('start'); tick(40); go(40,5,'run'); sprint('stop'); lean(0,0); tick(60);
  for (const side of [0,1]) { put(112,-34); lean(1-side,side); tick(3); sprint('fire'); go(40,4,'dodge'); lean(0,0); tick(60); }
  put(114.8,-34); send('parry','start'); tick(8); go(20,10,'guard'); send('parry','stop'); tick(60);
  for (let k = 0; k < 4; k++) { click(); go(26,6,'cut'); }
  tick(80);
  for (const button of ['dash','skill','burst']) {
    put(114.6,-34); ready(); put(114.6,-34); send(button);
    for (let n = 0, begun = false; n < 330; n++) {
      tick();
      if (n%(button === 'burst' ? 10 : 5) === 3) grab(button);
      const {skill} = fight.probe();
      if (skill) begun = true; else if (begun) break;
    }
    tick(60);
  }
}"""


def sample(folder, game):
    from functools import partial
    from threading import Thread
    from playwright.sync_api import sync_playwright
    sys.path.insert(0, str(game / "scripts"))
    import browser_floor_024 as page_of
    from browser_floor_024_combo import STEPS
    from browser_floor_024_skills import KIT
    folder.mkdir(parents=True, exist_ok=True)
    server = page_of.Server(("127.0.0.1", 0), partial(page_of.Handler, directory=str(game / "docs")))
    Thread(target=server.serve_forever, daemon=True).start()
    with sync_playwright() as pw:
        browser = pw.chromium.launch(args=["--use-angle=d3d11", "--enable-gpu", "--ignore-gpu-blocklist"])
        for i, name in enumerate(BODY):
            with page_of.opened(browser, f"http://127.0.0.1:{server.server_port}/demos/floor-024/?quality=phone", viewport=dict(width=844, height=390), has_touch=True, is_mobile=True) as page:
                page.keyboard.press(f"Digit{i + 1}")
                page.wait_for_function("id => test24.fight.probe().id === id", arg=name)
                for code in (STEPS, KIT, GRAB, PLAY):
                    page.evaluate(code)
                rows = page.evaluate("got")
            m = np.array([r[2] for r in rows]).reshape(len(rows), -1, 4, 4).transpose(0, 1, 3, 2)
            m[:, :, :3, 3] -= np.array([r[1] for r in rows])[:, None]
            np.savez_compressed(folder / f"pose-{name}.npz", m=m.astype(np.float32), bones=rows[0][3], what=[r[0] for r in rows])
            print(name, len(rows), "poses", {w: sum(r[0] == w for r in rows) for w in dict.fromkeys(r[0] for r in rows)}, flush=True)
        browser.close()
    server.shutdown()


# ---------- in Blender ----------

def seen(points, faces, two_sided, only=None, rays=None):
    """Which faces (of `only` these) can be looked at from outside in at least one of the poses."""
    from mathutils import Vector
    from mathutils.bvhtree import BVHTree
    rng = np.random.default_rng(1)
    loose = rays is None
    if loose:
        rays = rng.normal(size=(14, 3))
        rays /= np.linalg.norm(rays, axis=1)[:, None]
    shown = np.zeros(len(faces), bool) if only is None else ~only
    for p in points:
        tree = BVHTree.FromPolygons(p.tolist(), faces.tolist())
        a, b, c = (p[faces[:, k]] for k in range(3))
        n = np.cross(b - a, c - a)
        n /= np.maximum(np.linalg.norm(n, axis=1), 1e-12)[:, None]
        for i in np.flatnonzero(~shown):
            for w in ((1, 1, 1), (4, 1, 1), (1, 4, 1), (1, 1, 4)):
                at = (a[i] * w[0] + b[i] * w[1] + c[i] * w[2]) / sum(w)
                for side in ((1, -1) if two_sided else (1,)):
                    out = n[i] * side
                    start = Vector(at + out * 4e-4)
                    for r in rays:
                        if not loose and r @ out < .05:
                            continue
                        d = r if r @ out > 0 else -r
                        if tree.ray_cast(start, Vector(d + out * .2 if loose else d), 3)[0] is None:
                            shown[i] = True
                            break
                    if shown[i]:
                        break
                if shown[i]:
                    break
    return shown if only is None else shown & only


def settle(data, q, tri, uv):
    """The picture slides a little with every collapse, which bends stripes and closes eyes. Each corner takes its place in the picture
    from the source again, looked up just inside its own triangle so that a seam keeps its two sides."""
    from mathutils import Vector
    from mathutils.bvhtree import BVHTree
    p, f, was = data["p"].astype(float), data["f"], data["uv"].astype(float)
    tree = BVHTree.FromPolygons(p.tolist(), f.tolist())
    old, uv = uv, uv.copy()
    for i, t in enumerate(tri):
        middle, out = q[t].mean(0), np.cross(q[t[1]] - q[t[0]], q[t[2]] - q[t[0]])
        for k, v in enumerate(t):
            place, _, face, _ = tree.find_nearest(Vector(q[v] * .97 + middle * .03))
            a, b, c = p[f[face]]
            u, w = b - a, c - a
            turn = np.cross(u, w)
            if turn @ out <= 0:
                continue
            d = np.array(place) - a
            y, z = np.cross(d, w) @ turn / (turn @ turn), np.cross(u, d) @ turn / (turn @ turn)
            new = was[f[face]].T @ [1 - y - z, y, z]
            if np.linalg.norm(new - uv[i * 3 + k]) < .04:
                uv[i * 3 + k] = new
    # Corners that shared a place in the picture go on sharing one, or every triangle would need points of its own.
    _, to = np.unique(np.c_[tri.ravel(), np.round(old * 16384)].astype(np.int64), axis=0, return_inverse=True)
    to = to.ravel()
    return np.stack([np.bincount(to, uv[:, k]) for k in (0, 1)], 1)[to] / np.bincount(to)[to][:, None]


def thin(data, names, give, target):
    """Collapses edges until `target` triangles are left; `give` says for each point how freely (0 not at all). Weights, moves and
    normals ride along as vertex groups, so they stay with their own layer of cloth or lid."""
    import bmesh
    import bpy
    bpy.ops.wm.read_factory_settings(use_empty=True)
    p, f = data["p"].astype(float), data["f"]
    # One point per place: the file splits them along the seams of the picture.
    layer = np.round(np.c_[p, *[data[n] for n in names]] / 2e-5).astype(np.int64)
    _, first, to = np.unique(layer, axis=0, return_index=True, return_inverse=True)
    to = to.ravel()
    bones = int(data["j"].max()) + 1
    skin = np.zeros((len(p), bones))
    for k in range(4):
        np.add.at(skin, (np.arange(len(p)), data["j"][:, k]), data["w"][:, k])
    normal = np.zeros((len(first), 3))
    np.add.at(normal, to, data["n"])
    normal /= np.maximum(np.linalg.norm(normal, axis=1), 1e-9)[:, None]
    q, skin = p[first], skin[first]
    least = np.ones(len(q))
    np.minimum.at(least, to, give)
    reach = max([1e-6] + [np.abs(data[n]).max() for n in names])
    columns = np.concatenate([skin, normal * .5 + .5] + [data[n][first] / reach * .5 + .5 for n in names] + [least[:, None]], 1)

    tri = to[f]
    ok = (tri[:, 0] != tri[:, 1]) & (tri[:, 1] != tri[:, 2]) & (tri[:, 0] != tri[:, 2])
    tri, corner = tri[ok], f[ok]
    me = bpy.data.meshes.new("Body")
    me.from_pydata(q.tolist(), [], tri.tolist())
    me.uv_layers.new(name="UVMap").data.foreach_set("uv", data["uv"][corner].astype(np.float32).ravel())
    obj = bpy.data.objects.new("Body", me)
    bpy.context.scene.collection.objects.link(obj)
    bpy.context.view_layer.objects.active = obj
    for k in range(columns.shape[1]):
        obj.vertex_groups.new(name=str(k))
    bm = bmesh.new()
    bm.from_mesh(me)
    deform = bm.verts.layers.deform.verify()
    bm.verts.ensure_lookup_table()
    for v, row in zip(bm.verts, columns):
        slot = v[deform]
        for k in np.flatnonzero(row > 0):
            slot[int(k)] = float(row[k])
    bm.to_mesh(me)
    bm.free()
    mod = obj.modifiers.new("thin", "DECIMATE")
    mod.ratio = target / len(me.polygons)
    mod.use_collapse_triangulate = True
    mod.vertex_group, mod.vertex_group_factor = str(columns.shape[1] - 1), CARE
    bpy.ops.object.modifier_apply(modifier=mod.name)
    me = obj.data
    q = np.array([v.co for v in me.vertices], float)
    got = np.zeros((len(q), columns.shape[1]))
    for v in me.vertices:
        for e in v.groups:
            got[v.index, e.group] = e.weight
    tri = np.array([list(x.vertices) for x in me.polygons], np.int64)
    uv = settle(data, q, tri, np.array([x.uv for x in me.uv_layers[0].data], float))

    # The light falls as on the source, except across an edge that is sharp now.
    normal = got[:, bones:bones + 3] * 2 - 1
    normal /= np.maximum(np.linalg.norm(normal, axis=1), 1e-9)[:, None]
    flat = np.cross(q[tri[:, 1]] - q[tri[:, 0]], q[tri[:, 2]] - q[tri[:, 0]])
    area = np.linalg.norm(flat, axis=1)
    flat /= np.maximum(area, 1e-12)[:, None]
    around = [[] for _ in q]
    for i, t in enumerate(tri):
        for v in t:
            around[v].append(i)
    n = np.empty((len(tri) * 3, 3))
    for i, t in enumerate(tri):
        for k, v in enumerate(t):
            if normal[v] @ flat[i] > .35:
                n[i * 3 + k] = normal[v]
            else:
                mates = [j for j in around[v] if flat[j] @ flat[i] > .6] or [i]
                s = (flat[mates] * area[mates][:, None]).sum(0)
                n[i * 3 + k] = s / max(np.linalg.norm(s), 1e-12)
    skin = got[:, :bones]
    order = np.argsort(-skin, axis=1)[:, :4]
    w = np.take_along_axis(skin, order, 1)
    w /= w.sum(1)[:, None]
    order[w == 0] = 0
    v = tri.ravel()
    if not names:  # a shadow has no picture and no edges in the light: one point per place
        n, uv = normal[v], np.zeros_like(uv)
    key = np.round(np.c_[v, uv * 16384, n * 200]).astype(np.int64)
    _, first, to = np.unique(key, axis=0, return_index=True, return_inverse=True)
    out = {"p": q[v[first]], "n": n[first], "uv": uv[first], "j": order[v[first]], "w": w[v[first]], "f": to.reshape(-1, 3)}
    for k, name in enumerate(names):
        at = bones + 3 + k * 3
        move = (got[v[first], at:at + 3] * 2 - 1) * reach
        out[name] = np.where(np.abs(move) < reach * .004, 0, move)
    return out


def touching(p, f, shown, rows):
    """The faces shown and what touches them, so that no gap opens at an edge."""
    _, to = np.unique(np.round(p / 2e-5).astype(np.int64), axis=0, return_inverse=True)
    at = to.ravel()[f]
    for _ in range(rows):
        points = np.zeros(at.max() + 1, bool)
        points[at[shown]] = True
        shown = shown | points[at].any(1)
    return shown


def lining_in(data, high, near=.012, by=.005):
    """Points with the lining of a skirt a little further inside, so that it does not come through the cloth where both bend differently."""
    from mathutils import Vector
    from mathutils.bvhtree import BVHTree
    p, f = data["p"].astype(float), data["f"]
    tree = BVHTree.FromPolygons(p.tolist(), f.tolist())
    _, first, to = np.unique(np.round(p / 2e-5).astype(np.int64), axis=0, return_index=True, return_inverse=True)
    to, turn = to.ravel(), np.zeros((len(first), 3))
    np.add.at(turn, to, data["n"])
    turn /= np.maximum(np.linalg.norm(turn, axis=1), 1e-9)[:, None]
    move = np.zeros((len(first), 3))
    for i, n in enumerate(turn):
        at = p[first[i]]
        # Below the waist, looking towards the axis of the body, with the outer cloth right behind it.
        if at[1] < high and n[[0, 2]] @ at[[0, 2]] < -.4 * np.hypot(at[0], at[2]):
            hit, way, _, _ = tree.ray_cast(Vector(at - n * 3e-4), Vector(-n), near)
            if hit is not None and np.array(way) @ n < -.5:
                move[i] = by * n
    print("LIGHT lining", int((move != 0).any(1).sum()), "points moved in", flush=True)
    return (p + move[to]).astype(data["p"].dtype)


def different(m, count):
    """Numbers of `count` poses, each as far as possible from those before it."""
    flat = m[:, :, :3].reshape(len(m), -1)
    picked, far = [0], np.full(len(m), np.inf)
    while len(picked) < min(count, len(m)):
        far = np.minimum(far, np.linalg.norm(flat - flat[picked[-1]], axis=1))
        picked.append(int(far.argmax()))
    return picked


def in_blender(job):
    data = dict(np.load(job, allow_pickle=True))
    names, bones, m = list(data.pop("names")), list(data.pop("bones")), data.pop("m")
    target, name = int(data.pop("target")), str(data.pop("name"))
    home = lambda move=0: np.c_[data["p"] + move, np.ones(len(data["p"]))]
    skinned = lambda pose, at: np.einsum("nk,nkij,nj->ni", data["w"], pose[data["j"]], at)[:, :3]
    # The arms, the legs and the clothes in every pose; the face with every expression as well.
    points = [skinned(m[0], home(data[n])) for n in names] + [skinned(pose, home()) for pose in m]
    kept = job.with_name(f"{name}.seen.npy")  # for a quicker second run
    shown = np.load(kept) if kept.exists() else seen(points, data["f"], True)
    np.save(kept, shown)
    print("LIGHT", name, len(data["f"]), "triangles,", int(shown.sum()), "ever seen", flush=True)
    f = data["f"]
    heavy = np.zeros((len(data["p"]), len(bones)))
    for k in range(4):
        np.add.at(heavy, (np.arange(len(heavy)), data["j"][:, k]), data["w"][:, k])
    head, hand = heavy[:, bones.index("Head")] > .5, heavy[:, [i for i, b in enumerate(bones) if b[:-1] in HANDS]].sum(1) > .5
    # The face stays as it is: an egg round the eyes and the mouth, measured from the lids.
    blink = np.linalg.norm(data["Blink"], axis=1)
    lids = data["p"][blink > blink.max() * .3]
    eye, apart = lids.mean(0), np.ptp(lids[:, 0])
    away = np.linalg.norm((data["p"] - eye + [0, apart * .48, 0]) / [apart * .78, apart * 1.02, apart * .8], axis=1)
    used = lambda faces: np.isin(np.arange(len(head)), f[faces])
    give = np.where(head, np.clip((away - .8) / .9, 0, 1) * .5, .7)
    give[~used(shown)] = 1  # what never shows gives way first
    give[hand] = 0
    print("LIGHT", name, "still", int((give[f] == 0).all(1).sum()), "head", int(head[f].all(1).sum()), "hands", int(hand[f].all(1).sum()), flush=True)
    body = data | {"f": f[touching(data["p"], f, shown, 1)]}
    body["p"] = lining_in(body, 1.0)
    np.savez(job.with_name(f"{name}_phone.out.npz"), **thin(body, names, give, target))
    # The shadow: only what shows from outside, without the moves of the face.
    kept = job.with_name(f"{name}.outer.npy")
    outer = np.load(kept) if kept.exists() else seen(points[len(names):][:8], f, False)
    np.save(kept, outer)
    np.savez(job.with_name(f"{name}_shade.out.npz"), **thin({k: v for k, v in data.items() if k not in names} | {"f": f[outer]}, [], np.ones(len(head)), SHADE))


# ---------- the files ----------

def main():
    args = argparse.ArgumentParser()
    args.add_argument("names", nargs="*")
    args.add_argument("--sample", type=Path)
    args.add_argument("--game", type=Path, default=ROOT, help="a full checkout of the game to take the poses from")
    args.add_argument("--poses", type=Path)
    args.add_argument("--blender", default=BLENDER)
    args = args.parse_args()
    if args.sample:
        return sample(args.sample, args.game)
    for name in args.names or BODY:
        glb = Glb(subprocess.run(["git", "show", f"{SOURCE_REV}:{FLOOR}hero_{name}_low.glb"], cwd=ROOT, capture_output=True, check=True).stdout)
        data, names = gather(glb)
        bones, poses = [glb.json["nodes"][j]["name"] for j in glb.json["skins"][0]["joints"]], np.load(args.poses / f"pose-{name}.npz")
        order = [list(poses["bones"]).index(b) for b in bones]
        job = args.poses / f"{name}.in.npz"
        np.savez(job, **data, names=np.array(names, object), bones=np.array(bones, object), m=poses["m"][different(poses["m"], POSES)][:, order], target=BODY[name], name=name)
        run = subprocess.run([args.blender, "-b", "--factory-startup", "--python-exit-code", "1", "-P", __file__, "--", "--inside", str(job)],
                             capture_output=True, text=True, encoding="utf-8", errors="replace")
        print("\n".join(x for x in run.stdout.splitlines() if x.startswith("LIGHT")))
        if run.returncode:
            sys.exit((run.stdout + run.stderr)[-3000:])
        for kind in ("phone", "shade"):
            body, path = dict(np.load(args.poses / f"{name}_{kind}.out.npz")), ROOT / FLOOR / f"hero_{name}_{kind}.glb"
            write(glb, names, body, path, kind == "shade")
            print(f"{path.name:26} {len(body['f']):6} triangles {len(body['p']):6} points {path.stat().st_size:8} bytes", flush=True)


if __name__ == "__main__":
    if "--inside" in sys.argv:
        in_blender(Path(sys.argv[sys.argv.index("--inside") + 1]))
    else:
        main()
