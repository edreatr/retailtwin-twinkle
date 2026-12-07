"""3D model (SketchUp .skp, COLLADA .dae, glTF .glb/.gltf, OBJ) → ImportResult + a GLB of the real geometry.

1. Load the file into a Node tree and convert it to metres, Z up.
2. Find the floor level (the lowest large up-facing surface).
3. Walk the tree. A group or component whose name or tag says what it is (gondola, shelf, counter, door, column…) and
   whose size fits becomes an editable plan object that keeps its own mesh. An unnamed group the size of a fixture
   becomes a fixture marked "(check)". People and vehicles are dropped. Everything else is the "backdrop": the
   building shell, drawn as-is in 3D.
4. Cut the backdrop at 1 m above the floor and send the cut lines through the normal 2D mapping, which turns wall
   faces into wall objects (the simulation walks around those).
5. Write one GLB: a "backdrop" node in plan coordinates plus one node per object in that object's local frame, and
   embed the ImportResult in the scene's extras.
"""
from __future__ import annotations

import functools
import math
import os
import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Optional

import numpy as np

from app.importers.common import ImportFailure
from app.mapping import LABEL, map_primitives
from app.models import (XY, Bounds, FloorPlanObject, ImportedPlan, ImportResult, MeshRef, ModelInfo, Primitive,
                        RawPrimitives, Scale, Source, SourceRef, Units)

from . import load_open, load_skp
from .glb import MeshNode, write_glb
from .tree import Node, transform

# Both limits can be changed with environment variables, e.g. RETAILTWIN_MODEL_MAX_MB=2048.
MAX_MODEL_BYTES = int(os.environ.get("RETAILTWIN_MODEL_MAX_MB", "1024")) * 1024 * 1024
SECTION_Z = 1.0  # metres above the floor where walls are traced
CEILING_Z = 2.4  # big horizontal faces wholly above this are ceilings: left out so the top view stays open
UPPER_Z = 6.0  # geometry wholly above this is another storey: left out
MAX_TRIANGLES = int(os.environ.get("RETAILTWIN_MODEL_MAX_TRIANGLES", "10000000"))

ARCH = {"wall", "door", "entrance", "exit", "window", "pillar"}
FORMATS = {"skp": "SketchUp", "dae": "COLLADA", "glb": "GLB", "gltf": "glTF", "obj": "OBJ"}

# First match wins. Words are matched after splitting names like "WallShelf_02" into "wall shelf 02".
RULES: list[tuple[str, re.Pattern]] = [(k, re.compile(p)) for k, p in [
    ("ignore", r"\b(person|people|human|figure|figures|scale figure|man|woman|men|women|child|kid|shopper|laura|sree|chris|susan|bryce|lisanne|derrick|tommy|mariah|nancy|josh|jessica|car|vehicle|truck|bus|bicycle)\b|\b(standing|walking|sitting) \d+\b"),  # "<Name> Standing 007": 3D Warehouse people
    ("drop", r"\b(ceiling|ceilings|roof|soffit|plafon)\b"),
    ("shell", r"\b(stair|stairs|staircase|escalator|escalators)\b"),  # building, never furniture: like a wall
    ("decor", r"\b(tree|trees|plant|plants|planter|shrub|bush|flower|flowers|grass|terrain|ground|sky|lamp|lamps|light|lights|lighting|downlight|pendant|signage|sign|logo|mannequin|mannequins|artwork|poster)\b"),
    # Folders of many things: always looked inside, never one object.
    ("container", r"\b(fixtures|furniture|furnitures|ffe|f f e|displays|gondolas|counters|tables|doors|windows|columns|pillars|layout|levels?|storey|floor plan|model|scene|components|groups)\b"),
    ("entrance", r"\b(entrance|entry|main door|in door|entrance door)\b"),
    ("exit", r"\b(exit|egress|fire door|fire exit)\b"),
    ("counter", r"\b(counter|counters|cashier|checkout|check out|pos|till|service desk|reception|cash wrap|cashwrap|kasir)\b"),
    ("gondola", r"\b(gondola|gondolas|island unit|aisle unit|mid floor unit|midfloor|double sided)\b"),
    ("shelf", r"\b(shelf|shelves|shelving|rack|racks|racking|wall bay|wall unit|wall display|bay|bays|cabinet|cabinets|cupboard|wardrobe|chiller|chillers|fridge|freezer)\b"),
    ("door", r"\b(door|doors|pintu|sliding door)\b"),
    ("window", r"\b(window|windows|glazing|curtain wall|shop front|shopfront|storefront)\b"),
    ("pillar", r"\b(column|columns|pillar|pillars|col|cols)\b"),
    ("wall", r"\b(wall|walls|partition|partitions|dinding|bulkhead)\b"),
    ("table", r"\b(table|tables|nesting|desk)\b"),
    ("fixture", r"\b(fixture|fixtures|display|displays|stand|stands|plinth|podium|showcase|vitrine|unit|end cap|endcap|kiosk|bin|tester|island)\b"),
]]
ESCALATOR = re.compile(r"escalat", re.I)  # name, tag or material; materials never go through RULES ("Glass_Shelves")
GENERIC_NAME = re.compile(r"^(group|component|id|mesh|object|node|geometry|instance|defaultmaterial|untitled)?[\s#_\-\d]*$", re.I)  # also OBJ "Component_246_2"


def words(*parts: Optional[str]) -> str:
    s = " ".join(p for p in parts if p)
    s = re.sub(r"([a-z])([A-Z])", r"\1 \2", s)
    s = re.sub(r"([A-Za-z])(\d)|(\d)([A-Za-z])", lambda m: f"{m.group(1) or m.group(3)} {m.group(2) or m.group(4)}", s)
    return re.sub(r"[^a-z0-9]+", " ", s.lower()).strip()


@functools.lru_cache(maxsize=65536)  # called for every node at every level the walk looks at
def classify(name: str, tag: Optional[str]) -> Optional[str]:
    for text in (words(name), words(tag)):  # the object's own name beats its tag
        if not text:
            continue
        for kind, rx in RULES:
            if rx.search(text):
                return kind
    return None


