"""Makes the lining of a hero's coat fold along the same lines as the cloth over it, in hero_<name>.glb and hero_<name>_phone.glb.

  python scripts/fix_floor_024_lining.py [--check] [name ...]

Cloth and lining are two grids 4 to 9 mm apart. Where a square of the one is cut along the other diagonal than the square above it, the
two bend differently as soon as the halves of the coat swing apart, and the lining shows through as a row of dark dashes. This turns
those diagonals. Points, bones, picture and the number of triangles stay as they are. Run it after build_floor_024_light_hero.py;
a second run changes nothing. --check only counts and fails if there is something to turn."""
import argparse
from collections import defaultdict
from pathlib import Path
import struct
import sys

import numpy as np

from build_floor_024_light_hero import BODY, FLOOR, ROOT, Glb, gather

GAP = .016  # farthest a point of the lining lies from its twin in the cloth


def turned(data, bones):
    """The triangles with the wrong diagonals of the lining turned, how many, and how many could not be."""
    p, n, f = data["p"].astype(float), data["n"], data["f"]
    _, first, to = np.unique(np.round(p / 2e-5).astype(np.int64), axis=0, return_index=True, return_inverse=True)
    to = to.ravel()
    q, at = p[first], to[f]
    coat = [i for i, b in enumerate(bones) if b.startswith(("Back", "Side", "Front"))]
    hangs = np.zeros(len(q), bool)
    hangs[to[(np.isin(data["j"], coat) * data["w"]).sum(1) > .1]] = True
    turn = np.zeros_like(q)
    np.add.at(turn, to, n)
    turn /= np.maximum(np.linalg.norm(turn, axis=1), 1e-9)[:, None]
    inward = (turn[:, [0, 2]] * q[:, [0, 2]]).sum(1) < -.3 * np.hypot(q[:, 0], q[:, 2])
    lining, cloth = np.flatnonzero(hangs & inward), np.flatnonzero(hangs & ~inward)
    # The twin: nearest point of the cloth lying behind the lining and turned the other way.
    twin = {}
    for i in lining:
        way = q[cloth] - q[i]
        far = np.linalg.norm(way, axis=1)
        far[(far > GAP) | (way @ turn[i] > 0) | (turn[cloth] @ turn[i] > -.5)] = np.inf
        if np.isfinite(far.min()):
            twin[i] = cloth[far.argmin()]
    edges = {tuple(sorted((t[a], t[b]))) for t in at.tolist() for a, b in ((0, 1), (1, 2), (2, 0))}
    f, moved, stuck = f.copy(), 0, 0
    beside = defaultdict(list)
    for i, t in enumerate(at.tolist()):
        for k in range(3):
            beside[tuple(sorted((t[k], t[k - 2])))].append((i, k))
    done = set()
    for edge, sides in beside.items():
        if len(sides) != 2 or any(i in done for i, _ in sides):
            continue
        (i, k), (j, m) = sides
        a, b, c, d = f[i][k], f[i][k - 2], f[i][k - 1], f[j][m - 1]
        four = [to[x] for x in (a, b, c, d)]
        if any(x not in twin for x in four):
            continue
        ta, tb, tc, td = (twin[x] for x in four)
        if tuple(sorted((ta, tb))) in edges or tuple(sorted((tc, td))) not in edges:
            continue
        if {f[j][m], f[j][m - 2]} != {a, b}:  # a seam of the picture runs along this diagonal
            stuck += 1
            continue
        f[i], f[j] = (a, d, c), (d, b, c)
        done |= {i, j}
        moved += 1
    return f, moved, stuck


def main():
    args = argparse.ArgumentParser()
    args.add_argument("names", nargs="*")
    args.add_argument("--check", action="store_true")
    args = args.parse_args()
    left = 0
    for name in args.names or BODY:
        for kind in ("_phone", ""):
            path = ROOT / FLOOR / f"hero_{name}{kind}.glb"
            raw = bytearray(path.read_bytes())
            glb = Glb(bytes(raw))
            data, _ = gather(glb)
            faces, moved, stuck = turned(data, [glb.json["nodes"][j]["name"] for j in glb.json["skins"][0]["joints"]])
            print(f"{path.name:24} {moved:4} diagonals turned, {stuck} on a seam", flush=True)
            left += moved
            if moved and not args.check:
                a = glb.json["accessors"][glb.json["meshes"][0]["primitives"][0]["indices"]]
                start = 28 + struct.unpack("<I", raw[12:16])[0] + glb.json["bufferViews"][a["bufferView"]].get("byteOffset", 0) + a.get("byteOffset", 0)
                new = faces.ravel().astype({5123: np.uint16, 5125: np.uint32}[a["componentType"]]).tobytes()
                raw[start:start + len(new)] = new
                path.write_bytes(raw)
    if args.check and left:
        sys.exit(1)


if __name__ == "__main__":
    main()
