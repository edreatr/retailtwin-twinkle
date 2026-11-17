"""Shared helpers for the parsers: type sniffing, errors, colours, bounds, halo dedupe, dimension pairing."""
import math
import re
from typing import Optional

from app.models import Bounds, Primitive

MAX_BYTES = 25 * 1024 * 1024

METRES = {"mm": 0.001, "cm": 0.01, "m": 1.0, "in": 0.0254, "ft": 0.3048, "'": 0.3048, '"': 0.0254}
LABEL = re.compile(r"^\s*(\d+(?:[.,]\d+)?)\s*(mm|cm|m|ft|in|'|\")\s*$", re.I)


class ImportFailure(Exception):
    """A user-facing error. `detail` is shown as-is in the UI."""

    def __init__(self, status: int, detail: str):
        super().__init__(detail)
        self.status = status
        self.detail = detail


def sniff(data: bytes) -> str:
    """File type from content, not extension: 'dxf' | 'svg' | 'pdf' | 'png' (also JPEG)."""
    if not data.strip():
        raise ImportFailure(422, "The file is empty.")
    head = data[:4096]
    if b"%PDF-" in head[:1024]:
        return "pdf"
    if head.startswith(b"\x89PNG\r\n\x1a\n") or head.startswith(b"\xff\xd8\xff"):
        return "png"
    if head.startswith(b"AutoCAD Binary DXF"):
        return "dxf"
    text = head.decode("utf-8", "ignore").lstrip("﻿")
    if "<svg" in text.lower():
        return "svg"
    lines = [ln.strip() for ln in text.splitlines()[:8]]
    if lines[:2] == ["0", "SECTION"] or (len(lines) > 3 and lines[0] == "999" and "SECTION" in lines):
        return "dxf"
    raise ImportFailure(415, "This file type is not supported. Use DXF, SVG, PDF, PNG or JPG.")


def colour(rgb: Optional[tuple], alpha: float = 1.0) -> Optional[str]:
    """(r, g, b) in 0-1 → '#rrggbb' or 'rgba(...)'; None when absent or fully transparent."""
    if rgb is None or alpha <= 0:
        return None
    r, g, b = (max(0, min(255, round(c * 255))) for c in rgb)
    return f"#{r:02x}{g:02x}{b:02x}" if alpha >= 1 else f"rgba({r},{g},{b},{alpha:.3g})"


def is_white(c: Optional[str]) -> bool:
    return c in ("#ffffff", "#fefefe")


def pts_of(p: Primitive) -> list:
    if p.points:
        return list(p.points)
    if p.center is not None and p.radius is not None:
        (x, y), r = p.center, p.radius
        return [(x - r, y - r), (x + r, y + r)]
    return []


def bounds_of(prims: list[Primitive]) -> Bounds:
    pts = [q for p in prims for q in pts_of(p)]
    if not pts:
        return Bounds(minX=0, minY=0, maxX=0, maxY=0)
    xs, ys = zip(*pts)
    return Bounds(minX=min(xs), minY=min(ys), maxX=max(xs), maxY=max(ys))


def drop_page_background(prims: list[Primitive], page_w: float, page_h: float) -> list[Primitive]:
    """Drop white filled shapes that cover >= 95% of the page."""

    def is_bg(p: Primitive) -> bool:
        if p.type != "polygon" or not is_white(p.fill) or p.stroke:
            return False
        b = bounds_of([p])
        return (b.maxX - b.minX) * (b.maxY - b.minY) >= 0.95 * page_w * page_h

    return [p for p in prims if not is_bg(p)]


def dedupe_text(prims: list[Primitive]) -> list[Primitive]:
    """Halo text is drawn twice at the same spot; keep the first."""
    seen, out = set(), []
    for p in prims:
        if p.type == "text" and p.points:
            key = (p.text, round(p.points[0][0], 1), round(p.points[0][1], 1))
            if key in seen:
                continue
            seen.add(key)
        out.append(p)
    return out


def label_metres(text: Optional[str]) -> Optional[float]:
    m = LABEL.match(text or "")
    return float(m.group(1).replace(",", ".")) * METRES[m.group(2).lower()] if m else None


def _segments(prims: list[Primitive]):
    for p in prims:
        if p.type in ("line", "polyline", "polygon") and p.stroke and p.points and len(p.points) > 1:
            pts = list(p.points) + ([p.points[0]] if p.closed else [])
            yield from zip(pts, pts[1:])