def sniff3d(data: bytes, file_name: str) -> str:
    if not data.strip():
        raise ImportFailure(422, "The file is empty.")
    head = data[:4096]
    if b"SketchUp Model" in head[:256].replace(b"\x00", b""):
        return "skp"
    if head[:4] == b"glTF":
        return "glb"
    text = head.decode("utf-8", "ignore").lstrip("﻿").lstrip()
    if "<COLLADA" in text or "<collada" in text:
        return "dae"
    if text.startswith("{") and '"asset"' in data[:200_000].decode("utf-8", "ignore"):
        return "gltf"
    if Path(file_name).suffix.lower() == ".obj" or re.search(r"^\s*v\s+-?\d", text, re.M):
        return "obj"
    raise ImportFailure(415, "This is not a 3D model the app can read. Upload a SketchUp (.skp), COLLADA (.dae), .glb, .gltf or .obj file.")


def load(data: bytes, file_name: str) -> tuple[str, Node]:
    if len(data) > MAX_MODEL_BYTES:
        raise ImportFailure(413, f"The model is larger than {MAX_MODEL_BYTES // 1048576} MB.")
    kind = sniff3d(data, file_name)
    if kind == "skp":
        root, m = load_skp.load_skp(data)
    elif kind == "dae":
        root, m = load_open.load_dae(data)
    elif kind in ("glb", "gltf"):
        root, m = load_open.load_gltf(data, binary=kind == "glb")
    else:
        root, m = load_open.load_obj(data)
    transform(root, m)
    return kind, root


# --------------------------------------------------------------------------------------------------------------
# Geometry helpers
# --------------------------------------------------------------------------------------------------------------

def floor_level(tris: np.ndarray) -> float:
    """The shop floor: of the big horizontal surfaces (either facing; SketchUp faces are often flipped), the one with
    the most detail (triangles) in the 3 m above it. Stray CAD imports far below, mall levels and ceilings lose."""
    z = tris[:, :, 2]
    zc = z.mean(axis=1)
    n = np.cross(tris[:, 1] - tris[:, 0], tris[:, 2] - tris[:, 0])
    norm = np.linalg.norm(n, axis=1)
    area = norm / 2
    flat = (np.abs(n[:, 2]) > 0.95 * norm) & (area > 0) & (np.ptp(z, axis=1) < 0.02)
    # Floor slabs are a few big triangles; shelf boards, table tops and steps are many small ones.
    if (flat & (area >= 1.0)).any():
        flat &= area >= 1.0
    if not flat.any():
        return float(np.percentile(z, 1))
    bins = np.round(zc[flat] / 0.05).astype(np.int64)
    totals: dict[int, float] = {}
    for b_, a_ in zip(bins, area[flat]):
        totals[int(b_)] = totals.get(int(b_), 0.0) + float(a_)
    top = max(totals.values())
    cands = sorted(b_ for b_, a_ in totals.items() if a_ >= max(0.15 * top, min(5.0, top)))
    # A slab has a top and a bottom face: within 0.5 m keep the upper one, the surface people stand on.
    cands = [c for i, c in enumerate(cands) if i + 1 == len(cands) or cands[i + 1] - c > 10]
    zs = np.sort(zc)
    def detail(level: float) -> int:
        return int(np.searchsorted(zs, level + 3.0) - np.searchsorted(zs, level - 0.05))
    best = max(cands, key=lambda b_: (detail(b_ * 0.05), -b_))
    return best * 0.05


@dataclass
class Footprint:
    cx: float  # canonical frame: X east, Y' = −Y (south, the plan's y-down)
    cy: float
    width: float  # long side
    depth: float
    rot: float  # degrees, plan convention (clockwise in y-down)
    base: float  # metres above floor
    top: float


def footprint(tris: np.ndarray, z0: float) -> Footprint:
    pts = tris.reshape(-1, 3)
    import shapely

    base, top = float(pts[:, 2].min() - z0), float(pts[:, 2].max() - z0)
    # Each corner repeats in several triangles: keep one per 0.1 mm (packed into one integer, a fast 1-D unique).
    q = np.round(np.c_[pts[:, 0], -pts[:, 1]] * 1e4).astype(np.int64)
    key = np.unique((q[:, 0] << 32) | (q[:, 1] & 0xFFFFFFFF))
    xy = np.c_[key >> 32, (key & 0xFFFFFFFF).astype(np.int32)] / 1e4
    rect = shapely.multipoints(xy).convex_hull.minimum_rotated_rectangle  # repeated points do not change the hull
    if rect.geom_type != "Polygon":
        x0, y0, x1, y1 = rect.bounds
        w, d = max(x1 - x0, 0.05), max(y1 - y0, 0.05)
        rot = 0.0
        if d > w:
            w, d, rot = d, w, 90.0
        return Footprint((x0 + x1) / 2, (y0 + y1) / 2, w, d, rot, base, top)
    c = list(rect.exterior.coords)[:4]
    e1 = (c[1][0] - c[0][0], c[1][1] - c[0][1])
    e2 = (c[2][0] - c[1][0], c[2][1] - c[1][1])
    l1, l2 = math.hypot(*e1), math.hypot(*e2)
    long_e, w, d = (e1, l1, l2) if l1 >= l2 else (e2, l2, l1)
    rot = math.degrees(math.atan2(long_e[1], long_e[0]))
    while rot <= -90:
        rot += 180
    while rot > 90:
        rot -= 180
    if abs(rot) < 0.05:
        rot = 0.0
    ct = rect.centroid
    return Footprint(ct.x, ct.y, max(w, 0.05), max(d, 0.05), round(rot, 3), base, top)


def plausible(kind: str, f: Footprint) -> bool:
    h = f.top - max(f.base, 0.0)
    if kind in ("door", "entrance", "exit"):
        return 0.4 <= f.width <= 8 and 1.2 <= f.top <= 5 and f.base < 0.4
    if kind == "window":
        return 0.3 <= f.width <= 25 and 0.2 <= h <= 6
    if kind == "pillar":
        return f.width <= 2.5 and f.depth <= 2.5 and h >= 1.5
    if kind in ("shelf", "gondola", "counter", "table", "fixture"):
        return 0.15 <= f.width <= 15 and f.depth <= 6 and 0.1 <= f.top <= 3.6 and f.base < 1.2
    return False


COLUMN_LAYER = re.compile(r"\b(columns|pillars)\b")


