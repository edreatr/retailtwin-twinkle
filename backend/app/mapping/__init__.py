"""map(RawPrimitives, metresPerUnit) -> ImportResult. Pure: a primitive becomes something only if a rule claims it."""
import re
from typing import Optional

from shapely.geometry import Point, box as rect
from shapely.ops import unary_union

from app.models import (XY, FloorPlanObject, ImportedPlan, ImportResult, Primitive, RawPrimitives, Zone)

from .geom import Box, shape, text_pos
from .noise import nested, prefilter
from .objects import find_objects
from .openings import find_openings
from .scale import resolve
from .walls import find_walls
from .zones import find_zones

# Catalogue heights (frontend/src/domain/catalogue.ts) and labels used for names.
HEIGHT = {"wall": 3.2, "door": 2.1, "entrance": 2.4, "exit": 2.4, "window": 1.8, "pillar": 3.2,
          "shelf": 2.1, "gondola": 1.5, "fixture": 1.0, "table": 0.9, "counter": 1.0}
LABEL = {"wall": "Wall", "door": "Door", "entrance": "Entrance", "exit": "Exit", "window": "Window",
         "pillar": "Pillar", "shelf": "Wall shelf", "gondola": "Gondola", "fixture": "Display / counter",
         "table": "Display table", "counter": "Counter"}
ARCH = {"wall", "door", "entrance", "exit", "window", "pillar"}
LOW = 0.6
BOUNDARY_LAYER = re.compile(r"BOUNDARY|TENANCY|LEASE", re.I)  # the tenancy outline: plan size and region


def _scaled(p: Primitive, k: float) -> Primitive:
    s = lambda v: None if v is None else v * k
    pts = lambda ps: None if ps is None else [(x * k, y * k) for x, y in ps]
    return p.model_copy(update={
        "points": pts(p.points), "holes": None if p.holes is None else [pts(h) for h in p.holes],
        "center": None if p.center is None else (p.center[0] * k, p.center[1] * k),
        "radius": s(p.radius), "fontSize": s(p.fontSize), "strokeWidth": s(p.strokeWidth), "measurement": s(p.measurement)})


def _touches(p: Primitive, region) -> bool:
    s = shape(p)
    if s is not None:
        return region.intersects(s)
    pts = [text_pos(p)] if p.type == "text" else ([p.center] if p.center else p.points or [])
    return any(q and region.contains(Point(q)) for q in pts)


def _plan_rect(walls: list[Box]) -> tuple[float, float, float, float]:
    """Outer wall extent (decision 10). A wall drawn as a single line counts at its line: its thickness is assumed."""
    def side(w: Box, i: int) -> float:
        b = w.poly.bounds[i]
        return b + (w.d / 2 if i < 2 else -w.d / 2) if w.line else b
    return (min(side(w, 0) for w in walls), min(side(w, 1) for w in walls),
            max(side(w, 2) for w in walls), max(side(w, 3) for w in walls))


