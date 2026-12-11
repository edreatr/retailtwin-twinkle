"""map(RawPrimitives, metresPerUnit) -> ImportResult. Pure: a primitive becomes something only if a rule claims it."""
import re
from typing import Optional

from shapely.geometry import Point, box as rect
from shapely.ops import unary_union

from app.models import (XY, AreaCheck, FloorPlanObject, ImportedPlan, ImportResult, Primitive, RawPrimitives, Zone)

from .geom import Box, colour, is_solid, is_tint, shape, text_pos
from .noise import main_extent, nested, prefilter
from .objects import find_objects
from .openings import find_openings
from .scale import resolve
from .walls import find_walls
from .zones import AREA_LABEL, find_zones

# Catalogue heights (frontend/src/domain/catalogue.ts) and labels used for names.
HEIGHT = {"wall": 3.2, "door": 2.1, "entrance": 2.4, "exit": 2.4, "window": 1.8, "pillar": 3.2,
          "shelf": 2.1, "gondola": 1.5, "fixture": 1.0, "table": 0.9, "counter": 1.0}
LABEL = {"wall": "Wall", "door": "Door", "entrance": "Entrance", "exit": "Exit", "window": "Window",
         "pillar": "Pillar", "shelf": "Wall shelf", "gondola": "Gondola", "fixture": "Display / counter",
         "table": "Display table", "counter": "Counter"}
ARCH = {"wall", "door", "entrance", "exit", "window", "pillar"}
LOW = 0.6
SCAN_MESSAGE = "This scan can't be zoned; please send the PDF"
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


def _lease(prims: list[Primitive]) -> Optional[tuple[Primitive, object]]:
    """The lease line: an unfilled red closed outline (the drafting convention) around at least 80% of the zone fills.
    The smallest such outline wins (P1: not the escalator core, not the sheet frame)."""
    fills = [s.representative_point() for p in prims if not p.layer and (s := shape(p)) is not None
             and ((is_tint(p.fill) and s.area >= 4) or (is_solid(p.fill) and s.area > 10))]
    best = None
    for p in prims:
        c = colour(p.stroke)
        if p.fill or p.layer or not c or c[0][0] < 180 or max(c[0][1:]) >= 80 or (s := shape(p)) is None:
            continue
        n = sum(s.contains(q) for q in fills)
        if n >= 3 and n >= 0.8 * len(fills) and (best is None or s.area < best[1].area):
            best = (p, s)
    return best


def _plan_rect(walls: list[Box]) -> tuple[float, float, float, float]:
    """Outer wall extent (decision 10). A wall drawn as a single line counts at its line: its thickness is assumed."""
    def side(w: Box, i: int) -> float:
        b = w.poly.bounds[i]
        return b + (w.d / 2 if i < 2 else -w.d / 2) if w.line else b
    return (min(side(w, 0) for w in walls), min(side(w, 1) for w in walls),
            max(side(w, 2) for w in walls), max(side(w, 3) for w in walls))