def flat_pieces(tris: np.ndarray, z0: float) -> list[np.ndarray]:
    """Indices of the triangles lying flat on the floor, grouped into connected pieces (shared corners)."""
    flat = np.nonzero((np.ptp(tris[:, :, 2], axis=1) < 0.01) & (np.abs(tris[:, :, 2].mean(axis=1) - z0) < 0.3))[0]
    parent: dict[int, int] = {}
    def find(a: int) -> int:
        while parent.setdefault(a, a) != a:
            parent[a] = parent[parent[a]]
            a = parent[a]
        return a
    corner: dict[tuple, int] = {}
    for i in flat:
        for v in tris[i]:
            key = (round(float(v[0]), 3), round(float(v[1]), 3))
            j = corner.setdefault(key, int(i))
            parent[find(int(i))] = find(j)
    groups: dict[int, list[int]] = {}
    for i in flat:
        groups.setdefault(find(int(i)), []).append(int(i))
    return [np.array(g) for g in groups.values()]


def drawn_on_floor(f: Footprint) -> bool:
    """A flat column-sized outline lying on the floor."""
    return f.top - f.base < 0.05 and abs(f.base) < 0.3 and 0.2 <= f.depth <= f.width <= 2.5


def fixture_sized(f: Footprint) -> bool:
    """An unnamed group that looks like a piece of shop furniture standing on the floor."""
    if f.depth < 0.3 and f.top > 2.0:  # thin and tall: a partition, leave it to the wall trace
        return False
    return (0.25 <= f.width <= 6 and 0.2 <= f.depth <= 4 and 0.3 <= f.top <= 3.1 and -0.3 <= f.base < 0.3 and f.width * f.depth <= 16
            and f.top - max(f.base, 0.0) >= 0.3)  # at least 0.3 m of its own: a loose stair step is not furniture


@dataclass
class Escalator:
    c: np.ndarray  # plan point (canonical x, −y) on the run's centre line where s = 0
    ax: np.ndarray  # unit vector along the run, plan frame
    s_floor: float  # where the incline meets the floor, along ax
    out: int  # −1 / +1: from s_floor toward the nearer end, where people step on and off
    far: float  # the other end of the run
    width: float  # body width across the run

    def point(self, s: float) -> tuple[float, float]:
        return float(self.c[0] + self.ax[0] * s), float(self.c[1] + self.ax[1] * s)


def escalator(t: np.ndarray, f: Footprint, z0: float, known: bool) -> Optional[Escalator]:
    """One escalator with an end on this floor: 4-25 m long, 0.6-2 m wide, rising 2.5-9 m, its incline (median height
    along the middle 60% of the run) a straight line that crosses the floor within the run. Unless the name or a
    material already says escalator (`known`), the line must also slope 25-36° and fit within 0.6 m (a stair is
    steeper, a ramp flatter) and the body must reach at least 0.8 m across the line, truss to handrail (loose stair
    steps do not)."""
    if not (4 <= f.width <= 25 and 0.6 <= f.depth <= 2.0 and 2.5 <= f.top - f.base <= 9):
        return None
    p = t.reshape(-1, 3)
    xy = np.c_[p[:, 0], -p[:, 1]]
    c = xy.mean(axis=0)
    d = xy - c
    ax = np.linalg.eigh(d.T @ d)[1][:, 1]
    s = d @ ax
    lo, hi = float(s.min()), float(s.max())
    edges = np.linspace(lo + 0.2 * (hi - lo), hi - 0.2 * (hi - lo), 9)
    ss, zz = [], []
    for a, b in zip(edges, edges[1:]):
        q = (s >= a) & (s < b)
        if q.any():
            ss.append((a + b) / 2)
            zz.append(float(np.median(p[q, 2])))
    if len(ss) < 4:
        return None
    k, b0 = np.polyfit(ss, zz, 1)
    slope = math.degrees(math.atan(abs(k)))
    fit = float(np.abs(np.array(zz) - (k * np.array(ss) + b0)).max())
    mid_run = (s > edges[0]) & (s < edges[-1])
    deep = float(np.ptp(p[mid_run, 2] - (k * s[mid_run] + b0)))
    if slope < 15 or not (known or (25 <= slope <= 36 and fit < 0.6 and deep >= 0.8)):
        return None
    s_floor = float((z0 - b0) / k)
    if not lo - 0.5 <= s_floor <= hi + 0.5:
        return None
    out = -1 if s_floor - lo < hi - s_floor else 1
    across = d @ np.array([-ax[1], ax[0]])
    mid = (across.min() + across.max()) / 2  # centre the run on the body, not on the mean of its vertices
    return Escalator(c + np.array([-ax[1], ax[0]]) * mid, ax, s_floor, out, hi if out < 0 else lo, f.depth)


def escalator_objects(escs: list[Escalator], ox: float, oy: float) -> list[FloorPlanObject]:
    """Each escalator: an Entrance & exit 0.4 m out from where it meets the floor, as wide as the steps (1 m at
    most), and a locked wall over the rest of its run so shoppers never walk into the core. Stacked escalators share
    a footprint (one leaves this floor right above one arriving): a run stops at the other's floor line."""
    out = []
    for i, e in enumerate(escs, 1):
        far = e.far
        for o in escs:
            if o is e:
                continue
            v = np.array(o.point(o.s_floor)) - e.c
            t, u = float(v @ e.ax), float(v @ np.array([-e.ax[1], e.ax[0]]))
            if abs(u) < e.width / 2 and min(e.s_floor, far) < t < max(e.s_floor, far):
                far = t
        rot = math.degrees(math.atan2(e.ax[1], e.ax[0]))
        x, y = e.point(e.s_floor + e.out * 0.4)
        out.append(FloorPlanObject(id=f"m3d-esc-{i}", kind="entrance", name=f"Escalator {i}", x=round(x - ox, 4), y=round(y - oy, 4),
                                   rotation=round((rot + 90 + 90) % 180 - 90, 3), width=round(min(1.0, e.width), 4), depth=0.2, height=2.4,
                                   locked=True, permanent=True, confidence=0.8, source="escalator"))
        if abs(far - e.s_floor) >= 0.3:
            x, y = e.point((e.s_floor + far) / 2)
            out.append(FloorPlanObject(id=f"m3d-esc-{i}-run", kind="wall", name=f"Escalator {i} (no walking)", x=round(x - ox, 4), y=round(y - oy, 4),
                                       rotation=round((rot + 90) % 180 - 90, 3), width=round(abs(far - e.s_floor), 4), depth=round(e.width, 4),
                                       height=1.0, locked=True, permanent=True, confidence=0.8, source="escalator"))
    return out


