"""Lighter scenery: fewer triangles for a laptop (<name>.glb) and fewer still for a phone (<name>_low.glb), from the full models.

Run after the builder of a model (Blender 4.5): blender -b -P scripts/build_floor_024_light_scenery.py -- [name ...]
Edges are collapsed where the shape changes least; UVs, vertex colours and pictures stay, and every corner takes its normal from the full
model, so the relief still comes from the normal map. A file that this script has written is marked and is never reduced a second time.
"""
import json
import struct
import subprocess
import sys
from pathlib import Path

import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

ROOT = Path(__file__).parents[1]
DEMO = ROOT / "docs/demos/floor-024"
# name: (source, how the picture stays right, {node: (triangles on a laptop, triangles on a phone)}); a missing node stays as it is.
# "move": every face takes the picture of the full model's face under it (straight timber in many small islands of the picture).
# "hold": points on a seam of the picture stay longer (round stones and bark with a few large islands).
# "bake": the picture and the relief are drawn anew on a new layout (a carved model whose picture is in shreds).
PLAN = {
    "gate": (ROOT / "docs/shared/models/landmarks/landmark_teleport_gate_arch.glb", "bake", {"model": (12000, 5000)}),
    "props": (DEMO / "props.glb", "move", {"Stall": (4200, 2300), "Bell": (2600, 1000), "Buoy": (1100, 480), "Bollard": (1000, 1000), "Table": (900, 420),
                                   "Map": (700, 260), "Ledger": (500, 220), "Inkwell": (300, 120), "Pennant": (300, 140)}),
    "harbor": (DEMO / "harbor.glb", "hold", {"Shore": (900, 420)}),
    "isle": (DEMO / "isle.glb", "hold", {"Ledge_A": (900, 420), "Ledge_B": (900, 420), "Ledge_End": (620, 300), "Boulder_A": (520, 220),
                                 "Boulder_B": (520, 220), "Boulder_C": (200, 110), "Branch": (560, 260)}),
    "tree": (DEMO / "tree.glb", "hold", {"Furrowed bark": (3200, 1300)}),
    "willow": (DEMO / "willow.glb", "hold", {"Furrowed bark": (1700, 760)}),
    "sunken": (DEMO / "sunken.glb", "move", {"Tower": (8000, 5000), "Tower-far": (5500, 3400), "HouseA": (3400, 2000), "HouseB": (5000, 3000),
                                             "HouseA-far": (800, 560), "HouseB-far": (960, 680), "HouseC-far": (560, 400), "Chimney": (320, 160),
                                             "Bank0": (140, 90), "Bank1": (140, 90), "Bank2": (140, 90), "Post": (28, 20), "Rope": (30, 20),
                                             "Knot": (20, 20), "Steps": (700, 380), "Bell": (800, 420), "Rubble0": (560, 300), "Rubble1": (300, 160)}),
    "skiff": (DEMO / "skiff.glb", "hold", {"Dawn skiff": (1300, 640)}),
}
KIND = {5120: np.int8, 5121: np.uint8, 5122: np.int16, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}
WIDTH = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4}


def read(path):
    data = path.read_bytes()
    size = struct.unpack("<I", data[12:16])[0]
    return json.loads(data[20:20 + size]), data[28 + size:]


def array(gltf, body, number):
    a = gltf["accessors"][number]
    view, kind, width = gltf["bufferViews"][a["bufferView"]], KIND[a["componentType"]], WIDTH[a["type"]]
    start = view.get("byteOffset", 0) + a.get("byteOffset", 0)
    stride = view.get("byteStride") or np.dtype(kind).itemsize * width
    rows = np.frombuffer(body, np.uint8)[start:start + stride * (a["count"] - 1) + np.dtype(kind).itemsize * width]
    rows = np.lib.stride_tricks.as_strided(rows, (a["count"], np.dtype(kind).itemsize * width), (stride, 1))
    return np.frombuffer(rows.tobytes(), kind).reshape(a["count"], width)


def scale(kind, normalized):
    return np.iinfo(kind).max if normalized and kind != np.float32 else 1


