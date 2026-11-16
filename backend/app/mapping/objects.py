"""Columns (pillars) and merchandising fixtures (shelf, gondola, fixture)."""
import math
import re

from shapely.geometry import Point
from shapely.ops import unary_union

from app.models import Primitive

from .geom import Box, is_solid, local, min_box, shape, text_pos

PILLAR_LAYER = re.compile(r"COLUMN|PILLAR|^COL\b|^S-COL", re.I)
KIND_WORD = re.compile(r"SHELF|GONDOLA|FIXTURE", re.I)


def _kind_word(*names) -> str | None:
    for n in names:
        m = KIND_WORD.search(n or "")
        if m:
            return m.group(0).lower()
    return None


def find_objects(prims: list[Primitive], walls: list[Box], raster: bool) -> tuple[list[Box], set[str]]:
    wall_area = unary_union([w.poly for w in walls]) if walls else None
    texts = [t for t in prims if t.type == "text" and text_pos(t)]
    out, used = [], set()
    for p in prims:
        if p.type == "circle" and p.center and p.radius and 0.1 <= p.radius <= 0.6 and not raster:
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
        elif raster:
            continue  # decision 3: PNG maps walls and columns only
        elif fill_ratio >= 0.85 and (_kind_word(p.layer) or (0.2 <= b.w * b.d <= 10 and b.d >= 0.3)):
            label = next((t.text for t in texts if poly.contains(Point(text_pos(t)))), None)
            word = _kind_word(p.layer, label)
            b.conf = 0.9 if word else 0.6
            guess = _guess(b, walls)  # also turns a wall shelf to face the room
            b.kind = word or guess
        else:
            continue
        out.append(b)
        used.add(p.id)
    return out, used


def _guess(b: Box, walls: list[Box]) -> str:
    """Shallow and against a wall = shelf (turned to face the room); long = gondola; else fixture."""
    if b.d <= 0.6:
        for w in walls:
            if abs((w.rot - b.rot + 90) % 180 - 90) <= 10 and w.poly.distance(b.poly) <= 0.3:
                across = local(w, (b.cx, b.cy))[1]
                # unit vector from the shelf towards the wall, then rotation whose local -y points that way
                ux, uy = w.dir
                vx, vy = (uy, -ux) if across > 0 else (-uy, ux)
                b.rot = math.degrees(math.atan2(vx, -vy)) % 360
                return "shelf"
    return "gondola" if 1.8 <= b.w <= 4 else "fixture"