def pair_dimensions(prims: list[Primitive]) -> list[Primitive]:
    """A length label ("12.21 m") next to a parallel stroke segment becomes a 'dimension' primitive.

    The segment must be parallel to the text (±5°), contain the label centre in its span and lie
    within 3× the font size. The nearest wins. `points` = segment ends, `measurementM` = label in metres.
    """
    segs = list(_segments(prims))
    out = []
    for p in prims:
        metres = label_metres(p.text) if p.type == "text" else None
        if metres is None or not p.points:
            out.append(p)
            continue
        cx, cy = p.points[0]
        a = math.radians(p.angle or 0)
        reach = 3 * (p.fontSize or 0) or math.inf
        best = None
        for (x1, y1), (x2, y2) in segs:
            dx, dy = x2 - x1, y2 - y1
            length = math.hypot(dx, dy)
            if length == 0 or abs(math.sin(math.atan2(dy, dx) - a)) > math.sin(math.radians(5)):
                continue
            t = ((cx - x1) * dx + (cy - y1) * dy) / length**2
            dist = abs((cx - x1) * dy - (cy - y1) * dx) / length
            if 0 <= t <= 1 and dist <= reach and (best is None or dist < best[0]):
                best = (dist, [(x1, y1), (x2, y2)])
        if best is None:
            out.append(p)
        else:
            out.append(p.model_copy(update={"type": "dimension", "points": best[1], "measurementM": metres}))
    return out


def text_centre(x: float, y: float, angle_deg: float, size: float, text: str, anchor: str) -> tuple:
    """Move a start/end-anchored baseline point to the estimated middle of the text."""
    shift = {"start": 0.5, "end": -0.5}.get(anchor, 0.0) * 0.55 * size * len(text)
    a = math.radians(angle_deg)
    return (x + shift * math.cos(a), y + shift * math.sin(a))


def finish(prims: list[Primitive], pair_labels: bool = True) -> list[Primitive]:
    """Dedupe halo text, pair dimension labels and number the ids."""
    prims = dedupe_text(prims)
    if pair_labels:
        prims = pair_dimensions(prims)
    return [p.model_copy(update={"id": f"p{i}"}) for i, p in enumerate(prims, 1)]


def _length(p: Primitive) -> float:
    if p.type == "circle" and p.radius:
        return 2 * math.pi * p.radius
    pts = p.points or []
    return sum(math.dist(a, b) for a, b in zip(pts, pts[1:]))


def drop_outliers(prims: list[Primitive], cell: float, reach: int = 2) -> tuple[list[Primitive], int]:
    """Drop items far from the main drawing (a stray marker or a block left beside the plan).

    Items are rasterised onto `cell`-sized squares (1 m); squares up to `reach` cells apart join one group
    (union-find). If one group holds >= 80% of the line length, it is kept with anything inside its box;
    the rest is dropped. Returns (kept, number dropped).
    """
    cells_of, parent = [], {}

    def find(c):
        while parent[c] != c:
            parent[c] = parent[parent[c]]
            c = parent[c]
        return c

    for p in prims:
        pts, cs = pts_of(p), set()
        for (x1, y1), (x2, y2) in zip(pts, pts[1:] or pts):
            n = max(1, math.ceil(2 * math.dist((x1, y1), (x2, y2)) / cell))
            cs.update((math.floor((x1 + (x2 - x1) * i / n) / cell), math.floor((y1 + (y2 - y1) * i / n) / cell))
                      for i in range(n + 1))
        cells_of.append(cs)
        for c in cs:
            parent.setdefault(c, c)
    for c in list(parent):
        for di in range(-reach, reach + 1):
            for dj in range(-reach, reach + 1):
                n = (c[0] + di, c[1] + dj)
                if n in parent:
                    parent[find(n)] = find(c)
    if len({find(c) for c in parent}) < 2:
        return prims, 0
    weight, group = {}, [find(next(iter(cs))) if cs else None for cs in cells_of]
    for p, g in zip(prims, group):
        weight[g] = weight.get(g, 0) + _length(p)
    main = max(weight, key=weight.get)
    if weight[main] < 0.8 * sum(weight.values()):
        return prims, 0
    box = bounds_of([p for p, g in zip(prims, group) if g == main])

    def inside(p):
        b = bounds_of([p])
        return b.minX >= box.minX and b.maxX <= box.maxX and b.minY >= box.minY and b.maxY <= box.maxY

    kept = [p for p, g in zip(prims, group) if g == main or (g is not None and inside(p))]
    return kept, len(prims) - len(kept)