def too_big(f: Footprint) -> bool:
    """Larger than any one piece of furniture (or reaching below the floor): an unnamed collection, look inside."""
    return f.width > 6 or f.depth > 4 or f.width * f.depth > 16 or (f.base < -0.3 and f.top > 0.3)


def hanging(tris: np.ndarray, z0: float) -> bool:
    """Almost nothing within 1 m of the floor: a chandelier or a ceiling feature, not furniture people walk around."""
    return float(np.mean(tris[:, :, 2].mean(axis=1) - z0 < 1.0)) < 0.05


# What a piece is for, from the names of the parts inside it (an unnamed group holding "Espresso machine", "Towel"...).
# First match wins; words are matched as in classify().
USE_RULES: list[tuple[str, str, re.Pattern]] = [(l, k, re.compile(p)) for l, k, p in [
    ("Café counter", "counter", r"\b(coffee|espresso|grinder|barista|milk froth\w*|frother|donuts?|doughnuts?|muffins?|croissants?|pastry|pastries|cakes?|swiss roll)\b"),
    ("Wash station", "counter", r"\b(wash ?unit|washunit|wash|basin|sink|shower|shampoo|faucet|towel)\b"),
    ("POS counter", "counter", r"\b(ipad|tablet|pos|till|cash|register|card reader|payment)\b"),
    ("Seating", "fixture", r"\b(chairs?|stools?|sofas?|bench|benches|pouf|ottoman|armchairs?|lounger?|seats?|seating)\b"),
]]


def use_label(n: "Node", f: Footprint) -> Optional[tuple[str, str]]:
    """(label, kind) for an unnamed piece of furniture: from what is inside it, else from its shape. None: unknown."""
    inner = words(" ".join(m.name for m in n.walk() if m is not n and not generic(m.name)))
    for label, kind, rx in USE_RULES:
        if inner and rx.search(inner):
            return label, kind
    w, d, h = f.width, max(f.depth, 1e-6), f.top
    if d <= 0.6 and h >= 1.8:
        return "Wall shelving", "shelf"
    if d <= 0.8 and 1.15 <= h < 1.8 and w >= 0.9:
        return "Gondola", "gondola"
    if h >= 1.8 and w <= 2.6 and w / d <= 1.5:
        return "Display kiosk", "fixture"
    if 0.6 <= h <= 1.1 and w >= 1.0:
        return "Display table", "table"
    if h <= 1.6 and 0.5 <= w <= 1.8 and w / d <= 1.5:
        return "Display plinth", "fixture"
    return None


def generic(name: str) -> bool:
    n = re.sub(r"[#<>]+\d*$", "", name or "").strip(" _-#")
    return not n or GENERIC_NAME.match(n) is not None


def clean_name(name: str, kind: str, counter: Optional[dict[str, int]] = None) -> str:
    """A meaningful name is kept (60 characters at most). A generic one ("Group#12", "Mesh 4") becomes the kind's
    label, numbered per kind when a counter is given: "Display / counter 1", "Display / counter 2"..."""
    n = re.sub(r"[#<>]+\d*$", "", name or "").strip(" _-#")
    if generic(name):
        if counter is None:
            return LABEL[kind]
        counter[kind] = counter.get(kind, 0) + 1
        return f"{LABEL[kind]} {counter[kind]}"
    return n[:60]


def number_generic(parts: list["Part"]) -> None:
    """Parts with a generic name get their kind's label and a number per kind, in model order, so 260 unnamed units
    are not all "Display / counter". A merged run keeps its "×N"."""
    counter: dict[str, int] = {}
    for p in parts:
        if p.generic:
            runs = p.name.partition(" ×")[2]
            label = p.label or LABEL[p.kind]
            counter[label] = counter.get(label, 0) + 1
            p.name = f"{label} {counter[label]}" + (f" ×{runs}" if runs else "")


# --------------------------------------------------------------------------------------------------------------
# Build
# --------------------------------------------------------------------------------------------------------------

def merge_segments(segs: list[tuple[tuple[float, float], tuple[float, float]]], tol: float = 0.01):
    """Join collinear pieces that touch or overlap. A wall face is two triangles, so the 1 m cut gives two pieces per
    face; the 2D wall finder would read the joints as breaks (and the breaks as doors)."""
    buckets: dict[tuple[int, int], list[tuple[float, float, float, float]]] = {}
    for (x1, y1), (x2, y2) in segs:
        L = math.hypot(x2 - x1, y2 - y1)
        if L < tol:
            continue
        ang = math.atan2(y2 - y1, x2 - x1) % math.pi
        if ang > math.pi - 1e-6:
            ang = 0.0
        dx, dy = math.cos(ang), math.sin(ang)
        off = -x1 * dy + y1 * dx  # distance of the line from the origin
        t1, t2 = sorted((x1 * dx + y1 * dy, x2 * dx + y2 * dy))
        key = (round(math.degrees(ang) * 4), round(off / 0.004))
        buckets.setdefault(key, []).append((t1, t2, ang, off))
    out = []
    for items in buckets.values():
        items.sort()
        ang, off = items[0][2], sum(i[3] for i in items) / len(items)
        dx, dy = math.cos(ang), math.sin(ang)
        cur = [items[0][0], items[0][1]]
        runs = []
        for t1, t2, *_ in items[1:]:
            if t1 <= cur[1] + tol:
                cur[1] = max(cur[1], t2)
            else:
                runs.append(cur)
                cur = [t1, t2]
        runs.append(cur)
        for t1, t2 in runs:
            out.append(((t1 * dx - off * dy, t1 * dy + off * dx), (t2 * dx - off * dy, t2 * dy + off * dx)))
    return out