def map_primitives(raw: RawPrimitives, metresPerUnit: Optional[float] = None) -> ImportResult:
    prims = prefilter(raw.primitives)
    inner, inset = nested(prims)
    prims = [p for p in prims if p.id not in inner]
    cache: dict[float, tuple] = {}
    unscaled, extent = prims, []

    def walls_at(mpu: float) -> tuple:
        """Scaled primitives and find_walls at this scale, worked out once (P1)."""
        if mpu not in cache:
            scaled = [_scaled(p, mpu) for p in prims]
            cache[mpu] = scaled, find_walls(scaled)
        return cache[mpu]

    def main() -> Optional[tuple]:
        """The main drawing's bounds in file units (no sheet frame or title block), worked out once."""
        if not extent:
            extent.append(main_extent(unscaled))
        return extent[0]

    scale, warnings = resolve(raw, metresPerUnit, lambda mpu: walls_at(mpu)[1][0], main)
    mpu = scale.metresPerUnit
    if not mpu:
        b = raw.bounds
        return ImportResult(scale=scale, origin=XY(x=b.minX, y=b.minY),
                            floorPlan=ImportedPlan(widthM=0, depthM=0, objects=[], zones=[]), warnings=warnings)

    prims, (walls, windows, gap_fill, used) = walls_at(mpu)
    boundary = [s for p in prims if p.layer and BOUNDARY_LAYER.search(p.layer) and (s := shape(p)) is not None]
    used |= inner | {p.id for p in prims if p.layer and BOUNDARY_LAYER.search(p.layer)}
    if not boundary and (lease := _lease(prims)):
        boundary = [lease[1]]
        used.add(lease[0].id)
    if boundary:
        outline = unary_union(boundary)
        plan = outline.bounds
    elif len(walls) >= 3:
        plan = _plan_rect(walls)
        outline = rect(*unary_union([w.poly for w in walls]).bounds)
    else:  # no walls, or a stray wall or two (not a building): size from the main drawing, never the sheet
        warnings.append("No building outline found; the plan size comes from the main drawing.")
        plan = tuple(v * mpu for v in main() or (0, 0, 0, 0))
        outline = rect(*plan)
    # Anything wholly outside the tenancy outline or the walls (+5%) is title block, logo, legend or void.
    x0, y0, x1, y1 = outline.bounds
    region = outline.buffer(0.05 * max(x1 - x0, y1 - y0), join_style="mitre")
    prims = [p for p in prims if p.id in used or _touches(p, region)]
    if boundary:  # title-block rules and table frames outside the tenancy are not its walls
        walls = [w for w in walls if region.intersects(w.poly)]

    boxes = list(walls)
    ops, u = find_openings(prims, walls, windows, gap_fill, plan)
    boxes += ops
    used |= u
    wall_area = unary_union([w.poly for w in walls]) if walls else None
    zones, u = find_zones([p for p in prims if p.id not in used], wall_area)
    used |= u
    # Zones traced from mid-tone fills (png._colour_areas writes them as rgba tints) rather than pale ones.
    mid_tone = any(p.id in u and p.layer == "RASTER" and (p.fill or "").startswith("rgba(") for p in prims)
    objs, u = find_objects([p for p in prims if p.id not in used], walls, inset)
    boxes += objs
    used |= u

    areas = sum(1 for p in prims if p.type == "text" and AREA_LABEL.search(p.text or ""))
    # A scanned zoning plan: its mid-tone fills read as ink. When they are traced but fewer zones come out than the
    # drawing states areas for, the zoning would be incomplete: ask for the PDF rather than offer part of it.
    if raw.raster and areas >= 2 and (not zones or (mid_tone and len(zones) < areas)):
        zones = []
        warnings.append(SCAN_MESSAGE)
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
    out, n, named = [], {}, {}
    for b in sorted(boxes, key=lambda b: (b.kind, round(b.cy, 2), round(b.cx, 2))):
        n[b.kind] = n.get(b.kind, 0) + 1
        label = b.name or LABEL[b.kind]
        named[label] = named.get(label, 0) + 1  # "Checkout counter 1" counts apart from the other counters
        conf = round(max(0.0, min(1.0, b.conf)), 2)
        permanent = b.kind in ARCH
        out.append(FloorPlanObject(
            id=f"imp-{b.kind}-{n[b.kind]}", kind=b.kind, name=f"{label} {named[label]}",
            x=round(b.cx - ox, 6), y=round(b.cy - oy, 6), rotation=round(b.rot, 4),
            width=round(b.w, 6), depth=round(b.d, 6), height=HEIGHT[b.kind],
            locked=permanent and conf >= LOW, permanent=permanent, confidence=conf))
    return out


def _zones(zones: list[tuple], ox: float, oy: float) -> list[Zone]:
    out = []
    for i, (poly, name, conf, suggestion, check) in enumerate(sorted(zones, key=lambda z: (round(z[0].centroid.y, 2), round(z[0].centroid.x, 2))), 1):
        x0, y0, x1, y1 = poly.bounds
        is_rect = abs(poly.area - (x1 - x0) * (y1 - y0)) <= 0.01 * poly.area and not poly.interiors
        out.append(Zone(
            id=f"imp-zone-{i}", name=name or f"Zone {i}",
            x=round((x0 + x1) / 2 - ox, 6), y=round((y0 + y1) / 2 - oy, 6),
            width=round(x1 - x0, 6), depth=round(y1 - y0, 6),
            polygon=None if is_rect else [XY(x=round(x - ox, 6), y=round(y - oy, 6)) for x, y in poly.exterior.coords[:-1]],
            confidence=round(conf, 2), suggestedCategory=suggestion,
            areaCheck=AreaCheck(drawnM2=round(check[0], 2), labelM2=round(check[1], 2)) if check else None))
    return out
