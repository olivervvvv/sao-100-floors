"""Plume grass and round rocks of the mist isles, after the accepted sheets mist_plant.png, mist_rocks.png and mist_scene.png.
Used by build_floor_024_mist.py. The plume and the rock paint are cut out of the sheets, the blades are drawn with the
paint of the single blade on the sheet; all of it goes into one 512 px picture.

$F024_MIST_SHEETS is the folder of the sheets; without it .omc/floor-024-proposals/scene-art/mist beside the checkout.

Models are made at the origin with z = 0 on the turf. The grass is 1 m high and the game scales it; rocks are in metres.
Where each one stands is in world/shapes.json, so the pictures and the collisions agree."""
import math
import os
from pathlib import Path

import bpy
import numpy as np

from floor_024_lakeworks import Geo, root, tau

SHEETS = Path(os.environ.get("F024_MIST_SHEETS") or root.parent / ".omc/floor-024-proposals/scene-art/mist")
SIZE = 512
# Pixels from the top left: x0, y0, x1, y1.
TILE = {"plume": (4, 4, 132, 452), "bunch": (144, 4, 304, 244), "arcs": (312, 4, 508, 124), "rock": (144, 256, 508, 508)}


# ---------- the picture ----------

def sheet(name):
    img = bpy.data.images.load(str(SHEETS / name))
    w, h = img.size
    px = np.empty(w * h * 4, np.float32)
    img.pixels.foreach_get(px)
    bpy.data.images.remove(img)
    return px.reshape(h, w, 4)[::-1, :, :3].astype(float)


def pick(img, x, y):
    """Bilinear look-up; x and y are pixel positions."""
    h, w = img.shape[:2]
    x, y = np.clip(x - .5, 0, w - 1.001), np.clip(y - .5, 0, h - 1.001)
    i, j = x.astype(int), y.astype(int)
    fx, fy = (x - i)[..., None], (y - j)[..., None]
    return (img[j, i] * (1 - fx) + img[j, i + 1] * fx) * (1 - fy) + (img[j + 1, i] * (1 - fx) + img[j + 1, i + 1] * fx) * fy


def shrink(big, k):
    h, w = big.shape[0] // k, big.shape[1] // k
    return big[:h * k, :w * k].reshape(h, k, w, k, -1).mean((1, 3))


def near(mask, r):
    """The mask grown by r pixels."""
    out = mask.copy()
    for _ in range(r):
        p = np.pad(out, 1)
        out = p[1:-1, 1:-1] | p[:-2, 1:-1] | p[2:, 1:-1] | p[1:-1, :-2] | p[1:-1, 2:]
    return out


def cut(img, box, rim):
    """Colour and cover of a drawing on the plain grey sheet, `rim` pixels taken off its ink line."""
    x0, y0, x1, y1 = box
    part = img[y0:y1, x0:x1]
    ground = np.median(np.concatenate([part[:4].reshape(-1, 3), part[-4:, :8].reshape(-1, 3)]), 0)
    clear = np.abs(part - ground).max(-1) < .045
    # Only grey that hangs together with the border is ground.
    out = np.zeros_like(clear)
    out[0], out[-1], out[:, 0], out[:, -1] = clear[0], clear[-1], clear[:, 0], clear[:, -1]
    while True:
        grown = near(out, 6) & clear
        if (grown == out).all():
            break
        out = grown
    return part, ~near(out, rim)


def spread(color, cover, rounds=24):
    """Paint carried outwards over the clear parts, so filtered edges keep the colour of the leaf."""
    c, w = color * cover[..., None], cover.copy()
    for _ in range(rounds):
        pc, pw = np.pad(c, ((1, 1), (1, 1), (0, 0))), np.pad(w, 1)
        s = sum(pc[a:a + c.shape[0], b:b + c.shape[1]] for a, b in ((0, 1), (2, 1), (1, 0), (1, 2)))
        n = sum(pw[a:a + c.shape[0], b:b + c.shape[1]] for a, b in ((0, 1), (2, 1), (1, 0), (1, 2)))
        new = (w < .01) & (n > .01)
        c[new], w[new] = s[new] / n[new][..., None], 1
    mean = (color * cover[..., None]).sum((0, 1)) / cover.sum()
    return np.where(w[..., None] > .01, c / np.maximum(w, .01)[..., None], mean)


