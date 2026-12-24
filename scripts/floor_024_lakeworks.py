"""Shared parts for the side-channel causeway kit and the mist isles: a small mesh builder, painted pictures
(wood, stone, rock, grass, trim atlas) and the export with a triangle report.

Pictures are painted with numpy only, in the flat light-and-shade manner of the sheets: one tone per plank or stone,
a lit edge, a shaded edge and a few drawn lines. Wood, stone, rock and grass repeat; the trim atlas does not."""
import json
import math
import struct
from pathlib import Path

import bpy
import bmesh
import numpy as np

tau = math.tau
root = Path(__file__).resolve().parents[1]


def rgb(code):
    return np.array([int(code[i:i + 2], 16) / 255 for i in (0, 2, 4)]) ** 2.2


def unit(v):
    v = np.asarray(v, float)
    return v / (np.linalg.norm(v, axis=-1, keepdims=True) + 1e-12)


def ease(a, b, x):
    t = np.clip((np.asarray(x, float) - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


# ---------- noise that repeats ----------

def wrapped(h, w, fu, fv, seed, power=2.0):
    """Noise that repeats over the picture: random spectrum up to fu waves across and fv waves down, -1..1."""
    rng = np.random.default_rng(seed)
    ku, kv = np.fft.fftfreq(w) * w, np.fft.fftfreq(h) * h
    KU, KV = np.meshgrid(ku, kv)
    r = np.sqrt((KU / max(fu, 1e-3)) ** 2 + (KV / max(fv, 1e-3)) ** 2)
    amp = np.where(r > 0, 1 / (1 + r ** power), 0) * np.exp(-r * r / 9)
    spec = amp * np.exp(1j * rng.uniform(0, tau, (h, w)))
    n = np.real(np.fft.ifft2(spec))
    return n / (np.abs(n).max() + 1e-9)


def cells(h, w, count, seed, squash=(1.0, 1.0), jitter=1.0):
    """Stones that repeat over the picture. Returns the cell id, the distance to the nearest and the gap d2 - d1 in pixels."""
    rng = np.random.default_rng(seed)
    side = int(math.ceil(math.sqrt(count)))
    pts = []
    for i in range(side):
        for j in range(side):
            pts.append(((i + .5 + rng.uniform(-.42, .42) * jitter) / side, (j + .5 + rng.uniform(-.42, .42) * jitter) / side))
    pts = np.array(pts) % 1
    yy, xx = np.mgrid[:h, :w]
    u, v = (xx + .5) / w, (yy + .5) / h
    best, second, owner = np.full((h, w), 1e9), np.full((h, w), 1e9), np.zeros((h, w), int)
    for k, (px, py) in enumerate(pts):
        dx = (u - px + .5) % 1 - .5
        dy = (v - py + .5) % 1 - .5
        d = np.sqrt((dx * w / squash[0]) ** 2 + (dy * h / squash[1]) ** 2)
        closer = d < best
        second = np.where(closer, best, np.minimum(second, d))
        owner = np.where(closer, k, owner)
        best = np.where(closer, d, best)
    return owner, best, second - best, len(pts)


def normal_map(height, strength):
    gx = (np.roll(height, -1, 1) - np.roll(height, 1, 1)) * strength
    gy = (np.roll(height, -1, 0) - np.roll(height, 1, 0)) * strength
    n = unit(np.stack([-gx, gy, np.ones_like(gx)], -1))
    return n * .5 + .5


# ---------- pictures ----------

WOOD, WOOD_LIGHT, WOOD_DARK, WOOD_LINE = "C38A4C", "DDAA68", "9A6534", "5E3A1C"


def paint_wood(size=512, seed=3):
    """Four planks down the picture, grain along it. A beam takes one plank (UV v inside a quarter), a deck all four."""
    h = w = size
    v = (np.mgrid[:h, :w][0] + .5) / h
    u = (np.mgrid[:h, :w][1] + .5) / w
    plank = np.minimum((v * 4).astype(int), 3)
    inside = (v * 4) % 1
    rng = np.random.default_rng(seed)
    grain = wrapped(h, w, 2, 40, seed, 1.6)
    fine = wrapped(h, w, 6, 120, seed + 1, 1.2)
    c = np.zeros((h, w, 3))
    for k in range(4):
        t = rng.uniform(-.5, .5)
        base = rgb(WOOD) * (1 + .10 * t) + (rgb(WOOD_LIGHT) - rgb(WOOD)) * max(0, t) * .4
        c[plank == k] = base
    c *= (1 + .13 * grain[..., None] + .05 * fine[..., None])
    # Drawn grain lines.
    lines = np.abs(np.sin((v * 4 * 7 + grain * 1.6 + plank * .37) * math.pi))
    c = c * (1 - .22 * (lines < .07)[..., None]) * (1 - .10 * ((lines < .16) & (lines >= .07))[..., None])
    # Knots: dark ovals with a ring.
    for k in range(5):
        ku, kv = rng.uniform(0, 1), (rng.integers(4) + rng.uniform(.3, .7)) / 4
        du = (u - ku + .5) % 1 - .5
        d = np.sqrt((du * w / 9) ** 2 + ((v - kv) * h / 5) ** 2)
        c = c * (1 - .35 * (d < 1)[..., None]) * (1 - .18 * ((d > 1.3) & (d < 1.9))[..., None])
    # Lit top edge and shaded bottom edge of each plank, then the dark gap.
    c = c * (1 + .12 * ease(.12, .0, inside)[..., None]) * (1 - .22 * ease(.86, 1.0, inside)[..., None])
    gap = (inside < .018) | (inside > .982)
    c[gap] = rgb(WOOD_LINE)
    return np.clip(c, 0, 1) ** (1 / 2.2)


STONE = ["D6CDB8", "C8C0AC", "DDD5C2", "BDB5A2", "CFC5AE", "C2BCAE"]
MOSS, MORTAR = "7C8E46", "8D8574"


def paint_stone(size=512, seed=7, count=36, squash=(1.0, .8)):
    """Rounded field stones with dark joints, moss in a few joints. Returns colour and normal pictures."""
    h = w = size
    owner, d1, gap, n = cells(h, w, count, seed, squash)
    rng = np.random.default_rng(seed + 9)
    tone = np.array([rgb(STONE[i % len(STONE)]) * rng.uniform(.9, 1.06) for i in range(n)])
    c = tone[owner]
    mottled = wrapped(h, w, 14, 14, seed + 2)
    c = c * (1 + .08 * mottled[..., None])
    edge = ease(1.5, 9, gap)  # 0 in the joint, 1 inside the stone
    height = edge ** .6 + .06 * mottled
    lit = np.roll(height, 3, 0) - np.roll(height, -3, 0) + np.roll(height, 3, 1) - np.roll(height, -3, 1)
    c = c * (1 + .35 * np.clip(lit, -.6, .6)[..., None])
    c = c * (.55 + .45 * edge[..., None])
    joint = gap < 2.2
    c[joint] = rgb(MORTAR) * .55
    moss = (wrapped(h, w, 5, 5, seed + 4) > .55) & (gap < 5)
    c[moss] = c[moss] * .4 + rgb(MOSS) * .6
    return np.clip(c, 0, 1) ** (1 / 2.2), normal_map(height, 2.5)


ROCK = ["A7A49C", "9A978F", "B3AFA5", "8F8C86"]


def paint_rock(size=512, seed=11):
    """Grey granite for the isle boulders: broad facets, a few cracks, lichen."""
    h = w = size
    owner, d1, gap, n = cells(h, w, 22, seed, (1, 1))
    rng = np.random.default_rng(seed)
    tone = np.array([rgb(ROCK[i % 4]) * rng.uniform(.92, 1.08) for i in range(n)])
    c = tone[owner] * (1 + .10 * wrapped(h, w, 16, 16, seed + 1)[..., None])
    crack = gap < 1.4
    c[crack] = c[crack] * .55
    speck = wrapped(h, w, 60, 60, seed + 2, 1.0)
    c = c * (1 + .08 * (speck > .5)[..., None] - .08 * (speck < -.5)[..., None])
    lichen = wrapped(h, w, 6, 6, seed + 3) > .45
    c[lichen] = c[lichen] * .55 + rgb("8E9A55") * .45
    height = ease(0, 6, gap) ** .5
    return np.clip(c, 0, 1) ** (1 / 2.2), normal_map(height, 1.8)


def paint_grass(size=512, seed=13):
    """Meadow seen from above: patches of two greens, short strokes, a few white and yellow flowers."""
    h = w = size
    a, b = wrapped(h, w, 5, 5, seed), wrapped(h, w, 22, 22, seed + 1)
    c = np.where((a > .05)[..., None], rgb("8DBB4A"), rgb("6FA23F"))
    c = c * (1 + .12 * b[..., None])
    rng = np.random.default_rng(seed)
    yy, xx = np.mgrid[:h, :w]
    for _ in range(2600):
        x, y, l = rng.integers(w), rng.integers(h), rng.integers(4, 9)
        col = rgb("B7D66A") if rng.random() < .5 else rgb("4F8A33")
        for k in range(l):
            c[(y - k) % h, (x + k // 3) % w] = col
    for _ in range(140):
        x, y = rng.integers(w), rng.integers(h)
        col = rgb("F4F1E4") if rng.random() < .7 else rgb("EBD35A")
        c[np.ix_(np.arange(y - 1, y + 2) % h, np.arange(x - 1, x + 2) % w)] = col
    return np.clip(c, 0, 1) ** (1 / 2.2)


# Trim atlas: regions (u0, v0, u1, v1) with v from the bottom.
TRIM = {"brass": (0, 0, .5, .25), "iron": (.5, 0, 1, .25), "rope_blue": (0, .25, .5, .5), "rope_tan": (.5, .25, 1, .5),
        "float": (0, .5, .5, .75), "end_grain": (.5, .5, 1, .75), "bronze": (0, .75, .5, 1), "bark": (.5, .75, 1, 1)}


def paint_trim(size=512, seed=5):
    h = w = size
    c = np.zeros((h, w, 3))
    yy, xx = np.mgrid[:h, :w]
    u, v = (xx + .5) / w, 1 - (yy + .5) / h
    n1 = wrapped(h, w, 20, 20, seed)

    def region(name):
        u0, v0, u1, v1 = TRIM[name]
        m = (u >= u0) & (u < u1) & (v >= v0) & (v < v1)
        return m, (u - u0) / (u1 - u0), (v - v0) / (v1 - v0)

    m, ru, rv = region("brass")
    c[m] = (rgb("C9A24A") * (1 + .25 * np.sin(rv * math.pi)[..., None] + .08 * n1[..., None]))[m]
    m, ru, rv = region("bronze")
    c[m] = (rgb("A98235") * (1 + .30 * np.sin(rv * math.pi)[..., None] + .08 * n1[..., None]))[m]
    m, ru, rv = region("iron")
    rust = (n1 > .25)
    iron = np.where(rust[..., None], rgb("8A4E2C"), rgb("4E4640")) * (1 + .15 * np.sin(rv * math.pi)[..., None])
    c[m] = iron[m]
    for name, base, line in (("rope_blue", "2F5F9C", "1C3561"), ("rope_tan", "C9A873", "7E6440")):
        m, ru, rv = region(name)
        twist = np.sin((ru * 16 + rv * 3) * tau)
        col = rgb(base) * (1 + .28 * twist[..., None]) * (1 - .45 * (np.abs(twist) > .93)[..., None])
        col = col * (.75 + .25 * np.sin(rv * math.pi)[..., None])
        c[m] = col[m]
    m, ru, rv = region("float")
    white = ((ru * 4) % 1) < .22
    col = np.where(white[..., None], rgb("F2EEE6"), rgb("C8402F")) * (.72 + .28 * np.sin(rv * math.pi)[..., None])
    c[m] = col[m]
    m, ru, rv = region("end_grain")
    r = np.hypot(ru - .5, rv - .5)
    col = rgb(WOOD_LIGHT) * (1 - .18 * (np.sin(r * 70) > .6)[..., None]) * (1 - .3 * ease(.40, .5, r)[..., None])
    c[m] = col[m]
    m, ru, rv = region("bark")
    stripe = np.sin(ru * 24 * tau + n1 * 3)
    col = rgb("6E5A48") * (1 + .22 * stripe[..., None]) * (1 - .3 * (stripe < -.8)[..., None])
    c[m] = col[m]
    return np.clip(c, 0, 1) ** (1 / 2.2)


def trim_uv(name, s, t):
    """Point s, t (0..1) of a trim region in UV."""
    u0, v0, u1, v1 = TRIM[name]
    pad = .02
    return (u0 + (u1 - u0) * (pad + (1 - 2 * pad) * np.clip(s, 0, 1)), v0 + (v1 - v0) * (pad + (1 - 2 * pad) * np.clip(t, 0, 1)))


# ---------- mesh builder ----------

class Geo:
    """Faces with their own UV and shade per corner, sorted by material."""

    def __init__(self):
        self.faces = []  # (points, uvs, material, shade per corner, smooth)

    def face(self, pts, uvs, mat, shade=None, smooth=False):
        pts = [np.asarray(p, float) for p in pts]
        shade = shade if shade is not None else [1.0] * len(pts)
        self.faces.append((pts, [tuple(map(float, x)) for x in uvs], mat, list(map(float, shade)), smooth))

    def extend(self, other, at=(0, 0, 0), turn=0.0):
        c, s = math.cos(turn), math.sin(turn)
        rot = np.array([[c, -s, 0], [s, c, 0], [0, 0, 1]])
        for pts, uvs, mat, shade, smooth in other.faces:
            self.faces.append(([rot @ p + at for p in pts], uvs, mat, shade, smooth))

    def triangles(self):
        return sum(len(f[0]) - 2 for f in self.faces)

    def mesh(self, name, materials, merge=.0005, sharp=40):
        order = {m: i for i, m in enumerate(materials)}
        verts, polys, uvs, shades, mats, smooth = [], [], [], [], [], []
        for pts, uv, mat, shade, sm in self.faces:
            k = len(verts)
            verts += [tuple(map(float, p)) for p in pts]
            polys.append(tuple(range(k, k + len(pts))))
            uvs += uv
            shades += shade
            mats.append(order[mat])
            smooth.append(sm)
        me = bpy.data.meshes.new(name)
        me.from_pydata(verts, [], polys)
        layer = me.uv_layers.new(name="UVMap")
        layer.data.foreach_set("uv", np.array(uvs, np.float32).ravel())
        col = me.color_attributes.new("shade", "FLOAT_COLOR", "CORNER")
        cc = np.ones((len(shades), 4), np.float32)
        cc[:, :3] = np.array(shades, np.float32)[:, None]
        col.data.foreach_set("color", cc.ravel())
        me.polygons.foreach_set("material_index", np.array(mats, np.int32))
        me.polygons.foreach_set("use_smooth", np.array(smooth, bool))
        for m in materials:
            me.materials.append(bpy.data.materials[m])
        bm = bmesh.new()
        bm.from_mesh(me)
        bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=merge)
        bm.to_mesh(me)
        bm.free()
        me.set_sharp_from_angle(angle=math.radians(sharp))
        obj = bpy.data.objects.new(name, me)
        bpy.context.scene.collection.objects.link(obj)
        return obj


def frame(d):
    """Unit axes with x along d."""
    x = unit(d)
    up = np.array([0, 0, 1.0]) if abs(x[2]) < .95 else np.array([1.0, 0, 0])
    y = unit(np.cross(up, x))
    return x, y, np.cross(x, y)


def box(g, a, b, wide, high, mat="Wood", band=None, shade=(1, 1), ends=True, bottom=True, roll=0.0, uvscale=2.0):
    """A squared timber from a to b, `wide` across and `high` up. Wood UV: u along, v inside one plank of the picture."""
    a, b = np.asarray(a, float), np.asarray(b, float)
    x, y, z = frame(b - a)
    if roll:
        c, s = math.cos(roll), math.sin(roll)
        y, z = y * c + z * s, -y * s + z * c
    L = np.linalg.norm(b - a)
    hy, hz = wide / 2, high / 2
    corners = [(-hy, -hz), (hy, -hz), (hy, hz), (-hy, hz)]
    band = band if band is not None else (hash((round(a[0], 2), round(a[1], 2), round(a[2], 2))) % 4)
    v0 = band / 4 + .03
    span = .19
    u0 = (hash((round(b[0], 2), round(b[1], 2))) % 97) / 97
    sa, sb = shade
    for i in range(4):
        if not bottom and i == 0:
            continue
        (p1y, p1z), (p2y, p2z) = corners[i], corners[(i + 1) % 4]
        q = [a + y * p1y + z * p1z, a + y * p2y + z * p2z, b + y * p2y + z * p2z, b + y * p1y + z * p1z]
        if mat == "Wood":
            uv = [(u0, v0), (u0, v0 + span), (u0 + L / uvscale, v0 + span), (u0 + L / uvscale, v0)]
        else:
            uv = [trim_uv(mat, 0, 0), trim_uv(mat, 0, 1), trim_uv(mat, 1, 1), trim_uv(mat, 1, 0)]
        top = (p1z + p2z) / 2 / max(hz, 1e-6)
        k = .82 + .18 * (top + 1) / 2
        g.face(q, uv, "Wood" if mat == "Wood" else "Trim", [sa * k, sa * k, sb * k, sb * k])
    if ends:
        for p, flip, s in ((a, True, sa), (b, False, sb)):
            q = [p + y * cy + z * cz for cy, cz in corners]
            uv = [trim_uv("end_grain", (cy / hy + 1) / 2, (cz / hz + 1) / 2) for cy, cz in corners]
            if flip:
                q, uv = q[::-1], uv[::-1]
            g.face(q, uv, "Trim", [s] * 4)


def cylinder(g, a, b, r0, r1, sides, mat, region=None, caps=(False, True), shade=(1, 1), u_turns=1.0, cap_region=None):
    a, b = np.asarray(a, float), np.asarray(b, float)
    x, y, z = frame(b - a)
    L = np.linalg.norm(b - a)
    ring = [(math.cos(tau * i / sides), math.sin(tau * i / sides)) for i in range(sides + 1)]
    for i in range(sides):
        (c1, s1), (c2, s2) = ring[i], ring[i + 1]
        q = [a + (y * c1 + z * s1) * r0, a + (y * c2 + z * s2) * r0, b + (y * c2 + z * s2) * r1, b + (y * c1 + z * s1) * r1]
        if mat == "Wood":
            band = (hash((round(a[0], 1), round(a[1], 1))) % 4) / 4 + .03
            uv = [(0, band + .19 * i / sides), (0, band + .19 * (i + 1) / sides), (L / 2, band + .19 * (i + 1) / sides), (L / 2, band + .19 * i / sides)]
            q = [q[0], q[1], q[2], q[3]]
            g.face(q, uv, "Wood", [shade[0], shade[0], shade[1], shade[1]], smooth=True)
        else:
            uv = [trim_uv(region, i / sides * u_turns % 1.0001, 0), trim_uv(region, ((i + 1) / sides * u_turns) if (i + 1) / sides * u_turns <= 1 else 1, 0),
                  trim_uv(region, ((i + 1) / sides * u_turns) if (i + 1) / sides * u_turns <= 1 else 1, 1), trim_uv(region, i / sides * u_turns % 1.0001, 1)]
            g.face(q, uv, mat, [shade[0], shade[0], shade[1], shade[1]], smooth=True)
    for p, r, use, flip in ((a, r0, caps[0], True), (b, r1, caps[1], False)):
        if not use:
            continue
        q = [p + (y * c + z * s) * r for c, s in ring[:-1]]
        uv = [trim_uv(cap_region or "end_grain", (c + 1) / 2, (s + 1) / 2) for c, s in ring[:-1]]
        if flip:
            q, uv = q[::-1], uv[::-1]
        g.face(q, uv, "Trim" if mat in ("Wood", "Trim") else mat, [shade[1 if not flip else 0]] * len(q))


def lathe(g, base, profile, sides, mat, region, axis=(0, 0, 1), shade=None):
    """Revolve (radius, height) pairs round base. v of the region runs along the profile."""
    base = np.asarray(base, float)
    _, y, z = frame(axis)
    ax = unit(axis)
    n = len(profile)
    for j in range(n - 1):
        (r0, h0), (r1, h1) = profile[j], profile[j + 1]
        for i in range(sides):
            a0, a1 = tau * i / sides, tau * (i + 1) / sides
            q = [base + ax * h0 + (y * math.cos(a0) + z * math.sin(a0)) * r0, base + ax * h0 + (y * math.cos(a1) + z * math.sin(a1)) * r0,
                 base + ax * h1 + (y * math.cos(a1) + z * math.sin(a1)) * r1, base + ax * h1 + (y * math.cos(a0) + z * math.sin(a0)) * r1]
            uv = [trim_uv(region, i / sides, j / (n - 1)), trim_uv(region, (i + 1) / sides, j / (n - 1)),
                  trim_uv(region, (i + 1) / sides, (j + 1) / (n - 1)), trim_uv(region, i / sides, (j + 1) / (n - 1))]
            s = shade[j] if shade else 1
            s1 = shade[j + 1] if shade else 1
            if r0 < 1e-6:
                g.face([q[0], q[2], q[3]], [uv[0], uv[2], uv[3]], mat, [s, s1, s1], True)
            elif r1 < 1e-6:
                g.face(q[:3], uv[:3], mat, [s, s, s1], True)
            else:
                g.face(q, uv, mat, [s, s, s1, s1], True)


def rope_path(g, path, radius, sides, region, mat="Trim", turns_per_m=3.0):
    """A rope along a list of points."""
    path = [np.asarray(p, float) for p in path]
    run = np.r_[0, np.cumsum([np.linalg.norm(b - a) for a, b in zip(path, path[1:])])]
    rings = []
    for k, p in enumerate(path):
        d = (path[min(k + 1, len(path) - 1)] - path[max(k - 1, 0)])
        x, y, z = frame(d)
        rings.append([p + (y * math.cos(tau * i / sides) + z * math.sin(tau * i / sides)) * radius for i in range(sides + 1)])
    for k in range(len(path) - 1):
        for i in range(sides):
            q = [rings[k][i], rings[k][i + 1], rings[k + 1][i + 1], rings[k + 1][i]]
            s0, s1 = (run[k] * turns_per_m) % 1, (run[k + 1] * turns_per_m) % 1
            s1 = s1 if s1 > s0 else s0 + (run[k + 1] - run[k]) * turns_per_m
            uv = [trim_uv(region, min(s0, 1), i / sides), trim_uv(region, min(s0, 1), (i + 1) / sides),
                  trim_uv(region, min(s1, 1), (i + 1) / sides), trim_uv(region, min(s1, 1), i / sides)]
            g.face(q, uv, mat, smooth=True)


def lashing(g, center, axis, radius, turns=3, gap=.022, thick=.011, sides=4, region="rope_blue", seg=8):
    """A few rings of rope round a post, as on the sheet."""
    center = np.asarray(center, float)
    _, y, z = frame(axis)
    ax = unit(axis)
    for t in range(turns):
        c = center + ax * (t - (turns - 1) / 2) * gap
        pts = [c + (y * math.cos(tau * i / seg) + z * math.sin(tau * i / seg)) * radius for i in range(seg + 1)]
        rope_path(g, pts, thick, sides, region, turns_per_m=6)


# ---------- materials and export ----------

def image(name, pixels, data=False):
    h, w, depth = pixels.shape
    img = bpy.data.images.new(name, w, h, alpha=depth == 4)
    full = np.ones((h, w, 4), np.float32)
    full[:, :, :depth] = np.clip(pixels, 0, 1)
    if data:  # before the pixels: changing it empties a picture that is not saved yet, and a black normal map turns every surface inside out
        img.colorspace_settings.name = "Non-Color"
    img.pixels.foreach_set(full[::-1].ravel())
    img.pack()
    return img


def material(name, color, relief=None, rough=.85, cutout=False, metal=0.0, two_sided=False):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    tree, shader = mat.node_tree, mat.node_tree.nodes["Principled BSDF"]
    tex = tree.nodes.new("ShaderNodeTexImage")
    tex.image = color
    tint = tree.nodes.new("ShaderNodeVertexColor")
    tint.layer_name = "shade"
    mix = tree.nodes.new("ShaderNodeMix")
    mix.data_type, mix.blend_type = "RGBA", "MULTIPLY"
    mix.inputs[0].default_value = 1
    tree.links.new(tex.outputs["Color"], mix.inputs[6])
    tree.links.new(tint.outputs["Color"], mix.inputs[7])
    tree.links.new(mix.outputs[2], shader.inputs["Base Color"])
    shader.inputs["Roughness"].default_value = rough
    shader.inputs["Metallic"].default_value = metal
    if relief is not None:
        bump, pic = tree.nodes.new("ShaderNodeNormalMap"), tree.nodes.new("ShaderNodeTexImage")
        pic.image = relief
        tree.links.new(pic.outputs["Color"], bump.inputs["Color"])
        tree.links.new(bump.outputs[0], shader.inputs["Normal"])
    if cutout:
        clip = tree.nodes.new("ShaderNodeMath")
        clip.operation = "GREATER_THAN"
        clip.inputs[1].default_value = .5
        tree.links.new(tex.outputs["Alpha"], clip.inputs[0])
        tree.links.new(clip.outputs[0], shader.inputs["Alpha"])
    mat.use_backface_culling = not two_sided
    return mat


def export(path, quality=80):
    bpy.ops.export_scene.gltf(filepath=str(path), export_format="GLB", export_yup=True, export_animations=False, export_extras=True,
                              export_vertex_color="ACTIVE", export_all_vertex_colors=False, export_image_format="WEBP",
                              export_image_quality=quality, export_apply=True)


def report(path):
    data = Path(path).read_bytes()
    size = struct.unpack_from("<I", data, 12)[0]
    doc = json.loads(data[20:20 + size])
    out = {}
    for mesh in doc["meshes"]:
        out[mesh["name"]] = sum(doc["accessors"][p["indices"]]["count"] // 3 for p in mesh["primitives"])
    print(f"{Path(path).name} {len(data)} bytes, {len(doc.get('materials', []))} materials, {len(doc.get('images', []))} images")
    for k, v in out.items():
        print(f"  {k:22} {v:7} triangles")
    return doc, out, len(data)
