"""Noise rules that need no scale: noise layers, duplicate outlines, scale bar, north arrow, label boxes."""
import re
from typing import Optional

import cv2
import numpy as np
from shapely import STRtree
from shapely.geometry import Point

from app.models import Primitive

from .geom import is_white, min_box, near, shape, text_pos

NOISE_LAYER = re.compile(r"DIM|TITLE|NORTH|LOGO|BORDER|FRAME|DEFPOINTS", re.I)
NOTE_LAYER = re.compile(r"ANNO|^NOTES?$|^TEXT$", re.I)  # its text labels things; its line work is noise


def prefilter(prims: list[Primitive]) -> list[Primitive]:
    """Drops noise. Scale evidence (dimensions, scale bars, notes) is read from the raw primitives by scale.py."""
    prims = [p for p in prims if p.type != "dimension" and not (p.layer and NOISE_LAYER.search(p.layer))
             and not (p.type != "text" and p.layer and NOTE_LAYER.search(p.layer))]

    # Same outline drawn twice (fill pass + stroke pass, polygon or closed polyline): keep the filled one.
    seen, unique = set(), []
    for p in sorted(prims, key=lambda p: p.fill is None):
        kind = "closed" if shape(p) is not None else p.type
        key = (kind, p.layer, tuple(sorted({(round(x, 2), round(y, 2)) for x, y in p.points or []})), p.text, p.center)
        if p.points and key in seen:
            continue
        seen.add(key)
        unique.append(p)
    prims = unique

    zeros = [(text_pos(t), t.fontSize) for t in prims if t.type == "text" and text_pos(t) and (t.text or "").strip() == "0"]
    norths = [(text_pos(t), t.fontSize or 0) for t in prims if t.type == "text" and text_pos(t) and (t.text or "").strip().upper() == "N"]
    texts = [(t, Point(text_pos(t))) for t in prims if t.type == "text" and text_pos(t)]
    drop = set()
    for p in prims:
        poly = shape(p)
        if poly is None:
            continue
        box, fill_ratio = min_box(poly)
        size = max(box.w, box.d)
        # Scale bar: a long thin bar with a "0" label at one end.
        if fill_ratio >= 0.85 and box.d > 0 and box.w / box.d > 8 and any(
                min(near(z, e) for e in box.ends) <= (2 * fs if fs else 0.1 * box.w) for z, fs in zeros):
            drop.add(p.id)
        # North arrow: a small non-rectangular shape next to an "N".
        elif len(p.points) <= 6 and fill_ratio < 0.85 and any(
                near(n, (poly.centroid.x, poly.centroid.y)) <= 2 * size and (not fs or size <= 5 * fs) for n, fs in norths):
            drop.add(p.id)
        # Label box: a white box just tall enough for the text it holds (the text stays, for zone names).
        elif is_white(p.fill) and any(poly.contains(pt) and box.d <= 3 * (t.fontSize or box.d)
                                      for t, pt in texts if t.layer == p.layer or t.layer is None):
            drop.add(p.id)
    return [p for p in prims if p.id not in drop]


def main_extent(prims: list[Primitive]) -> Optional[tuple[float, float, float, float]]:
    """Bounds of the main drawing, without the sheet frame and the title block drawn onto it. Line work closer than about
    1% of the drawing's size forms one group (drawn on a coarse grid); a group whose box encloses another group's box of
    at least 15% of its area is a frame and is dropped together with everything attached to it."""
    items = [(p, pts) for p in prims if p.type not in ("text", "dimension") and (pts := _pts(p)) is not None]
    if not items:
        return None
    allp = np.concatenate([pts for _, pts in items])
    lo, hi = allp.min(axis=0), allp.max(axis=0)
    cell = 0.01 * float(np.hypot(*(hi - lo))) or 1.0
    w, h = ((hi - lo) / cell).astype(int) + 3
    grid = np.zeros((h, w), np.uint8)
    cells = [np.round((pts - lo) / cell + 1).astype(np.int32) for _, pts in items]
    cv2.polylines(grid, [c.reshape(-1, 1, 2) for c in cells], False, 1, 1)
    _, label = cv2.connectedComponents(grid, connectivity=8)
    boxes: dict[int, list] = {}
    for (_, pts), c in zip(items, cells):
        k = int(label[c[0][1], c[0][0]])
        b = boxes.setdefault(k, [*pts.min(axis=0), *pts.max(axis=0)])
        b[:] = [*np.minimum(b[:2], pts.min(axis=0)), *np.maximum(b[2:], pts.max(axis=0))]
    bs = list(boxes.values())
    area = lambda b: (b[2] - b[0]) * (b[3] - b[1])
    inside = lambda a, b: a is not b and b[0] <= a[0] and b[1] <= a[1] and a[2] <= b[2] and a[3] <= b[3]
    keep = [b for b in bs if not any(inside(o, b) and area(o) >= 0.15 * area(b) for o in bs)] or bs
    return tuple(float(v) for v in (min(b[0] for b in keep), min(b[1] for b in keep),
                                    max(b[2] for b in keep), max(b[3] for b in keep)))


def _pts(p: Primitive) -> Optional[np.ndarray]:
    if p.center is not None and p.radius:
        a = np.linspace(0, 2 * np.pi, 9)
        return np.column_stack([p.center[0] + p.radius * np.cos(a), p.center[1] + p.radius * np.sin(a)])
    if not p.points:
        return None
    pts = list(p.points) + ([p.points[0]] if p.closed or p.type == "polygon" else [])
    return np.asarray(pts, dtype=float)


def nested(prims: list[Primitive]) -> tuple[set[str], set[str]]:
    """F6: an unfilled (or same-filled) outline drawn inside a bigger one on the same layer, covering at least half
    of it (a counter top, a double outline), counts once and marks the outer one as having an inset. A traced fill
    covering >= 85% of a traced outline is the same object. A filled area inside an outline (a zone) is kept.
    Returns (inner ids to skip, outer ids that have an inset)."""
    shapes = sorted(((p, s) for p in prims if (s := shape(p)) is not None), key=lambda ps: -ps[1].area)
    tree = STRtree([s for _, s in shapes])
    inner, inset = set(), set()
    for p, s in shapes:
        outers = [shapes[j] for j in tree.query(s, predicate="within")]
        outers = [(q, o) for q, o in outers if q is not p and q.layer == p.layer and q.id not in inner and s.area < o.area]
        if not outers:
            continue
        q, outer = min(outers, key=lambda qo: qo[1].area)  # the immediate parent
        if p.layer == "RASTER" and q.stroke and not p.stroke and p.fill and s.area >= 0.85 * outer.area:
            inner.add(p.id)  # fill and outline of one traced fixture
        elif p.fill in (None, q.fill) and s.area >= 0.5 * outer.area:
            inner.add(p.id)
            inset.add(q.id)
    return inner, inset