def full(gltf, body, mesh):
    """The corners of a mesh, its parts one after another: {attribute: corners}, the part of every triangle, the corners' numbers."""
    out, part, count = {}, [], 0
    for i, p in enumerate(mesh["primitives"]):
        index = array(gltf, body, p["indices"]).ravel().astype(np.int64)
        for name, number in p["attributes"].items():
            a = gltf["accessors"][number]
            values = array(gltf, body, number)
            out.setdefault(name, []).append(values[index].astype(np.float64) / scale(values.dtype.type, a.get("normalized")))
        part += [i] * (len(index) // 3)
        count += len(index)
    return {k: np.concatenate(v) for k, v in out.items()}, np.array(part)


def make(corners, part):
    """A Blender mesh whose equal points are one, with the attributes on the corners of its faces."""
    points, back = np.unique(np.round(corners["POSITION"], 6), axis=0, return_inverse=True)
    faces = back.reshape(-1, 3)
    good = (faces[:, 0] != faces[:, 1]) & (faces[:, 1] != faces[:, 2]) & (faces[:, 0] != faces[:, 2])
    _, first = np.unique(np.sort(faces, axis=1), axis=0, return_index=True)  # a face and its back would be one face for Blender
    once = np.zeros(len(faces), bool)
    once[first] = True
    good &= once
    mesh = bpy.data.meshes.new("full")
    mesh.from_pydata(points.tolist(), [], faces[good].tolist())
    keep = np.repeat(good, 3)
    for name in corners:
        if name in ("POSITION", "NORMAL"):
            continue
        values = corners[name][keep]
        if name.startswith("TEXCOORD"):
            mesh.uv_layers.new(name=name).data.foreach_set("uv", values.ravel())
        else:
            four = np.ones((len(values), 4))
            four[:, :values.shape[1]] = values
            mesh.color_attributes.new(name, "FLOAT_COLOR", "CORNER").data.foreach_set("color", four.ravel())
    mesh.polygons.foreach_set("material_index", part[good])
    return mesh


def guard(thing, mesh):
    """Lets the points on a seam of the picture hold on longer: a face that joins two islands would show whatever lies between them."""
    uv, at = np.empty(len(mesh.loops) * 2), np.empty(len(mesh.loops), np.int64)
    mesh.uv_layers[0].data.foreach_get("uv", uv)
    mesh.loops.foreach_get("vertex_index", at)
    low, high = np.full((len(mesh.vertices), 2), np.inf), np.full((len(mesh.vertices), 2), -np.inf)
    np.minimum.at(low, at, uv.reshape(-1, 2))
    np.maximum.at(high, at, uv.reshape(-1, 2))
    seam = (high - low).max(axis=1) > 1e-3
    group = thing.vertex_groups.new(name="free")
    group.add(np.flatnonzero(seam).tolist(), .02, "REPLACE")
    group.add(np.flatnonzero(~seam).tolist(), 1, "REPLACE")


def lighter(corners, part, wanted, how):
    mesh = make(corners, part)
    thing = bpy.data.objects.new("light", mesh)
    bpy.context.scene.collection.objects.link(thing)
    held = how == "hold" and len(mesh.uv_layers)
    if held:
        guard(thing, mesh)
    for i in range(part.max() + 1):
        mesh.materials.append(bpy.data.materials.new(str(i)))
    ratio = wanted / len(mesh.polygons)
    for _ in range(3):  # the seams of the picture hold some edges back, so the first ratio can leave too many
        thing.modifiers.clear()
        change = thing.modifiers.new("fewer", "DECIMATE")
        change.ratio, change.use_collapse_triangulate = ratio, True
        if held:
            change.vertex_group, change.vertex_group_factor = "free", 1
        got = bpy.data.meshes.new_from_object(thing.evaluated_get(bpy.context.evaluated_depsgraph_get()))
        got.calc_loop_triangles()
        if len(got.loop_triangles) <= wanted * 1.03:
            break
        ratio *= wanted / len(got.loop_triangles)
    size = len(got.loops)
    points = np.empty(len(got.vertices) * 3)
    got.vertices.foreach_get("co", points)
    at = np.empty(size, np.int64)
    got.loops.foreach_get("vertex_index", at)
    out = {"POSITION": points.reshape(-1, 3)[at]}
    for name, values in corners.items():
        if name.startswith("TEXCOORD"):
            uv = np.empty(size * 2)
            got.uv_layers[name].data.foreach_get("uv", uv)
            out[name] = uv.reshape(-1, 2)
        elif name not in ("POSITION", "NORMAL"):
            color = np.empty(size * 4)
            got.color_attributes[name].data.foreach_get("color", color)
            out[name] = color.reshape(-1, 4)[:, :values.shape[1]]
    old = corners["POSITION"].reshape(-1, 3, 3)
    tree = BVHTree.FromPolygons(old.reshape(-1, 3).tolist(), np.arange(len(old) * 3).reshape(-1, 3).tolist())
    out["NORMAL"], shades = normals(corners, out["POSITION"], tree)
    if how == "move":
        out.update(shades)
        off = pictures(corners, out, tree)
        print(f"  faces whose picture is off: {off:.1%}", flush=True)
    parts = np.empty(len(got.polygons), np.int64)
    got.polygons.foreach_get("material_index", parts)
    bpy.data.objects.remove(thing)
    return out, parts


SAMPLES = np.array([[i, j, 4 - i - j] for i in range(5) for j in range(5 - i)]) / 4 * .9 + .1 / 3


def pictures(corners, out, tree):
    """A face that has swallowed the seam between two islands of the picture would show what lies between them. So every face takes the
    picture of the full model's face under it that fits the most of 15 points on it, drawn on past that face's own edge."""
    old, uv = corners["POSITION"].reshape(-1, 3, 3), corners["TEXCOORD_0"].reshape(-1, 3, 2)
    side = np.stack([old[:, 1] - old[:, 0], old[:, 2] - old[:, 0]], 1)
    turn, bad = np.linalg.pinv(side.transpose(0, 2, 1)), 0
    points, new = out["POSITION"].reshape(-1, 3, 3), out["TEXCOORD_0"].reshape(-1, 3, 2)

    def drawn(f, p):
        w = (p - old[f, 0]) @ turn[f].T
        return uv[f, 0] + w @ np.stack([uv[f, 1] - uv[f, 0], uv[f, 2] - uv[f, 0]])
    for n, face in enumerate(points):
        flat = np.cross(face[1] - face[0], face[2] - face[0])
        spots, want, faces = SAMPLES @ face, [], []
        for p in spots:
            at, normal, f, _ = tree.find_nearest(Vector(p))
            if np.dot(normal, flat) < 0:  # the back of a thin thing: look from the front
                hit = tree.ray_cast(Vector(p + flat / (np.linalg.norm(flat) or 1) * .02), Vector(-flat), .05)
                if hit[0]:
                    at, _, f, _ = hit
            want.append(drawn(f, np.array(at)))
            faces.append(f)
        want = np.array(want)
        best = (np.minimum(np.abs(SAMPLES @ new[n] - want).max(axis=1), .02).mean(), new[n])
        for f in set(faces):
            wrong = np.minimum(np.abs(drawn(f, spots) - want).max(axis=1), .02).mean()
            if wrong < best[0]:
                best = (wrong, drawn(f, face))
        new[n] = best[1]
        bad += best[0] > .008
    out["TEXCOORD_0"] = np.clip(new, 0, 1).reshape(-1, 2)
    return bad / len(points)


def normals(corners, points, tree):
    """Every corner takes the normal (and the colour, given beside it) of the full model next to it, read a little inside its own face so that edges stay edges."""
    old, shade = corners["POSITION"].reshape(-1, 3, 3), corners["NORMAL"].reshape(-1, 3, 3)
    out = np.empty_like(points)
    colors = {k: (v.reshape(-1, 3, v.shape[1]), np.empty((len(points), v.shape[1]))) for k, v in corners.items() if k.startswith("COLOR")}
    for f, face in enumerate(points.reshape(-1, 3, 3)):
        flat = np.cross(face[1] - face[0], face[2] - face[0])
        flat /= np.linalg.norm(flat) or 1
        middle = face.mean(axis=0)
        for c in range(3):
            spot, _, number, _ = tree.find_nearest(Vector(face[c] * .9 + middle * .1))
            a, b, d = old[number]
            try:
                weights = np.clip(np.linalg.lstsq(np.stack([a, b, d], 1), np.array(spot), rcond=None)[0], 0, 1)
            except np.linalg.LinAlgError:
                weights = np.ones(3)
            for old_, new in colors.values():
                new[f * 3 + c] = weights @ old_[number] / (weights.sum() or 1)
            n = (weights[:, None] * shade[number]).sum(axis=0)
            n /= np.linalg.norm(n) or 1
            if n @ flat < .35:  # the nearest face looks another way
                n = flat
            out[f * 3 + c] = n
    return out, {k: new for k, (_, new) in colors.items()}


def baked(gltf, body, corners, light, size):
    """Lays the light mesh out anew and draws the pictures of the full model on it. Gives the bytes of the file's pictures in their order."""
    scene = bpy.context.scene
    scene.render.engine, scene.cycles.samples, scene.cycles.device = "CYCLES", 4, "CPU"
    scene.view_settings.view_transform = "Raw"
    folder = Path(bpy.app.tempdir)
    material = gltf["materials"][0]
    paint = material["pbrMetallicRoughness"]
    order = [gltf["textures"][paint["baseColorTexture"]["index"]], gltf["textures"][material["normalTexture"]["index"]],
             gltf["textures"][paint["metallicRoughnessTexture"]["index"]]]
    order = [t.get("source", t.get("extensions", {}).get("EXT_texture_webp", {}).get("source")) for t in order]

    def solid(name, points, uv, shade):
        mesh = bpy.data.meshes.new(name)
        mesh.from_pydata(points.tolist(), [], np.arange(len(points)).reshape(-1, 3).tolist())
        if uv is not None:
            mesh.uv_layers.new(name="uv").data.foreach_set("uv", (uv * (1, -1) + (0, 1)).ravel())
        mesh.normals_split_custom_set(shade.tolist())
        thing = bpy.data.objects.new(name, mesh)
        scene.collection.objects.link(thing)
        return thing
    high = solid("high", corners["POSITION"], corners["TEXCOORD_0"], corners["NORMAL"])
    # The layout needs whole faces with common points, the bake the normals of the full model.
    points, back = np.unique(np.round(light["POSITION"], 6), axis=0, return_inverse=True)
    mesh = bpy.data.meshes.new("low")
    mesh.from_pydata(points.tolist(), [], back.reshape(-1, 3).tolist())
    low = bpy.data.objects.new("low", mesh)
    scene.collection.objects.link(low)
    bpy.ops.object.select_all(action="DESELECT")
    low.select_set(True)
    bpy.context.view_layer.objects.active = low
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=1.1, island_margin=.002, area_weight=.2)
    bpy.ops.object.mode_set(mode="OBJECT")
    mesh.normals_split_custom_set(light["NORMAL"].tolist())
    pictures_ = [bpy.data.images.load(str(save(folder, gltf, body, n)), check_existing=False) for n in order]
    source = bpy.data.materials.new("full")
    source.use_nodes = True
    nodes, links = source.node_tree.nodes, source.node_tree.links
    nodes.clear()
    out, glow, shine = nodes.new("ShaderNodeOutputMaterial"), nodes.new("ShaderNodeEmission"), nodes.new("ShaderNodeBsdfDiffuse")
    relief = nodes.new("ShaderNodeNormalMap")
    shown = [nodes.new("ShaderNodeTexImage") for _ in pictures_]
    for node, image in zip(shown, pictures_):
        image.colorspace_settings.name = "Non-Color"
        node.image = image
    links.new(shown[1].outputs[0], relief.inputs["Color"])
    links.new(relief.outputs[0], shine.inputs["Normal"])
    high.data.materials.append(source)
    sheet = bpy.data.materials.new("sheet")
    sheet.use_nodes = True
    target = sheet.node_tree.nodes.new("ShaderNodeTexImage")
    sheet.node_tree.nodes.active = target
    mesh.materials.append(sheet)
    high.select_set(True)
    span = float(np.ptp(corners["POSITION"], axis=0).max())
    made = {}
    for k, number in enumerate(order):
        image = bpy.data.images.new(f"baked{k}", size, size, alpha=False)
        image.colorspace_settings.name = "Non-Color"
        target.image = image
        links.new(shine.outputs[0] if k == 1 else glow.outputs[0], out.inputs[0])
        if k != 1:
            links.new(shown[k].outputs[0], glow.inputs[0])
        bpy.ops.object.bake(type="NORMAL" if k == 1 else "EMIT", use_selected_to_active=True, cage_extrusion=span * .012,
                            max_ray_distance=span * .04, margin=6)
        image.file_format, image.filepath_raw = "PNG", str(folder / f"baked{k}.png")
        image.save()
        scene.render.image_settings.file_format, scene.render.image_settings.quality = "WEBP", 88
        image.save_render(str(folder / f"baked{k}.webp"))
        made[number] = (folder / f"baked{k}.webp").read_bytes()
    uv = np.empty(len(mesh.loops) * 2)
    mesh.uv_layers[0].data.foreach_get("uv", uv)
    light["TEXCOORD_0"] = uv.reshape(-1, 2) * (1, -1) + (0, 1)
    for thing in (high, low):
        bpy.data.objects.remove(thing)
    return made