def outer_doors_to_entrances(objects: list[FloorPlanObject], width: float, depth: float, cell: float = 0.25) -> tuple[list[FloorPlanObject], int]:
    """Doors in the outer wall become entrances: the shop door is where shoppers come in and leave. A door is outer
    when one side of it is outside the walls and the other inside (flood fill from the plan edge, walls blocking).
    If the walls leak (both sides outside), doors on the plan's edge count instead. Inner doors stay doors."""
    doors = [o for o in objects if o.kind == "door"]
    if not doors:
        return objects, 0
    m = 2.0  # margin around the plan, metres
    nx, ny = int((width + 2 * m) / cell) + 1, int((depth + 2 * m) / cell) + 1
    if nx * ny > 4_000_000:
        return objects, 0
    xs = (np.arange(nx) + 0.5) * cell - m
    ys = (np.arange(ny) + 0.5) * cell - m
    gx, gy = np.meshgrid(xs, ys)
    block = np.zeros((ny, nx), bool)

    def inside(o: FloorPlanObject, grow: float) -> np.ndarray:
        r = math.radians(o.rotation)
        dx, dy = gx - o.x, gy - o.y
        lx = dx * math.cos(r) + dy * math.sin(r)
        ly = -dx * math.sin(r) + dy * math.cos(r)
        return (np.abs(lx) <= o.width / 2 + grow) & (np.abs(ly) <= o.depth / 2 + grow)

    for o in objects:
        if o.kind in ("wall", "window", "door", "entrance", "exit"):
            block |= inside(o, 0.06)
    outside = np.zeros_like(block)
    outside[0, :] = outside[-1, :] = outside[:, 0] = outside[:, -1] = True
    outside &= ~block
    for _ in range(nx + ny):
        grown = outside.copy()
        grown[1:, :] |= outside[:-1, :]
        grown[:-1, :] |= outside[1:, :]
        grown[:, 1:] |= outside[:, :-1]
        grown[:, :-1] |= outside[:, 1:]
        grown &= ~block
        if (grown == outside).all():
            break
        outside = grown

    def is_out(x: float, y: float) -> bool:
        i, j = int((y + m) / cell), int((x + m) / cell)
        return not (0 <= i < ny and 0 <= j < nx) or bool(outside[i, j])

    def sides(o: FloorPlanObject) -> tuple[bool, bool]:
        r = math.radians(o.rotation)
        nxv, nyv = -math.sin(r), math.cos(r)  # the door's local +y, across the opening
        d = o.depth / 2 + 0.6
        return is_out(o.x + nxv * d, o.y + nyv * d), is_out(o.x - nxv * d, o.y - nyv * d)

    outer = {o.id for o in doors if sides(o)[0] != sides(o)[1]}
    if not outer:  # leaky walls: doors on the plan's edge
        edge = 1.0
        outer = {o.id for o in doors if min(o.x, o.y, width - o.x, depth - o.y) <= edge}
    if not outer:
        return objects, 0
    out = [o.model_copy(update={"kind": "entrance", "name": "Entrance" if GENERIC_NAME.match(o.name) or o.name.startswith("Door") else o.name,
                                "confidence": min(o.confidence or 0.5, 0.5)}) if o.id in outer else o for o in objects]
    return out, len(outer)


@dataclass
class Part:
    kind: str
    name: str
    tris: np.ndarray
    rgba: np.ndarray
    confidence: float
    fp: Footprint
    generic: bool = False  # named "Group#12" or the like: numbered after merge_runs
    label: Optional[str] = None  # what a generic piece is for ("Seating", "Wall shelving"), from use_label
    srcs: list[str] = field(default_factory=list)  # where its groups / components are in the .skp (see Node.src)


def srcs_of(n: Node) -> list[str]:
    """The source paths that make up a node: its own, or its children's when it was put together here."""
    return [n.src] if n.src else [s for c in n.children for s in srcs_of(c)]


RUN_KINDS = {"shelf", "gondola", "counter", "fixture", "table"}


def _poly(f: Footprint):
    from shapely.geometry import Polygon
    r = math.radians(f.rot)
    c, s_ = math.cos(r), math.sin(r)
    return Polygon([(f.cx + sx * f.width / 2 * c - sy * f.depth / 2 * s_, f.cy + sx * f.width / 2 * s_ + sy * f.depth / 2 * c)
                    for sx, sy in ((-1, -1), (1, -1), (1, 1), (-1, 1))])


def same_thing(p: Part) -> str:
    """What a piece is, for joining runs: its use label when unnamed, else its own name."""
    return (p.label or "") if p.generic else p.name


def merge_runs(parts: list[Part], z0: float, touch: float = 0.06, fill: float = 0.8) -> list[Part]:
    """Units of one kind built side by side (SketchUp aisles are often 1 m units end to end and back to back) become
    one run: one object, one mesh. Only when they line up (same angle), touch, and together fill a rectangle; an
    L-shape or a scattered group stays as separate pieces. Their boxes would otherwise overlap by a few cm and be
    flagged as collisions."""
    from shapely.ops import unary_union

    idx = [i for i, p in enumerate(parts) if p.kind in RUN_KINDS]
    polys = {i: _poly(parts[i].fp) for i in idx}
    parent = {i: i for i in idx}

    def find(i: int) -> int:
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    def angle(i: int) -> float:
        return parts[i].fp.rot % 90  # a unit turned 90° is still in line with its neighbours

    for a_i, a in enumerate(idx):
        for b in idx[a_i + 1:]:
            pa, pb = parts[a], parts[b]
            if pa.kind != pb.kind or same_thing(pa) != same_thing(pb):  # a run is of one thing: two wall bays, not a bay and a mirror
                continue
            d = abs(angle(a) - angle(b))
            if min(d, 90 - d) > 1.0:
                continue
            if polys[a].distance(polys[b]) <= touch:
                parent[find(a)] = find(b)

    groups: dict[int, list[int]] = {}
    for i in idx:
        groups.setdefault(find(i), []).append(i)

    out: list[Part] = [p for i, p in enumerate(parts) if i not in parent]
    for members in groups.values():
        if len(members) == 1:
            out.append(parts[members[0]])
            continue
        tris = np.concatenate([parts[i].tris for i in members])
        f = footprint(tris, z0)
        union = unary_union([polys[i] for i in members])
        ok = plausible(parts[members[0]].kind, f) and union.area >= fill * f.width * f.depth
        if not ok:
            out.extend(parts[i] for i in members)
            continue
        kind = parts[members[0]].kind
        names = {parts[i].name for i in members}
        gen = len(names) > 1 or all(parts[i].generic for i in members)
        base = names.pop() if len(names) == 1 else LABEL[kind]
        labels = {parts[i].label for i in members}
        out.append(Part(kind, f"{base} ×{len(members)}"[:60], tris, np.concatenate([parts[i].rgba for i in members]),
                        min(parts[i].confidence for i in members), f, generic=gen, label=labels.pop() if len(labels) == 1 else None,
                        srcs=[x for i in members for x in parts[i].srcs]))
    return out


