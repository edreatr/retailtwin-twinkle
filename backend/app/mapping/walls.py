"""Walls: wall layers, filled bands, and (only when neither exists) double lines or thick strokes."""
import math
import re
from collections import Counter

from shapely import STRtree
from shapely.geometry import LineString, Polygon, box as rect
from shapely.ops import unary_union

from app.models import Primitive

from .geom import Box, box_from_rect, colour, is_pastel, is_saturated, is_solid, is_tint, local, min_box, segments, shape

WALL_LAYER = re.compile(r"WALL(?![-_ ]?SHEL)|^RASTER$", re.I)  # WALL, WALLS, A-WALL; never WALL_SHELF
LINE_WALL_M = 0.2  # thickness given to a wall drawn as a single line with no width


def _cluster(vals: list[tuple[float, float]], tol: float) -> list[float]:
    """Group nearby coordinates; each group snaps to its best-supported value (longest edges)."""
    groups: list[list[tuple[float, float]]] = []
    for v in sorted(vals):
        if groups and v[0] - groups[-1][-1][0] <= tol:
            groups[-1].append(v)
        else:
            groups.append([v])
    return [max(g, key=lambda v: v[1])[0] for g in groups]


def _grid_pieces(poly: Polygon, min_edge: float, tol: float, snap: float = 0) -> list[Box] | None:
    """Split an axis-aligned L/U/ring shape into boxes: runs per row, then equal runs are stacked.
    Edges shorter than min_edge (raster stair-steps) are ignored. None if a long edge is not axis-aligned."""
    xs, ys = [], []
    for ring in [poly.exterior, *poly.interiors]:
        c = list(ring.coords)
        for (x0, y0), (x1, y1) in zip(c, c[1:]):
            dx, dy, L = abs(x1 - x0), abs(y1 - y0), math.hypot(x1 - x0, y1 - y0)
            if L < min_edge or L == 0:
                continue
            if dx <= max(0.035 * L, snap):  # within ~2 degrees of vertical, or a jog under snap
                xs.append(((x0 + x1) / 2, L))
            elif dy <= max(0.035 * L, snap):
                ys.append(((y0 + y1) / 2, L))
            else:
                return None
    xs, ys = _cluster(xs, tol), _cluster(ys, tol)
    fat = poly.buffer(tol)  # cells snapped to the grid may sit a hair outside
    open_runs: dict[tuple[float, float], list[float]] = {}
    done: list[tuple[float, float, float, float]] = []
    for y0, y1 in zip(ys, ys[1:]):
        runs, start = [], None
        for x0, x1 in zip(xs, xs[1:]):
            inside = fat.contains(rect(x0, y0, x1, y1).centroid)
            if inside and start is None:
                start = x0
            if not inside and start is not None:
                runs.append((start, x0))
                start = None
        if start is not None:
            runs.append((start, xs[-1]))
        for k in list(open_runs):
            if k not in runs:
                y_from, y_to = open_runs.pop(k)
                done.append((k[0], y_from, k[1], y_to))
        for r in runs:
            open_runs.setdefault(r, [y0, y1])[1] = y1
    done += [(k[0], v[0], k[1], v[1]) for k, v in open_runs.items()]
    return [box_from_rect(rect(*b)) for b in done]


def pieces(poly: Polygon, raster: bool = False) -> tuple[list[Box], float]:
    """Boxes for a wall shape, plus a confidence penalty when the shape had to be approximated."""
    b, fill_ratio = min_box(poly)
    if fill_ratio >= 0.85:
        return [b], 0.0
    t = 2 * poly.area / poly.length  # mean thickness of a thin shape
    grid = _grid_pieces(poly, 0.5 * t, 0.3 * t, 0.1 * t) if raster else _grid_pieces(poly, 0, 0.01)
    return (grid, 0.0) if grid else ([b], -0.3)


def is_band(b: Box) -> bool:
    return 0.05 <= b.d <= 0.6 and b.w >= 3 * b.d