def map_primitives(raw: RawPrimitives, metresPerUnit: Optional[float] = None) -> ImportResult:
    prims, dims = prefilter(raw.primitives)
    inner, inset = nested(prims)
    prims = [p for p in prims if p.id not in inner]
    cache: dict[float, tuple] = {}

    def walls_at(mpu: float) -> tuple:
        """Scaled primitives and find_walls at this scale, worked out once (P1)."""
        if mpu not in cache:
            scaled = [_scaled(p, mpu) for p in prims]
            cache[mpu] = scaled, find_walls(scaled)
        return cache[mpu]

    def plausible(mpu: float) -> bool:
        walls = walls_at(mpu)[1][0]
        if walls:
            x0, y0, x1, y1 = unary_union([w.poly for w in walls]).bounds
        else:
            b = raw.bounds
            x0, y0, x1, y1 = b.minX * mpu, b.minY * mpu, b.maxX * mpu, b.maxY * mpu
        return 2 <= max(x1 - x0, y1 - y0) <= 500

    scale, warnings = resolve(raw, metresPerUnit, dims, plausible)
    mpu = scale.metresPerUnit
    if not mpu:
        b = raw.bounds
        return ImportResult(scale=scale, origin=XY(x=b.minX, y=b.minY),
                            floorPlan=ImportedPlan(widthM=0, depthM=0, objects=[], zones=[]), warnings=warnings)

    prims, (walls, windows, gap_fill, used) = walls_at(mpu)
    boundary = [s for p in prims if p.layer and BOUNDARY_LAYER.search(p.layer) and (s := shape(p)) is not None]
    used |= inner | {p.id for p in prims if p.layer and BOUNDARY_LAYER.search(p.layer)}
    if boundary:
        outline = unary_union(boundary)
        plan = outline.bounds
    elif walls:
        plan = _plan_rect(walls)
        outline = rect(*unary_union([w.poly for w in walls]).bounds)
    else:
        warnings.append("No walls found; the plan size comes from the whole drawing.")
        shapes = [s for s in (shape(p) for p in prims) if s is not None]
        plan = unary_union(shapes).bounds if shapes else (0, 0, 0, 0)
        outline = rect(*plan)
    # Anything wholly outside the tenancy outline or the walls (+5%) is title block, logo, legend or void.
    x0, y0, x1, y1 = outline.bounds
    region = outline.buffer(0.05 * max(x1 - x0, y1 - y0), join_style="mitre")
    prims = [p for p in prims if p.id in used or _touches(p, region)]

    boxes = list(walls)
    ops, u = find_openings(prims, walls, windows, gap_fill, plan)
    boxes += ops
    used |= u
    wall_area = unary_union([w.poly for w in walls]) if walls else None
    zones, u = find_zones([p for p in prims if p.id not in used], wall_area)
    used |= u
    objs, u = find_objects([p for p in prims if p.id not in used], walls, inset)
    boxes += objs
    used |= u

    ignored = sum(1 for p in raw.primitives if p.type not in ("text", "dimension") and p.id not in used)
    if ignored:
        warnings.append(f"{ignored} drawing items were not recognised and were ignored.")
    ox, oy = plan[0], plan[1]
    return ImportResult(
        scale=scale,
        origin=XY(x=ox / mpu, y=oy / mpu),
        floorPlan=ImportedPlan(widthM=round(plan[2] - ox, 6), depthM=round(plan[3] - oy, 6),
                               objects=_objects(boxes, ox, oy), zones=_zones(zones, ox, oy)),
        warnings=warnings)


def _objects(boxes: list[Box], ox: float, oy: float) -> list[FloorPlanObject]:
    out, n = [], {}
    for b in sorted(boxes, key=lambda b: (b.kind, round(b.cy, 2), round(b.cx, 2))):
        n[b.kind] = n.get(b.kind, 0) + 1
        conf = round(max(0.0, min(1.0, b.conf)), 2)
        permanent = b.kind in ARCH
        out.append(FloorPlanObject(
            id=f"imp-{b.kind}-{n[b.kind]}", kind=b.kind, name=f"{LABEL[b.kind]} {n[b.kind]}",
            x=round(b.cx - ox, 6), y=round(b.cy - oy, 6), rotation=round(b.rot, 4),
            width=round(b.w, 6), depth=round(b.d, 6), height=HEIGHT[b.kind],
            locked=permanent and conf >= LOW, permanent=permanent, confidence=conf))
    return out


def _zones(zones: list[tuple], ox: float, oy: float) -> list[Zone]:
    out = []
    for i, (poly, name, conf, suggestion) in enumerate(sorted(zones, key=lambda z: (round(z[0].centroid.y, 2), round(z[0].centroid.x, 2))), 1):
        x0, y0, x1, y1 = poly.bounds
        is_rect = abs(poly.area - (x1 - x0) * (y1 - y0)) <= 0.01 * poly.area and not poly.interiors
        out.append(Zone(
            id=f"imp-zone-{i}", name=name or f"Zone {i}",
            x=round((x0 + x1) / 2 - ox, 6), y=round((y0 + y1) / 2 - oy, 6),
            width=round(x1 - x0, 6), depth=round(y1 - y0, 6),
            polygon=None if is_rect else [XY(x=round(x - ox, 6), y=round(y - oy, 6)) for x, y in poly.exterior.coords[:-1]],
            confidence=round(conf, 2), suggestedCategory=suggestion))
    return out