def build(data: bytes, file_name: str) -> tuple[ImportResult, bytes]:
    fmt, root = load(data, file_name)
    total = root.triangle_count()
    if not total:
        raise ImportFailure(422, "No 3D geometry was found in this model.")
    if total > MAX_TRIANGLES:
        raise ImportFailure(413, f"The model has {total:,} triangles; the limit is {MAX_TRIANGLES:,}. Hide or purge detailed items (plants, products, people) in SketchUp and try again.")

    warnings: list[str] = []
    ignored = 0

    # Floor from everything except people / vehicles / ceilings.
    keep_t: list[np.ndarray] = []

    def gather(n: Node) -> None:
        nonlocal ignored
        k = classify(n.name, n.tag)
        if k in ("ignore", "drop"):
            ignored += 1
            return
        if len(n.tris):
            keep_t.append(n.tris)
        for ch in n.children:
            gather(ch)

    gather(root)
    if not keep_t:
        raise ImportFailure(422, "The model only contains people, vehicles or ceilings; no store geometry was found.")
    z0 = floor_level(np.concatenate(keep_t))

    parts: list[Part] = []
    backdrop_t: list[np.ndarray] = []
    backdrop_c: list[np.ndarray] = []
    section_t: list[np.ndarray] = []

    def to_backdrop(t: np.ndarray, c: np.ndarray, section: bool) -> None:
        if len(t):
            backdrop_t.append(t)
            backdrop_c.append(c)
            if section:
                section_t.append(t)

    def subtree(n: Node) -> tuple[np.ndarray, np.ndarray]:
        """All triangles below n, minus people / vehicles / ceilings."""
        ts, cs = [], []
        stack = [n]
        while stack:
            m = stack.pop()
            if m is not n and classify(m.name, m.tag) in ("ignore", "drop"):
                continue
            if len(m.tris):
                ts.append(m.tris)
                cs.append(m.rgba)
            stack.extend(m.children)
        if not ts:
            return np.zeros((0, 3, 3)), np.zeros((0, 4), np.uint8)
        return np.concatenate(ts), np.concatenate(cs)

    def named_below(n: Node) -> bool:
        return any(classify(m.name, m.tag) not in (None, "decor", "container") for m in n.walk() if m is not n)

    onto: set[int] = set()  # pieces of furniture with the things standing on them joined in (see stack_on_top)
    floating: list[tuple[np.ndarray, np.ndarray, Footprint, list[str]]] = []  # unnamed small things above the floor

    def place_floating() -> None:
        """Products and props modelled apart from the shelf or table they stand on (a row of bottles in another
        group): each joins the piece of furniture it sits within, so it moves with it. The rest is shell."""
        import shapely
        hosts = [(p, _poly(p.fp).buffer(0.05)) for p in parts if p.kind in RUN_KINDS]
        polys = np.array([poly for _, poly in hosts], dtype=object)
        floating_srcs = {id(t): s for t, _, _, s in floating}
        bases = np.array([p.fp.base for p, _ in hosts]); tops = np.array([p.fp.top for p, _ in hosts])
        extra: dict[int, list[tuple[np.ndarray, np.ndarray]]] = {}
        for t, c, f, _ in floating:
            ok = np.flatnonzero(shapely.contains_xy(polys, f.cx, f.cy) & (f.base >= bases - 0.05) & (f.top <= tops + 0.3)) if len(hosts) else []
            host = int(ok[0]) if len(ok) else None
            if host is None:
                to_backdrop(t, c, section=True)
            else:
                extra.setdefault(host, []).append((t, c))
                hosts[host][0].srcs.extend(floating_srcs[id(t)])
        for i, more in extra.items():
            p = hosts[i][0]
            p.tris = np.concatenate([p.tris, *(t for t, _ in more)])
            p.rgba = np.concatenate([p.rgba, *(c for _, c in more)])

    def stack_on_top(kids: list[Node]) -> list[Node]:
        """Unnamed things standing on an unnamed piece of furniture in the same group (a coffee machine on a counter,
        a stand on a table) join that piece: they move with it, and their names say what it is for."""
        if not 2 <= len(kids) <= 12:
            return kids
        from shapely.geometry import Point
        fp: dict[int, Footprint] = {}
        for ch in kids:
            t, _ = subtree(ch)
            if len(t):
                fp[id(ch)] = footprint(t, z0)
        hosts = [h for h in kids if id(h) in fp and classify(h.name, h.tag) is None and fixture_sized(fp[id(h)])]
        riders: dict[int, list[Node]] = {}
        for ch in kids:
            f = fp.get(id(ch))
            if f is None or f.base < 0.3 or classify(ch.name, ch.tag) is not None or any(ch is h for h in hosts):
                continue
            for h in hosts:
                g = fp[id(h)]
                if abs(f.base - g.top) <= 0.3 and _poly(g).buffer(0.1).contains(Point(f.cx, f.cy)):
                    riders.setdefault(id(h), []).append(ch)
                    break
        if not riders:
            return kids
        gone = {id(r) for rs in riders.values() for r in rs}
        out = []
        for ch in kids:
            if id(ch) in riders:
                m = Node(name=ch.name, tag=ch.tag, children=[ch, *riders[id(ch)]])
                onto.add(id(m))
                out.append(m)
            elif id(ch) not in gone:
                out.append(ch)
        return out

    escalators: list[Escalator] = []

    def find_escalators(n: Node) -> None:
        """A group named escalator: it, or else each part of it from the top down, the first that fits wins."""
        t, _ = subtree(n)
        e = escalator(t, footprint(t, z0), z0, known=True) if len(t) else None
        if e:
            escalators.append(e)
        else:
            for ch in n.children:
                find_escalators(ch)

    def visit(n: Node, inherited_tag: Optional[str], depth: int) -> None:
        tag = n.tag or inherited_tag
        k = classify(n.name, n.tag) if depth else None
        if k in ("ignore", "drop"):
            return
        if k == "decor":
            t, c = subtree(n)
            to_backdrop(t, c, section=False)
            return
        if k in ("wall", "shell"):
            if k == "shell" and ESCALATOR.search(words(n.name, n.tag)):
                find_escalators(n)
            t, c = subtree(n)
            to_backdrop(t, c, section=True)
            return
        if k == "container" and COLUMN_LAYER.search(words(n.name, n.tag)):
            # A "Columns" layer drawn as flat outlines on the floor (CAD linework, as in an OBJ exported from a DWG):
            # each closed outline is a column. Anything else in it is shell.
            t, c = subtree(n)
            rest = np.ones(len(t), bool)
            for piece in flat_pieces(t, z0):
                f = footprint(t[piece], z0)
                if drawn_on_floor(f):
                    parts.append(Part("pillar", "Column", t[piece], c[piece], 0.8, f, True))
                    rest[piece] = False
            if not rest.all():
                to_backdrop(t[rest], c[rest], section=True)
                return
        if k == "container":
            pass  # loose faces are shell; children visited below
        elif k is not None:
            t, c = subtree(n)
            if len(t):
                f = footprint(t, z0)
                if plausible(k, f):
                    parts.append(Part(k, clean_name(n.name, k), t, c, 0.9, f, generic(n.name), srcs=srcs_of(n)))
                    return
            # A container ("Fixtures", "Doors") or the wrong size: look inside.
        elif depth and (id(n) in onto or not named_below(n)):
            t, c = subtree(n)
            if len(t):
                f = footprint(t, z0)
                e = escalator(t, f, z0, known=any(ESCALATOR.search(m) for x in n.walk() for m in x.materials))
                if e:  # the body stays shell; its landing and run are added to the plan at the end
                    escalators.append(e)
                    to_backdrop(t, c, section=True)
                    return
                if fixture_sized(f) and hanging(t, z0):
                    to_backdrop(t, c, section=False)  # a chandelier: stays in the shell, and makes no walls
                    return
                if fixture_sized(f):
                    # Tag words can still name the kind ("Shelving" tag on an unnamed group).
                    tk = classify("", tag)
                    use = use_label(n, f)
                    kind = tk if tk in ("shelf", "gondola", "counter", "table", "fixture") else use[1] if use else "fixture"
                    # Named by the designer in SketchUp, or named here for its use: confident enough to drop "(check)".
                    # Neither: a guess from size alone. (A designer's name is kept; `use` then only sets the kind.)
                    sure = use is not None or not generic(n.name)
                    parts.append(Part(kind, clean_name(n.name, kind), t, c, 0.7 if sure else 0.45, f, generic(n.name), use[0] if use else None, srcs_of(n)))
                    return
                if not (n.children and too_big(f)):
                    if f.base >= 0.3 and not too_big(f):
                        floating.append((t, c, f, srcs_of(n)))  # off the floor: products on a shelf, maybe (see place_floating)
                    else:
                        to_backdrop(t, c, section=True)
                    return
                # Too big to be one piece of furniture: a collection (SketchUp nests whole layouts in unnamed
                # groups). Its loose faces are shell; its children are looked at one by one below.
        # Loose faces at this level are shell; children are visited on their own.
        to_backdrop(n.tris, n.rgba, section=True)
        for ch in stack_on_top(n.children):
            visit(ch, tag, depth + 1)

    visit(root, None, 0)
    place_floating()
    parts = merge_runs(parts, z0)
    number_generic(parts)
    if ignored:
        warnings.append(f"Left out {ignored} people, vehicle or ceiling group{'s' if ignored != 1 else ''}.")

    # ---- walls: cut the shell at 1 m and let the 2D mapping find them --------------------------------------------
    prims: list[Primitive] = []
    wall_h: Optional[float] = None
    if section_t:
        import trimesh

        st = np.concatenate(section_t)
        z = st[:, :, 2]
        st = st[(z.min(axis=1) <= z0 + SECTION_Z) & (z.max(axis=1) >= z0 + SECTION_Z)]
        if len(st):
            tops = st[:, :, 2].max(axis=1) - z0
            wall_h = float(np.median(tops)) if 2.0 <= float(np.median(tops)) <= 8.0 else None
            mesh = trimesh.Trimesh(vertices=st.reshape(-1, 3), faces=np.arange(len(st) * 3).reshape(-1, 3), process=False)
            segs = trimesh.intersections.mesh_plane(mesh, plane_normal=[0, 0, 1], plane_origin=[0, 0, z0 + SECTION_Z])
            flat = [((float(a[0]), float(-a[1])), (float(b[0]), float(-b[1]))) for a, b, *_ in np.asarray(segs)]
            for i, (a, b) in enumerate(merge_segments(flat)):
                prims.append(Primitive(id=f"s{i}", type="line", points=[a, b]))

    if prims:
        xs = [p for q in prims for p in (q.points[0][0], q.points[1][0])]
        ys = [p for q in prims for p in (q.points[0][1], q.points[1][1])]
        raw = RawPrimitives(source=Source(type="dxf", fileName=file_name), units=Units(name="m", metresPerUnit=1.0),
                            bounds=Bounds(minX=min(xs), minY=min(ys), maxX=max(xs), maxY=max(ys)), primitives=prims)
        mapped = map_primitives(raw, 1.0)
        # Only architecture comes from the cut: furniture is already a real part, and loose shell geometry
        # (counters drawn as raw faces, say) is better left to the review than guessed twice.
        objects = [o for o in mapped.floorPlan.objects if o.kind in ARCH]
        if wall_h:
            objects = [o.model_copy(update={"height": round(wall_h, 3)}) if o.kind in ("wall", "pillar") else o for o in objects]
        # A gap the trace calls a door, where the model has a named door / entrance / exit / window: keep the model's.
        named_openings = [p for p in parts if p.kind in ("door", "entrance", "exit", "window")]
        def covered(o: FloorPlanObject) -> bool:
            return any(math.hypot(o.x + mapped.origin.x - p.fp.cx, o.y + mapped.origin.y - p.fp.cy) < max(p.fp.width, o.width) / 2 + 0.3 for p in named_openings)
        objects = [o for o in objects if not (o.kind in ("door", "entrance", "exit", "window") and covered(o))]
        ox, oy = mapped.origin.x, mapped.origin.y
        width, depth = mapped.floorPlan.widthM, mapped.floorPlan.depthM
        warnings += [w for w in mapped.warnings if not re.search(r"scale|not recognised|drawing items|building outline", w, re.I)]
    else:
        objects, width, depth = [], 0.0, 0.0
        if parts:
            ox = min(p.fp.cx - p.fp.width / 2 for p in parts)
            oy = min(p.fp.cy - p.fp.width / 2 for p in parts)
        else:
            ox = oy = 0.0

    # ---- plan objects with their meshes -------------------------------------------------------------------------
    nodes: list[MeshNode] = []
    counts: dict[str, int] = {}
    for i, p in enumerate(parts):
        f = p.fp
        cx, cy = f.cx - ox, f.cy - oy
        oid = f"m3d-{i + 1}"
        r = math.radians(f.rot)
        cos, sin = math.cos(r), math.sin(r)
        pts = p.tris.reshape(-1, 3)
        dx, dy = pts[:, 0] - ox - cx, -pts[:, 1] - oy - cy
        local = np.c_[dx * cos + dy * sin, pts[:, 2] - z0, -dx * sin + dy * cos]
        outline = p.kind == "pillar" and drawn_on_floor(f)  # a column drawn flat on the floor: a full-height column
        height = (wall_h or 3.0) if outline else max(f.top, 0.05)
        if not outline:
            nodes.append(MeshNode(oid, local.reshape(-1, 3, 3), p.rgba))
        counts[p.kind] = counts.get(p.kind, 0) + 1
        objects.append(FloorPlanObject(
            id=oid, kind=p.kind, name=p.name, x=round(cx, 4), y=round(cy, 4), rotation=f.rot,
            width=round(f.width, 4), depth=round(f.depth, 4), height=round(height, 4),
            locked=p.kind in ARCH, permanent=p.kind in ARCH, confidence=p.confidence,
            mesh=None if outline else MeshRef(node=oid, width=round(f.width, 4), depth=round(f.depth, 4), height=round(height, 4))))

    # ---- backdrop (shell) in plan coordinates --------------------------------------------------------------------
    backdrop_tris = 0
    if backdrop_t:
        bt, bc = np.concatenate(backdrop_t), np.concatenate(backdrop_c)
        z = bt[:, :, 2] - z0
        nrm = np.cross(bt[:, 1] - bt[:, 0], bt[:, 2] - bt[:, 0])
        horiz = np.abs(nrm[:, 2]) > 0.9 * np.maximum(np.linalg.norm(nrm, axis=1), 1e-12)
        big = (np.ptp(bt[:, :, 0], axis=1) > 0.6) & (np.ptp(bt[:, :, 1], axis=1) > 0.6)
        ceiling = (z.min(axis=1) > CEILING_Z) & horiz & big
        upper = z.min(axis=1) > UPPER_Z
        keep = ~(ceiling | upper)
        if upper.any():
            warnings.append("Geometry more than 6 m above the floor (upper levels) is left out.")
        bt, bc = bt[keep], bc[keep]
        if len(bt):
            pts = bt.reshape(-1, 3)
            plan = np.c_[pts[:, 0] - ox, pts[:, 2] - z0, -pts[:, 1] - oy]
            nodes.insert(0, MeshNode("backdrop", plan.reshape(-1, 3, 3), bc, {"role": "backdrop"}))
            backdrop_tris = len(bt)

    # ---- plan size: walls, else everything ------------------------------------------------------------------------
    if objects:
        def corners(o: FloorPlanObject):
            r = math.radians(o.rotation)
            for sx, sy in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
                lx, ly = sx * o.width / 2, sy * o.depth / 2
                yield o.x + lx * math.cos(r) - ly * math.sin(r), o.y + lx * math.sin(r) + ly * math.cos(r)
        cs = [c for o in objects for c in corners(o)]
        minx, miny = min(c[0] for c in cs), min(c[1] for c in cs)
        if minx < -0.3 or miny < -0.3:  # furniture outside the traced walls: shift so nothing is off the plan
            sx, sy = max(0.0, -minx), max(0.0, -miny)
            objects = [o.model_copy(update={"x": o.x + sx, "y": o.y + sy}) for o in objects]
            for nd in nodes:
                if nd.name == "backdrop":
                    nd.tris = nd.tris + np.array([sx, 0, sy])
            ox, oy = ox - sx, oy - sy
            cs = [(x + sx, y + sy) for x, y in cs]
        width = max(width, max(c[0] for c in cs))
        depth = max(depth, max(c[1] for c in cs))

    # Where each object came from in the .skp, and where it stands now (for exporting changes back into the file).
    if fmt == "skp":
        by_id = {f"m3d-{i + 1}": p for i, p in enumerate(parts)}
        objects = [o.model_copy(update={"skpSource": SourceRef(paths=by_id[o.id].srcs, x=o.x, y=o.y, rotation=o.rotation, wx=by_id[o.id].fp.cx, wy=by_id[o.id].fp.cy)})
                   if o.id in by_id and by_id[o.id].srcs else o for o in objects]

    if not any(o.kind in ("entrance", "exit") for o in objects):
        objects, promoted = outer_doors_to_entrances(objects, width, depth)
        if promoted:
            warnings.append(f"Marked {promoted} door{'s' if promoted != 1 else ''} in the outer wall as the entrance (shoppers enter and leave there). Check in Design.")
    objects += escalator_objects(escalators, ox, oy)  # after the doors: an escalator is not the shop's own entrance
    if sum(o.kind == "wall" and o.source is None for o in objects) < 3:
        warnings.append("The model has few or no walls at 1 m above the floor, so the plan edge is the model's outer extent. Draw walls in Design if shoppers need them.")
    if not any(o.kind in ("entrance", "exit") for o in objects):
        warnings.append("No entrance or exit was found by name. Add one in Design so shoppers can enter.")
    label = FORMATS[fmt]
    summary = ", ".join(f"{v} {LABEL[k].lower()}{'s' if v != 1 else ''}" for k, v in sorted(counts.items()))
    result = ImportResult(
        scale=Scale(metresPerUnit=1.0, source="file-units", needsConfirmation=False, confidence=1.0, evidence=f"{label} model units"),
        origin=XY(x=ox, y=oy),
        floorPlan=ImportedPlan(widthM=width, depthM=depth, objects=objects, zones=[]),
        warnings=warnings,
        model=ModelInfo(format=fmt, triangles=total, backdropTriangles=backdrop_tris, floorLevel=z0,
                        summary=f"From {label}: {summary or 'no furniture recognised'}."),
    )
    glb = write_glb(nodes, extras={"retailTwin": result.model_dump(mode="json", by_alias=True)})
    return result, glb
