"""Openings: doors, entrances, exits and windows, snapped onto a wall so wallParts cuts them out in 3D."""
import math
import re

from shapely.geometry import Point

from app.models import Primitive

from .geom import Box, local, min_box, near, shape, text_pos

OPEN_LAYER = re.compile(r"DOOR|OPENING|WINDOW|GLAZ", re.I)
GLASS = re.compile(r"WINDOW|GLAZ", re.I)
ENTRANCE = re.compile(r"\b(ENTRANCE|ENTRY|IN)\b", re.I)
EXIT = re.compile(r"\b(EXIT|OUT)\b", re.I)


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


def find_openings(prims: list[Primitive], walls: list[Box], windows: list[Box], gap_fill: list[Box],
                  plan: tuple[float, float, float, float]) -> tuple[list[Box], set[str]]:
    if not walls:
        return [], set()
    ops, used = [], set()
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

    # Door swings confirm a gap, or mark a door on a solid wall.
    for p in prims:
        if p.type != "arc" or not p.center or not p.radius or not 0.6 <= p.radius <= 1.2:
            continue
        hit = [o for o in ops if o.kind != "window" and o.poly.buffer(0.3).contains(Point(p.center))]
        if hit:
            hit[0].conf = max(hit[0].conf, 0.8)
        else:
            w = min(walls, key=lambda w: w.poly.distance(Point(p.center)))
            if w.poly.distance(Point(p.center)) > 0.3:
                continue
            ends = [(p.center[0] + p.radius * math.cos(math.radians(a)), p.center[1] + p.radius * math.sin(math.radians(a)))
                    for a in (p.startAngle or 0, p.endAngle or 90)]
            jamb = min(ends, key=lambda e: abs(local(w, e)[1]))
            o = Box((p.center[0] + jamb[0]) / 2, (p.center[1] + jamb[1]) / 2, p.radius, w.d, w.rot, conf=0.8, kind="door")
            _snap(o, [w])
            ops.append(o)
        used.add(p.id)

    # "ENTRANCE"/"EXIT" text names the nearest door-like opening within 1.5 m.
    named = set()
    doors = [o for o in ops if o.kind != "window"]
    for t in prims:
        pos = text_pos(t) if t.type == "text" else None
        kind = pos and ("entrance" if ENTRANCE.search(t.text or "") else "exit" if EXIT.search(t.text or "") else None)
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
