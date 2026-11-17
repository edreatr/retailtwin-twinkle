"""Openings: doors, entrances, exits and windows, snapped onto a wall so wallParts cuts them out in 3D."""
import math
import re

from shapely.geometry import Point

from app.models import Primitive

from .geom import Box, is_white, local, min_box, near, shape, text_pos

OPEN_LAYER = re.compile(r"DOOR|OPENING|WINDOW|GLAZ", re.I)
GLASS = re.compile(r"WINDOW|GLAZ", re.I)
ENTRANCE = re.compile(r"\b(ENTRANCE|ENTRY|IN)\b", re.I)
EXIT = re.compile(r"\b(EXIT|OUT)\b", re.I)
UNNAMED = 0.55  # a door in a drawing with no readable text: plain "Door", shown as "(check)"


def _parallel(a: Box, b: Box, tol: float) -> bool:
    return abs((a.rot - b.rot + 90) % 180 - 90) <= tol


def _snap(o: Box, walls: list[Box]) -> None:
    """Give the opening its host wall's rotation and depth, centred on that wall's centreline."""
    host = [w for w in walls if _parallel(w, o, 10)] or walls
    w = min(host, key=lambda w: w.poly.distance(Point(o.cx, o.cy)))
    along, _ = local(w, (o.cx, o.cy))
    ux, uy = w.dir
    o.cx, o.cy, o.rot, o.d = w.cx + along * ux, w.cy + along * uy, w.rot, w.d


def _gaps(walls: list[Box], ops: list[Box]) -> list[Box]:
    out = []
    for a in walls:
        best = None
        for b in walls:
            if b is a or not _parallel(a, b, 2) or abs(local(a, (b.cx, b.cy))[1]) > 0.1 or abs(a.d - b.d) > 0.05:
                continue
            lo = min(local(a, e)[0] for e in b.ends)
            g = lo - a.w / 2
            if 0.7 <= g <= 6 and (best is None or g < best[0]):
                best = (g, a.w / 2 + g / 2)
        if not best:
            continue
        g, mid = best
        ux, uy = a.dir
        c = (a.cx + mid * ux, a.cy + mid * uy)
        covered = any(near(c, (o.cx, o.cy)) < g / 2 for o in ops) or any(
            w.poly.contains(Point(c)) for w in walls)
        if not covered:
            out.append(Box(c[0], c[1], g, a.d, a.rot, conf=0.55, kind="door"))
    return out


def _swing(p: Primitive) -> tuple[tuple[float, float], float, list[tuple[float, float]]] | None:
    """(hinge, radius, the two ends) of a door swing: an ARC, or an open polyline tracing a circular arc (PDF/SVG)
    of 60-120 degrees."""
    if p.type == "arc" and p.center and p.radius:
        sweep = ((p.endAngle or 90) - (p.startAngle or 0)) % 360
        ends = [(p.center[0] + p.radius * math.cos(math.radians(a)), p.center[1] + p.radius * math.sin(math.radians(a)))
                for a in (p.startAngle or 0, p.endAngle or 90)]
        return (p.center, p.radius, ends) if 60 <= sweep <= 120 or p.radius <= 1.2 or OPEN_LAYER.search(p.layer or "") else None
    if p.type != "polyline" or not p.points or len(p.points) < 8 or shape(p) is not None:
        return None
    (ax, ay), (bx, by), (cx, cy) = p.points[0], p.points[len(p.points) // 2], p.points[-1]
    d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by))
    if abs(d) < 1e-9:
        return None  # straight
    ux = ((ax * ax + ay * ay) * (by - cy) + (bx * bx + by * by) * (cy - ay) + (cx * cx + cy * cy) * (ay - by)) / d
    uy = ((ax * ax + ay * ay) * (cx - bx) + (bx * bx + by * by) * (ax - cx) + (cx * cx + cy * cy) * (bx - ax)) / d
    r = near((ux, uy), (ax, ay))
    if any(abs(near((ux, uy), q) - r) > 0.03 * r for q in p.points):
        return None
    v1, v2 = (ax - ux, ay - uy), (cx - ux, cy - uy)
    sweep = math.degrees(math.acos(max(-1, min(1, (v1[0] * v2[0] + v1[1] * v2[1]) / (r * r)))))
    return ((ux, uy), r, [(ax, ay), (cx, cy)]) if 60 <= sweep <= 120 else None