def blade_paint(plant):
    """The single blade of the sheet from its foot to the top of its bow, laid out straight: 64 along, 16 across."""
    part, inside = cut(plant, (1318, 80, 1530, 470), 2)
    strip = np.zeros((64, 16, 3))
    for k, y in enumerate(np.linspace(380, 40, 64).astype(int)):
        xs = np.flatnonzero(inside[y])
        first = xs[:np.argmax(np.r_[np.diff(xs) > 1, True]) + 1]
        strip[k] = pick(part, np.linspace(first[0] + 1, first[-1], 16), np.full(16, y + .5))
    # The ink line wavers along the edge, so the paint is evened out lengthways.
    return np.array([strip[max(0, k - 9):k + 10].mean(0) for k in range(64)])


def draw_blades(w, h, blades, strip, k=4):
    """Curved blades (foot, bend, tip in 0..1 with y up, width in pixels, shade), the first at the back."""
    img, cover = np.zeros((h * k, w * k, 3)), np.zeros((h * k, w * k))
    yy, xx = np.mgrid[:h * k, :w * k]
    X, Y = (xx + .5) / k, (yy + .5) / k
    ts = np.linspace(0, 1, 40)
    for foot, bend, tip, wide, shade in blades:
        p = [np.array([q[0] * w, (1 - q[1]) * h]) for q in (foot, bend, tip)]
        c = np.array([p[0] * (1 - t) ** 2 + p[1] * 2 * t * (1 - t) + p[2] * t * t for t in ts])
        best, along, side = np.full(X.shape, 1e9), np.zeros(X.shape), np.zeros(X.shape)
        for a, b, t in zip(c, c[1:], ts):
            d = b - a
            L = np.hypot(*d) + 1e-9
            f = np.clip(((X - a[0]) * d[0] + (Y - a[1]) * d[1]) / L ** 2, 0, 1)
            dx, dy = X - a[0] - f * d[0], Y - a[1] - f * d[1]
            r = np.hypot(dx, dy)
            m = r < best
            best[m], along[m] = r[m], (t + f / 39)[m]
            side[m] = (np.sign(dx * -d[1] + dy * d[0]) * r)[m]
        half = wide / 2 * np.minimum(1, .55 + along * 2) * np.sqrt(np.clip(1 - along ** 3, 0, 1))
        m = best < half
        s = side[m] / half[m] * .5 + .5
        img[m] = strip[(along[m] * 63).astype(int), (s * 15).astype(int)] * shade * (.74 + .34 * along[m])[:, None]
        cover[m] = 1
    small = shrink(cover[..., None], k)[..., 0]
    return shrink(img * cover[..., None], k) / np.maximum(small, .01)[..., None], small


