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
# A label naming a row ("CHECKOUTS", "Gondola aisles 1-6") this close to the row's nearest fixture names the row: every
# fixture of the same size and turn joined to it by gaps under ROW_LINK.
ROW_GAP, ROW_LINK, ROW_SIZE = 2.0, 2.5, 0.15
# A counter where shoppers pay: named "Checkout counter", which the app makes its checkout (required to simulate).
TILL = re.compile(r"CHECK\s*-?\s*OUTS?|CASHIERS?|CASH\s*-?\s*(DESK|WRAP|COUNTER|POINT|REGISTER)S?|\bPOS\b|POINT\s+OF\s+SALE|\bTILLS?\b|\bKASIR\b", re.I)
# The size of a fixture whose type is not named: deep enough to stand (0.3 m) and at most 3 m across (rooms are deeper).
FIXTURE_DEPTH = (0.3, 3.0)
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
        elif fill_ratio >= 0.85 and (_kind_word(p.layer) or (b.w * b.d >= 0.2 and FIXTURE_DEPTH[0] <= b.d <= FIXTURE_DEPTH[1])):
            # Label: text inside it, else the nearest text just outside it (PDF tags such as "G-01").
            near = [(poly.distance(Point(text_pos(t))), t) for t in texts]
            near = [(d, t) for d, t in near if d <= LABEL_GAP]
            label = min(near, key=lambda n: n[0])[1].text if near else None
            word = _kind_word(p.layer, label)
            guess = _guess(b, walls, p.id in inset)  # also turns a wall shelf to face the room
            b.kind, b.conf = (word, 0.9) if word else (guess, GUESSED)
            if word == "counter" and TILL.search(f"{p.layer or ''} {label or ''}"):
                b.name = "Checkout counter"
        else:
            continue
        out.append(b)
        used.add(p.id)
    _row_labels(out, texts)
    return out, used


def _row_labels(boxes: list[Box], texts: list[Primitive]) -> None:
    """A label that names a kind but stands apart from any fixture ("CHECKOUTS" above the tills, "Produce tables")
    names the row it heads: the nearest fixture whose type was only guessed, within ROW_GAP, and every fixture of the
    same size and turn joined to it by gaps under ROW_LINK."""
    guessed = [b for b in boxes if b.kind != "pillar" and b.conf == GUESSED]
    for t in texts:
        word = _kind_word(t.text)
        if not word:
            continue
        at = Point(text_pos(t))
        if any(b.poly.distance(at) <= LABEL_GAP for b in boxes if b.kind != "pillar"):
            continue  # it names the fixture it is on
        near = [(b.poly.distance(at), b) for b in guessed]
        near = [n for n in near if n[0] <= ROW_GAP]
        if not near:
            continue
        row, todo = [], [min(near, key=lambda n: n[0])[1]]
        first = todo[0]
        turn = 90 if abs(first.w - first.d) <= ROW_SIZE * first.w else 180  # a square reads as turned 0 or 90 degrees
        same = lambda b: (abs(b.w - first.w) <= ROW_SIZE * first.w and abs(b.d - first.d) <= ROW_SIZE * first.d  # noqa: E731
                          and abs((b.rot - first.rot + turn / 2) % turn - turn / 2) <= 5)
        while todo:
            b = todo.pop()
            if any(b is r for r in row):
                continue
            row.append(b)
            todo += [o for o in guessed if same(o) and not any(o is r for r in row) and o.poly.distance(b.poly) <= ROW_LINK]
        for b in row:
            b.kind, b.conf = word, 0.8
            if word == "counter" and TILL.search(t.text or ""):
                b.name = "Checkout counter"


def _guess(b: Box, walls: list[Box], inset: bool) -> str:
    """Shallow (or at least 6 m long and up to 1 m deep) and against a wall = shelf (turned to face the room); an inset top = counter;
    deep (>= 1 m) = table; 1.8-4 m long = gondola; else fixture."""
    if b.d <= 0.6 or (b.d <= 1.0 and b.w >= 6.0):  # a long run (6 m or more) along a wall is a deep wall shelf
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