def _white_doors(prims: list[Primitive], walls: list[Box]) -> tuple[list[Box], set[str]]:
    """F14: a white box painted across a wall (PDF/SVG knock-out) for >= 85% of its length is a door gap."""
    out, used = [], set()
    for p in prims:
        poly = shape(p)
        if poly is None or not is_white(p.fill):
            continue
        for w in walls:
            # length of the box along this wall, and how much of that length covers the wall's full depth
            along = [local(w, c)[0] for c in poly.exterior.coords]
            length = max(along) - min(along)
            if 0.5 <= length <= 6 and poly.intersection(w.poly).area >= 0.85 * length * w.d:
                ux, uy = w.dir
                mid = (max(along) + min(along)) / 2
                out.append(Box(w.cx + mid * ux, w.cy + mid * uy, length, w.d, w.rot, conf=0.7, kind="door", src=p.id))
                used.add(p.id)
                break
    return out, used


def find_openings(prims: list[Primitive], walls: list[Box], windows: list[Box], gap_fill: list[Box],
                  plan: tuple[float, float, float, float]) -> tuple[list[Box], set[str]]:
    if not walls:
        return [], set()
    ops, used = _white_doors(prims, walls)
    for p in prims:
        poly = shape(p)
        if poly is not None and p.layer and OPEN_LAYER.search(p.layer):
            b, _ = min_box(poly, conf=0.9, kind="window" if GLASS.search(p.layer) else "door", src=p.id)
            ops.append(b)
            used.add(p.id)
    for b in windows:
        b.kind, b.conf = "window", 0.6
    for b in gap_fill:
        b.kind, b.conf = "door", 0.7
    ops += windows + gap_fill
    for o in ops:
        _snap(o, walls)
    ops += _gaps(walls, ops)

    # Door swings (0.6-4 m radius; a wide one must be a quarter circle) confirm a gap, or mark a door on a solid wall.
    for p in prims:
        sw = _swing(p)
        if not sw or not 0.6 <= sw[1] <= 4:
            continue
        hinge, r, ends = sw
        hit = [o for o in ops if o.kind != "window" and o.poly.buffer(0.3).contains(Point(hinge))]
        if hit:
            hit[0].conf = max(hit[0].conf, 0.8)
        else:
            w = min(walls, key=lambda w: w.poly.distance(Point(hinge)))
            if w.poly.distance(Point(hinge)) > 0.3:
                continue
            jamb = min(ends, key=lambda e: abs(local(w, e)[1]))
            o = Box((hinge[0] + jamb[0]) / 2, (hinge[1] + jamb[1]) / 2, r, w.d, w.rot, conf=0.8, kind="door")
            _snap(o, [w])
            ops.append(o)
        used.add(p.id)

    doors = [o for o in ops if o.kind != "window"]
    texts = [t for t in prims if t.type == "text" and text_pos(t) and (t.text or "").strip()]
    if not texts:
        # Decision 9: nothing readable says which door is which (SVG glyphs, PNG), so all stay "Door (check)".
        for o in doors:
            o.conf = min(o.conf, UNNAMED)
        return ops, used

    # "ENTRANCE"/"MAIN ENTRY"/"EXIT" text names the nearest door-like opening within 1.5 m.
    named = set()
    for t in texts:
        pos = text_pos(t)
        kind = "entrance" if ENTRANCE.search(t.text) else "exit" if EXIT.search(t.text) else None
        if not kind or not doors:
            continue
        o = min(doors, key=lambda o: o.poly.distance(Point(pos)))
        if o.poly.distance(Point(pos)) <= 1.5:
            o.kind, o.conf = kind, max(o.conf, 0.85)
            named.add(id(o))
            used.add(t.id)

    # Otherwise: the widest exterior opening is the entrance, the next (>= 1.5 m) the exit.
    x0, y0, x1, y1 = plan
    exterior = lambda o: min(abs(o.cx - x0), abs(o.cx - x1), abs(o.cy - y0), abs(o.cy - y1)) <= 0.3
    free = sorted((o for o in doors if id(o) not in named and exterior(o)), key=lambda o: -o.w)
    for kind, min_w in (("entrance", 0), ("exit", 1.5)):
        if free and not any(o.kind == kind for o in ops) and free[0].w >= min_w:
            free.pop(0).kind = kind
    return ops, used