def find_walls(prims: list[Primitive]) -> tuple[list[Box], list[Box], list[Box], set[str]]:
    """Returns (walls, window candidates, gap-filling opening candidates, used primitive ids)."""
    cands: list[Box] = []
    for p in prims:
        poly = shape(p)
        if poly is None:
            continue
        on_layer = bool(p.layer and WALL_LAYER.search(p.layer))
        ink = p.fill or p.stroke  # a stroke-only outline (PDF/SVG) is drawn in its stroke colour
        if not on_layer and (p.layer or not is_solid(ink)):
            continue  # when the drawing names its layers, only wall layers make walls
        raster = p.layer == "RASTER"
        if raster and (p.stroke or is_pastel(p.fill) or is_tint(p.fill)):
            continue  # traced hollow outline (a fixture) or tinted area (a zone)
        bs, penalty = pieces(poly, raster)
        if raster and penalty:
            continue  # a traced blob that is not axis-aligned bands (arcs, arrows, text) is not a wall
            # shortcut: a traced wall ring with a long angled run is dropped too; upgrade when angled raster plans appear.
        if raster or not on_layer:
            bs = [b for b in bs if is_band(b)] if raster else (bs if all(is_band(b) for b in bs) else [])
        base = 0.7 if raster else 0.9 if on_layer else 0.75
        for b in bs:
            if b.d >= 0.03:
                b.conf, b.fill, b.layer, b.src = base + penalty, ink, p.layer, p.id
                cands.append(b)
    lines = _line_walls(prims, band_length=sum(b.w for b in cands))
    cands += lines or ([] if cands else _pair_walls(prims))

    # Most common band fill (by length) is "the wall colour".
    by_fill = Counter()
    for b in cands:
        by_fill[b.fill] += b.w
    dominant = by_fill.most_common(1)[0][0] if by_fill else None
    for b in cands:
        if b.fill == dominant and b.conf == 0.75:
            b.conf += 0.05

    walls, windows, gap_fill, union = [], [], [], None
    for b in sorted(cands, key=lambda b: -b.w * b.d):
        layered = bool(b.layer and WALL_LAYER.search(b.layer))
        # A differently-coloured strip drawn over or along a wall (within its own depth): glazing.
        glazing = not layered and b.fill != dominant
        if union is not None and glazing and b.poly.intersection(union.buffer(b.d)).area >= 0.85 * b.poly.area:
            windows.append(b)
            continue
        # A traced glazing line (saturated colour) in line with a wall, often in a gap of the traced wall: a window.
        host = next((w for w in walls if b.layer == "RASTER" and is_saturated(b.fill) and _parallel(w, b)
                     and abs(local(w, (b.cx, b.cy))[1]) <= w.d / 2 + b.d), None)
        if host:
            windows.append(b)
            # the wall runs on through the window, at the host wall's depth
            along = local(host, (b.cx, b.cy))[0]
            ux, uy = host.dir
            b = Box(host.cx + along * ux, host.cy + along * uy, b.w, host.d, host.rot, conf=host.conf,
                    fill=host.fill, layer=host.layer)
        if union is not None and b.poly.intersection(union).area >= 0.85 * b.poly.area:
            continue  # duplicate of a wall already kept
        walls.append(b)
        union = b.poly if union is None else union.union(b.poly)
    # Differently-filled bands that plug a gap between two collinear walls are openings, not walls.
    for b in [w for w in walls if w.fill != dominant and not (w.layer and WALL_LAYER.search(w.layer))]:
        touching = [w for w in walls if w is not b and _collinear(w, b) and w.poly.distance(b.poly) < 0.02]
        if len(touching) >= 2:
            walls.remove(b)
            gap_fill.append(b)
    walls = _main_cluster(walls)
    used = {b.src for b in walls + windows + gap_fill if b.src}
    used |= {p.id for p in prims if p.layer and WALL_LAYER.search(p.layer) and segments(p)}  # wall line work
    return walls, windows, gap_fill, used


def _parallel(a: Box, b: Box, tol: float = 2) -> bool:
    return abs((a.rot - b.rot + 90) % 180 - 90) <= tol


def _collinear(a: Box, b: Box) -> bool:
    return _parallel(a, b) and abs(local(a, (b.cx, b.cy))[1]) <= 0.1