def save(folder, gltf, body, number):
    view = gltf["bufferViews"][gltf["images"][number]["bufferView"]]
    path = folder / f"picture{number}.webp"
    path.write_bytes(body[view.get("byteOffset", 0):view.get("byteOffset", 0) + view["byteLength"]])
    return path


def write(path, gltf, body, meshes, images):
    """The file again with the given meshes in the place of its own; materials, and pictures not drawn anew, are copied byte for byte."""
    new = json.loads(json.dumps(gltf))
    data, views, accessors = bytearray(), [], []

    def view(raw, **more):
        while len(data) % 4:
            data.append(0)
        views.append({"buffer": 0, "byteOffset": len(data), "byteLength": len(raw), **more})
        data.extend(raw)
        return len(views) - 1

    def accessor(values, like, bounds=False):
        """Written in the type the full model had, rows padded to four bytes."""
        kind, normalized = KIND[like["componentType"]], like.get("normalized", False)
        if kind != np.float32:
            limit = np.iinfo(kind)
            values = np.clip(np.round(values * scale(kind, normalized)), limit.min, limit.max)
        values = np.ascontiguousarray(values.astype(kind))
        width = values.dtype.itemsize * values.shape[1]
        padded = -(-width // 4) * 4
        raw = np.zeros((len(values), padded), np.uint8)
        raw[:, :width] = np.frombuffer(values.tobytes(), np.uint8).reshape(len(values), width)
        entry = {"bufferView": view(raw.tobytes(), target=34962, byteStride=padded), "componentType": like["componentType"],
                 "count": len(values), "type": like["type"]}
        if normalized:
            entry["normalized"] = True
        if bounds:
            entry["min"], entry["max"] = values.min(axis=0).tolist(), values.max(axis=0).tolist()
        accessors.append(entry)
        return len(accessors) - 1

    for number, image in enumerate(new.get("images", [])):
        v = gltf["bufferViews"][image["bufferView"]]
        image["bufferView"] = view(images.get(number) or body[v.get("byteOffset", 0):v.get("byteOffset", 0) + v["byteLength"]])
    for number, mesh in enumerate(gltf["meshes"]):
        corners, part = meshes.get(number) or full(gltf, body, mesh)
        for i, p in enumerate(mesh["primitives"]):
            here = np.repeat(part == i, 3)
            if not here.any():
                raise RuntimeError(f"{path.name}: part {i} of {mesh.get('name')} is gone")
            names = list(p["attributes"])
            rows = np.concatenate([np.round(corners[n][here], 4 if n != "POSITION" else 6) for n in names], axis=1)
            _, first, back = np.unique(rows, axis=0, return_index=True, return_inverse=True)
            old = {n: gltf["accessors"][a] for n, a in p["attributes"].items()}
            made = {n: accessor(corners[n][here][first], old[n], n == "POSITION") for n in names}
            short = len(first) < 65536
            index = back.ravel().astype(np.uint16 if short else np.uint32)
            accessors.append({"bufferView": view(index.tobytes(), target=34963), "componentType": 5123 if short else 5125,
                              "count": len(index), "type": "SCALAR"})
            new["meshes"][number]["primitives"][i] = {**p, "attributes": made, "indices": len(accessors) - 1}
    while len(data) % 4:
        data.append(0)
    new.update(bufferViews=views, accessors=accessors, buffers=[{"byteLength": len(data)}])
    new["asset"].setdefault("extras", {})["light"] = True
    text = json.dumps(new, ensure_ascii=False, separators=(",", ":")).encode()
    text += b" " * (-len(text) % 4)
    path.write_bytes(struct.pack("<4sII", b"glTF", 2, 28 + len(text) + len(data)) + struct.pack("<I4s", len(text), b"JSON") + text
                     + struct.pack("<I4s", len(data), b"BIN\0") + bytes(data))


UNPACK = """
import fs from 'node:fs';
const {MeshoptDecoder:d} = await import(process.argv[3]); await d.ready;
const b = fs.readFileSync(process.argv[1]), n = b.readUInt32LE(12), g = JSON.parse(b.subarray(20,20+n)), body = b.subarray(28+n), out = [];
let at = 0;
for (const v of g.bufferViews) {
  const e = v.extensions?.EXT_meshopt_compression, raw = e ? new Uint8Array(e.count*e.byteStride) : body.subarray(v.byteOffset ?? 0,(v.byteOffset ?? 0)+v.byteLength);
  if (e) d.decodeGltfBuffer(raw,e.count,e.byteStride,body.subarray(e.byteOffset ?? 0,(e.byteOffset ?? 0)+e.byteLength),e.mode,e.filter);
  delete v.extensions; v.buffer = 0; v.byteOffset = at; v.byteLength = raw.length;
  out.push(raw,Buffer.alloc(-raw.length & 3)); at += raw.length+(-raw.length & 3);
}
for (const key of ['extensionsUsed','extensionsRequired']) if (g[key]) g[key] = g[key].filter(x => x !== 'EXT_meshopt_compression');
g.buffers = [{byteLength:at}];
let j = Buffer.from(JSON.stringify(g)); j = Buffer.concat([j,Buffer.alloc(-j.length & 3,32)]);
const h = Buffer.alloc(20), c = Buffer.alloc(8);
h.write('glTF'); h.writeUInt32LE(2,4); h.writeUInt32LE(28+j.length+at,8); h.writeUInt32LE(j.length,12); h.write('JSON',16);
c.writeUInt32LE(at); c.write('BIN\\0',4);
fs.writeFileSync(process.argv[2],Buffer.concat([h,j,c,...out]));
"""


def unpacked(path):
    gltf, body = read(path)
    if "EXT_meshopt_compression" not in gltf.get("extensionsUsed", []):
        return gltf, body
    plain = Path(bpy.app.tempdir) / path.name
    decoder = (ROOT / "docs/demos/floor-010/vendor/libs/meshopt_decoder.module.js").as_uri()
    subprocess.run(["node", "--input-type=module", "-e", UNPACK, str(path), str(plain), decoder], check=True)
    return read(plain)


def main(names):
    for name in names:
        source, how, plan = PLAN[name]
        gltf, body = unpacked(source)
        if gltf["asset"].get("extras", {}).get("light"):
            print(f"{name}: already light, build the full model first")
            continue
        nodes = {n.get("name"): n["mesh"] for n in gltf["nodes"] if "mesh" in n}
        made, images = [{}, {}], [{}, {}]
        for node, wanted in plan.items():
            corners, part = full(gltf, body, gltf["meshes"][nodes[node]])
            for k in (0, 1):
                made[k][nodes[node]] = lighter(corners, part, wanted[k], how)
                if how == "bake":
                    images[k] = baked(gltf, body, corners, made[k][nodes[node]][0], (1536, 1024)[k])
            print(f"LIGHT {name} {node}: {len(part)} -> {[len(m[nodes[node]][1]) for m in made]}", flush=True)
        write(DEMO / f"{name}.glb", gltf, body, made[0], images[0])
        write(DEMO / f"{name}_low.glb", gltf, body, made[1], images[1])


if __name__ == "__main__":
    main(sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else list(PLAN))
