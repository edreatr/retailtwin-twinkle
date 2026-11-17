"""Columns (pillars) and merchandising fixtures (shelf, gondola, fixture, table, counter)."""
import math
import re

from shapely.geometry import Point
from shapely.ops import unary_union

from app.models import Primitive

from .geom import Box, is_solid, local, min_box, shape, text_pos

PILLAR_LAYER = re.compile(r"COLUMN|PILLAR|^COL\b|^S-COL", re.I)
# What a layer name or a label says a fixture is, checked in this order ("DISPLAY_TABLE" is a table).
KINDS = [("table", re.compile(r"TABLE|^DT-?\d", re.I)),
         ("counter", re.compile(r"COUNTER|CHECKOUT|CASH|\bPOS\b|\bTILL\b", re.I)),
         ("shelf", re.compile(r"SHEL|^WS-?\d", re.I)),
         ("gondola", re.compile(r"GONDOLA|^G-?\d", re.I)),
         ("fixture", re.compile(r"FIXTURE", re.I))]
LABEL_GAP = 0.5  # a tag this close to a fixture (e.g. "G-01" just outside it) names it
GUESSED = 0.55  # type guessed from size or shape: shown as "(check)"


def _kind_word(*names) -> str | None:
    for n in names:
        for kind, rx in KINDS:
            if rx.search((n or "").strip()):
                return kind
    return None


def find_objects(prims: list[Primitive], walls: list[Box], inset: set[str]) -> tuple[list[Box], set[str]]:
    """`inset`: ids of outlines with a second outline drawn inside them (see noise.nested)."""
    wall_area = unary_union([w.poly for w in walls]) if walls else None
    texts = [t for t in prims if t.type == "text" and text_pos(t) and (t.text or "").strip()]
    out, used = [], set()
    for p in prims:
        raster = p.layer == "RASTER"
        if p.type == "circle" and p.center and p.radius and 0.1 <= p.radius <= 0.6:
            r = p.radius
            out.append(Box(p.center[0], p.center[1], 2 * r, 2 * r, 0, kind="pillar",
                           conf=0.9 if PILLAR_LAYER.search(p.layer or "") else 0.8 if is_solid(p.fill) else 0.6, src=p.id))
            used.add(p.id)
            continue
        poly = shape(p)
        if poly is None or (wall_area is not None and poly.intersection(wall_area).area > 0.5 * poly.area):
            continue
        b, fill_ratio = min_box(poly, src=p.id)
        squareish = b.d > 0 and b.w / b.d <= 1.3 and 0.2 <= b.w <= 1.0
        # A named layer decides; only unlayered or traced shapes are guessed to be pillars.
        guessable = p.layer in (None, "RASTER")
        if PILLAR_LAYER.search(p.layer or "") or (guessable and squareish and fill_ratio >= (0.7 if raster else 0.85)):
            b.kind = "pillar"
            b.conf = 0.9 if PILLAR_LAYER.search(p.layer or "") else 0.6 if raster else 0.8 if is_solid(p.fill) else 0.6
            if squareish:
                b.w = b.d = (b.w + b.d) / 2
                b.rot %= 90
        elif fill_ratio >= 0.85 and (_kind_word(p.layer) or (0.2 <= b.w * b.d <= 10 and b.d >= 0.3)):
            # Label: text inside it, else the nearest text just outside it (PDF tags such as "G-01").
            near = [(poly.distance(Point(text_pos(t))), t) for t in texts]
            near = [(d, t) for d, t in near if d <= LABEL_GAP]
            label = min(near, key=lambda n: n[0])[1].text if near else None
            word = _kind_word(p.layer, label)
            guess = _guess(b, walls, p.id in inset)  # also turns a wall shelf to face the room
            b.kind, b.conf = (word, 0.9) if word else (guess, GUESSED)
        else:
            continue
        out.append(b)
        used.add(p.id)
    return out, used


def _guess(b: Box, walls: list[Box], inset: bool) -> str:
    """Shallow and against a wall = shelf (turned to face the room); an inset top = counter;
    deep (>= 1 m) = table; 1.8-4 m long = gondola; else fixture."""
    if b.d <= 0.6:
        for w in walls:
            if abs((w.rot - b.rot + 90) % 180 - 90) <= 10 and w.poly.distance(b.poly) <= 0.3:
                across = local(w, (b.cx, b.cy))[1]
                # unit vector from the shelf towards the wall, then rotation whose local -y points that way
                ux, uy = w.dir
                vx, vy = (uy, -ux) if across > 0 else (-uy, ux)
                b.rot = math.degrees(math.atan2(vx, -vy)) % 360
                return "shelf"
    if inset:
        return "counter"
    if b.d >= 1.0:
        return "table"
    return "gondola" if 1.8 <= b.w <= 4 else "fixture"