def _main_cluster(walls: list[Box]) -> list[Box]:
    """Drop small wall groups lying outside the main group's extent (title text, logos, a stray bar)."""
    if not walls:
        return walls
    groups = unary_union([w.poly.buffer(0.05) for w in walls])
    groups = list(getattr(groups, "geoms", [groups]))
    length = [sum(w.w for w in walls if g.intersects(w.poly)) for g in groups]
    main = groups[length.index(max(length))]
    area = main.envelope.buffer(0.5)
    keep = []
    for g, L in zip(groups, length):
        if g is main or L >= 0.25 * max(length) or area.contains(g):
            mine = [w for w in walls if g.intersects(w.poly)]
            if len(mine) == 1 and len(walls) > 1:
                w = mine[0]
                # An unnamed lone band hugging a parallel wall is a wall shelf: leave it to the fixture rules.
                if w.layer in (None, "RASTER") and any(
                        o is not w and _parallel(o, w) and o.poly.distance(w.poly) <= 0.3 for o in walls):
                    continue
                w.conf -= 0.1  # isolated wall
            keep += mine
    return keep


def _line_walls(prims: list[Primitive], band_length: float = 0) -> list[Box]:
    """Walls drawn as single lines: a thick stroke (0.07-0.6 m), or any line on a wall layer (assumed 0.2 m).
    band_length: how much wall the filled shapes already gave (an outline only stands in when walls are scarce)."""
    out = []
    for p in prims:
        on_layer = bool(p.layer and WALL_LAYER.search(p.layer))
        if p.layer and not on_layer:
            continue
        thick = p.strokeWidth and 0.07 <= p.strokeWidth <= 0.6
        if thick or on_layer:
            out += [_seg_box(s, p.strokeWidth if thick else LINE_WALL_M, 0.9 if on_layer else 0.6, p)
                    for s in segments(p) if s.length >= 0.5]
    # A building outline drawn as one unfilled closed shape with a thick stroke (an SVG/PDF <polygon fill="none">
    # round most of the drawing, in dark ink): its edges are wall lines, but only when the drawing gives little wall
    # otherwise. Small outlines (windows, fixtures), filled shapes (zones), coloured outlines (a red lease line) and an
    # outline traced round walls the drawing already draws are never read this way.
    pts = [xy for p in prims for xy in (p.points or [])]
    xs, ys = [x for x, _ in pts], [y for _, y in pts]
    drawing = (max(xs) - min(xs)) * (max(ys) - min(ys)) if pts else 0
    found = band_length + sum(b.w for b in out)
    for p in prims:
        thick = p.strokeWidth and 0.07 <= p.strokeWidth <= 0.6
        if p.layer or not thick or colour(p.fill) is not None or is_saturated(p.stroke) or segments(p):
            continue
        poly = shape(p)
        if poly is None or poly.area < 0.25 * drawing or found >= 0.5 * poly.length:
            continue
        ring = list(poly.exterior.coords)
        out += [_seg_box(LineString([a, b]), p.strokeWidth, 0.6, p) for a, b in zip(ring, ring[1:])
                if a != b and math.dist(a, b) >= 0.5]
    return out


def _pair_walls(prims: list[Primitive]) -> list[Box]:
    """Fallback for plain line drawings: pairs of parallel lines 0.07-0.5 m apart."""
    segs = [(s, p) for p in prims for s in segments(p) if s.length >= 0.5]
    out = []
    tree = STRtree([s for s, _ in segs])  # only compare lines that are near each other
    ang = lambda s: math.degrees(math.atan2(s.coords[1][1] - s.coords[0][1], s.coords[1][0] - s.coords[0][0])) % 180
    for i, (a, pa) in enumerate(segs):
        for j in tree.query(a.buffer(0.5)):
            if j <= i:
                continue
            b = segs[j][0]
            if abs((ang(a) - ang(b) + 90) % 180 - 90) > 2:
                continue
            gap = b.distance(a.interpolate(0.5, normalized=True))
            if not 0.07 <= gap <= 0.5:
                continue
            # overlap along a's direction
            t = sorted(a.project(b.interpolate(f, normalized=True)) for f in (0, 1))
            lo, hi = max(0, t[0]), min(a.length, t[1])
            if hi - lo < 0.5 * min(a.length, b.length):
                continue
            p0, p1 = a.interpolate(lo), a.interpolate(hi)
            q0, q1 = b.interpolate(b.project(p0)), b.interpolate(b.project(p1))
            box, _ = min_box(Polygon([p0.coords[0], p1.coords[0], q1.coords[0], q0.coords[0]]).convex_hull)
            box.conf, box.src = 0.65, pa.id
            out.append(box)
    return out


def _seg_box(s, width, conf, p) -> Box:
    b, _ = min_box(s.buffer(width / 2, cap_style="flat"))
    b.conf, b.src, b.layer, b.fill, b.line = conf, p.id, p.layer, p.stroke, True
    return b
