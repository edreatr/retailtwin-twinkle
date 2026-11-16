"""Noise rules that need no scale: noise layers, duplicate outlines, scale bar, north arrow, label boxes."""
import re

from shapely.geometry import LineString, Point

from app.models import Primitive

from .geom import is_white, min_box, near, shape, text_pos

NOISE_LAYER = re.compile(r"DIM|TITLE|NORTH|LOGO|BORDER|FRAME|DEFPOINTS", re.I)


def _texts(prims: list[Primitive], pred) -> list[tuple[float, float]]:
    return [text_pos(t) for t in prims if t.type == "text" and text_pos(t) and pred((t.text or "").strip())]


def prefilter(prims: list[Primitive]) -> tuple[list[Primitive], list[Primitive]]:
    """Returns (kept primitives, dimensions usable as scale votes)."""
    dims = [p for p in prims if p.type == "dimension"]
    prims = [p for p in prims if p.type != "dimension" and not (p.layer and NOISE_LAYER.search(p.layer))]

    # Same outline drawn twice (fill pass + stroke pass): keep the filled one.
    seen, unique = set(), []
    for p in sorted(prims, key=lambda p: p.fill is None):
        key = (p.type, p.layer, tuple(sorted((round(x, 2), round(y, 2)) for x, y in p.points or [])), p.text, p.center)
        if p.points and key in seen:
            continue
        seen.add(key)
        unique.append(p)
    prims = unique

    zeros = [(text_pos(t), t.fontSize) for t in prims if t.type == "text" and text_pos(t) and (t.text or "").strip() == "0"]
    norths = _texts(prims, lambda s: s.upper() == "N")
    texts = [(t, Point(text_pos(t))) for t in prims if t.type == "text" and text_pos(t)]
    drop, bars = set(), []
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
            bars.append(poly.buffer(0.1 * box.w))
        # North arrow: a small non-rectangular shape next to an "N".
        elif len(p.points) <= 6 and fill_ratio < 0.85 and any(near(n, (poly.centroid.x, poly.centroid.y)) <= 2 * size for n in norths):
            drop.add(p.id)
        # Label box: a white box just tall enough for the text it holds (the text stays, for zone names).
        elif is_white(p.fill) and any(poly.contains(pt) and box.d <= 3 * (t.fontSize or box.d)
                                      for t, pt in texts if t.layer == p.layer or t.layer is None):
            drop.add(p.id)
    # The scale bar's paired "2 m" label is not a scale vote (Lead decision).
    dims = [d for d in dims if not (d.points and any(b.contains(LineString(d.points)) for b in bars))]
    return [p for p in prims if p.id not in drop], dims