def rock_paint(rocks, w, h):
    """The big rock of the sheet, each row stretched to its full width: left to right is half way round, top to bottom its height."""
    part, inside = cut(rocks, (14, 60, 614, 450), 5)
    rows = np.flatnonzero(inside.sum(1) > 60)
    out = np.zeros((h * 2, w * 2, 3))
    # Sprigs in front of the wet foot are painted over from beside them.
    r, g, b = part[..., 0], part[..., 1], part[..., 2]
    sprig = near((g > r + .03) & (g > b + .08), 4)
    sprig[:len(part) // 2] = False
    for k, y in enumerate(np.linspace(rows[0], rows[-1] - 4, h * 2)):
        xs = np.flatnonzero(inside[int(y)])
        x = np.linspace(xs[0] + 3, xs[-1] - 3, w * 2)
        row = pick(part, x, np.full(w * 2, y + .5))
        bad = sprig[int(y), np.clip(x.astype(int), 0, part.shape[1] - 1)]
        if bad.any():
            good = np.flatnonzero(~bad)
            for ch in range(3):
                row[bad, ch] = np.interp(np.flatnonzero(bad), good, row[good, ch])
        out[k] = row
    # The sheet has its own light from the left; the game has the sun.
    tone = out.mean(-1)
    broad = np.array([np.interp(np.arange(w * 2), np.linspace(0, w * 2, 9), [np.median(t[a:a + w // 4]) for a in np.linspace(0, w * 2 - w // 4, 9).astype(int)]) for t in tone])
    out *= (np.median(tone, 1)[:, None] / np.maximum(broad, .05))[..., None] ** .7
    # Fog and sky light wash the patches out, so they get more contrast than on the sheet; the wet foot is darker still.
    out = np.clip(out, 0, 1) ** 1.35 * 1.12
    out[int(h * 2 * .835):] *= .8
    return shrink(np.clip(out, 0, 1), 2)


def paint():
    plant = sheet("mist_plant.png")
    strip = blade_paint(plant)
    img, cover = np.zeros((SIZE, SIZE, 3)), np.zeros((SIZE, SIZE))

    def put(name, color, alpha):
        x0, y0, x1, y1 = TILE[name]
        assert alpha.shape == (y1 - y0, x1 - x0), (name, alpha.shape)
        # Each tile fills the gap round it as well.
        c, a = spread(np.pad(color, ((4, 4), (4, 4), (0, 0))), np.pad(alpha, 4)), np.pad(alpha, 4)
        x0, y0 = x0 - 4, y0 - 4
        img[y0:y0 + a.shape[0], x0:x0 + a.shape[1]] = c
        cover[y0:y0 + a.shape[0], x0:x0 + a.shape[1]] = a

    x0, y0, x1, y1 = TILE["plume"]
    w, h, k = x1 - x0, y1 - y0, 4
    part, inside = cut(plant, (1186, 12, 1320, 474), 2)
    yy, xx = np.mgrid[:h * k, :w * k]
    x, y = (xx + .5) / (w * k) * part.shape[1], (yy + .5) / (h * k) * (part.shape[0] - 8)
    a = pick(inside[..., None].astype(float), x, y)
    small = shrink(a, k)[..., 0]
    color = shrink(pick(part, x, y) * a, k) / np.maximum(small, .01)[..., None]
    # The stem is drawn a little thicker than on the sheet, or it is lost a few metres off.
    for row in range(int(h * .505), h):
        mid = int(np.argmax(small[row]))
        small[row, mid - 3:mid + 4] = 1
        color[row, mid - 3:mid + 4] = strip[40, 2:16:2] * .92
    put("plume", color, small)

    rng = np.random.default_rng(5)
    x0, y0, x1, y1 = TILE["bunch"]
    blades = []
    for i in range(9):
        f = (i * .618) % 1 * 2 - 1
        tall = .97 - .32 * abs(f) * rng.uniform(.5, 1)
        blades.append(((.5 + .2 * f, 0), (.5 + .3 * f, tall * .55), (.5 + .47 * f + rng.uniform(-.03, .03), tall), rng.uniform(13, 17), .74 + .3 * i / 8))
    put("bunch", *draw_blades(x1 - x0, y1 - y0, blades, strip))
    x0, y0, x1, y1 = TILE["arcs"]
    blades = []
    for i in range(40):
        s, f = (-1) ** i, rng.uniform(.1, 1)
        top = rng.uniform(1.2, 1.75) * (1.1 - .3 * f)
        blades.append(((.5 + .06 * s * f, 0), (.5 + .24 * s * f, top), (.5 + .48 * s * f, rng.uniform(.05, .3) * top), rng.uniform(4.5, 6.5), .62 + .42 * i / 39))
    put("arcs", *draw_blades(x1 - x0, y1 - y0, blades, strip))
    x0, y0, x1, y1 = TILE["rock"]
    put("rock", rock_paint(sheet("mist_rocks.png"), x1 - x0, y1 - y0), np.ones((y1 - y0, x1 - x0)))
    # A picture packed with fully clear parts loses its paint there and the edges turn black, so nothing is quite clear.
    return np.dstack([img, np.maximum(cover, .02)])


# ---------- the models ----------

def uv(tile, s, t):
    """s from the left, t from the bottom, 0..1 inside a tile."""
    x0, y0, x1, y1 = TILE[tile]
    return ((x0 + s * (x1 - x0)) / SIZE, 1 - (y1 - t * (y1 - y0)) / SIZE)


def ribbon(g, points, across, tile, shade, flip=False):
    """A card along a list of points, `across` half its width as a vector."""
    n = len(points) - 1
    l, r = (1, 0) if flip else (0, 1)
    for k in range(n):
        a, b, t0, t1 = points[k], points[k + 1], k / n, (k + 1) / n
        s0, s1 = shade[0] + (shade[1] - shade[0]) * t0, shade[0] + (shade[1] - shade[0]) * t1
        g.face([a - across, a + across, b + across, b - across], [uv(tile, l, t0), uv(tile, r, t0), uv(tile, r, t1), uv(tile, l, t1)], "Mist", [s0, s0, s1, s1], True)


def grass(low):
    """A clump 1 m high: bunches of blades bowed outwards all round, and nine plumes fanned above them."""
    g = Geo()
    up = np.array([0, 0, 1.0])
    bunches, plumes = (5, 6) if low else (9, 9)
    for k in range(bunches):
        a = tau * k / bunches + .3 * math.sin(k * 5.1)
        out, side = np.array([math.cos(a), math.sin(a), 0]), np.array([-math.sin(a), math.cos(a), 0])
        far, high = .54 + .1 * math.sin(k * 3.3), .34 + .1 * math.cos(k * 2.1)
        path = [out * .02, out * far * .5 + up * high, out * far + up * high * .6] if low else \
               [out * .02, out * far * .32 + up * high * .82, out * far * .7 + up * high, out * far * 1.08 + up * high * .5]
        ribbon(g, path, side * (.24 if low else .17), "bunch", (.72, 1.08), k % 2 == 1)
    for k in range(1 if low else 3):
        a = .4 + k * math.pi / 3
        d = np.array([math.cos(a), math.sin(a), 0])
        ribbon(g, [up * 0, up * (.5 - .04 * k)], d * .52, "arcs", (.72, 1.08))
    for k in range(plumes):
        a = k * 2.39996
        f = math.sqrt(k / (plumes - 1))
        lean = .06 + .8 * f
        out, side = np.array([math.cos(a), math.sin(a), 0]), np.array([-math.sin(a), math.cos(a), 0])
        way = out * math.sin(lean) + up * math.cos(lean)
        long = 1.0 - .12 * f
        foot = out * .03
        # The lower half of the picture is stem, here three fifths. mist-isles.js turns these cards round their stem to face the eye.
        ribbon(g, [foot, foot + way * long * .6, foot + way * long], side * long * .115, "plume", (.9, 1.0), k % 2 == 1)
    return g


# Half width, half depth, height, points round, rings, shoulder (how far a second hump stands out), wet part of the height.
ROCKS = {"A": (.95, .82, 1.16, 13, 6, .20, .27), "B": (.64, .56, .72, 11, 5, .12, .30), "C": (.37, .31, .33, 8, 4, .05, .36)}
SUNK = .3  # metres of foot below the turf, for slopes


def rock(name, low):
    """A round boulder: widest a quarter of the way up, a lower shoulder on one side, smooth all over."""
    a, b, high, segs, rings, shoulder, wet = ROCKS[name]
    if low:
        segs, rings = max(6, segs // 2 + 1), 4
    g = Geo()
    grid = []
    for k in range(rings + 1):
        # Rings closer together towards the top, where the outline turns.
        e = math.pi / 2 * k / rings
        z, r = math.sin(e) ** 1.15, max(math.cos(e), 0) ** .72
        ring = []
        for i in range(segs):
            t = tau * i / segs
            lump = 1 + .05 * math.sin(2 * t + len(name) + a * 9) + .035 * math.sin(3 * t + a * 23)
            hump = shoulder * math.exp(-((z - .45) / .28) ** 2) * max(0, math.cos(t - .5)) ** 2
            foot = 1 - .07 * (1 - min(z / .25, 1)) ** 2
            slide = -.10 * z * z
            ring.append(np.array([(math.cos(t) * r * (lump * foot + hump) + slide) * a, math.sin(t) * r * (lump * foot + hump) * b, z * high]))
        grid.append(ring)
    grid.insert(0, [p * [.93, .93, 1] - [0, 0, SUNK] for p in grid[0]])
    marks = [(p[0][2] if k else -SUNK) / high for k, p in enumerate(grid)]

    def at(i, k):
        # Half way round is one width of the picture, the other half its mirror image.
        turn = (i / segs * 2) % 2
        t = max(marks[k], 0)
        # The wet foot takes the lowest 17% of the picture.
        t = t / wet * .17 if t < wet else .17 + (t - wet) / (1 - wet) * .83
        return uv("rock", 1 - abs(1 - turn), .004 + .99 * t)

    shade = [.55, .72] + [.9 + .14 * k / rings for k in range(1, rings + 1)]
    for k in range(rings + 1):
        for i in range(segs):
            j = (i + 1) % segs
            q, c = [grid[k][i], grid[k][j], grid[k + 1][j], grid[k + 1][i]], [at(i, k), at(i + 1, k), at(i + 1, k + 1), at(i, k + 1)]
            s = [shade[k], shade[k], shade[k + 1], shade[k + 1]]
            if k == rings:
                g.face(q[:3], c[:3], "Mist", s[:3], True)
            else:
                g.face(q, c, "Mist", s, True)
    return g


def sprigs(name):
    """Short grass at the foot of a rock, drawn with the plants."""
    a, b, *_ = ROCKS[name]
    g = Geo()
    for t in ((.9, 2.5, 4.6) if name != "C" else (2.2, 5.2)):
        at = np.array([math.cos(t) * a * 1.02, math.sin(t) * b * 1.02, -.05])
        side = np.array([-math.sin(t), math.cos(t), 0])
        high = .3 if name != "C" else .2
        ribbon(g, [at, at + [math.cos(t) * .08, math.sin(t) * .08, high]], side * high * .85, "arcs", (.8, 1.1))
    return g
