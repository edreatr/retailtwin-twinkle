"""Round 11: a zoning plan read to go with a 3D model (PLAN-11 §3). Only named zones count."""
import re
from typing import Literal, Optional

import numpy as np
from pydantic import BaseModel
from shapely.geometry import LineString, Point, Polygon

from app.importers import parse
from app.mapping import SCAN_MESSAGE, map_primitives
from app.mapping.geom import Box
from app.models import XY, FilledFrom, ImportResult, RawPrimitives, Zone

from .align import Transform, align, fit_error, from_points, plan_features, refine

NO_ZONES_MESSAGE = "No zones were found in this plan"
POOR_FIT_MESSAGE = "The plan and the model don't line up. Click two matching points on the plan and on the model."
STAFF = re.compile(r"\b(BOH|BACK\s*OF\s*HOUSE|STAFF|STORE\s*ROOM|STOREROOM|STOCK\s*ROOM)\b", re.I)
INSIDE_M = 1.0  # m: an opening this far inside the plan's outline is a doorway inside the store, not an outer door
ON_LINE_M = 0.3  # m: an entrance further than this from the lease line is moved onto it
SHOPFRONT_M = 2.0  # m: width of a plan entrance the model has no opening for (the plan's arrow gives no width)
MARKER_REACH = 3.0  # m: a plan's entrance marker names a model opening this close
ESCALATOR_REACH = 5.0  # m: a TO/FROM label names the model escalator landing this close


class ModelObject(BaseModel):
    """The parts of the model's FloorPlanObject the alignment reads."""

    kind: str
    x: float
    y: float
    width: float = 0
    depth: float = 0
    rotation: float = 0
    source: Optional[str] = None


class ModelPlan(BaseModel):
    objects: list[ModelObject]


class ZoningEntrance(BaseModel):
    name: str
    kind: Literal["entrance", "door"]
    x: float
    y: float
    width: float
    rotation: float


class EscalatorLabel(BaseModel):
    name: str
    x: float
    y: float


class Doorway(BaseModel):
    """A model opening the plan shows inside the store (not on its outline, not into a staff-only zone): an open doorway,
    so shoppers walk through it but never arrive there."""

    x: float
    y: float


class ZoningTransform(BaseModel):
    scale: float = 1
    rotation: float = 0
    dx: float = 0
    dy: float = 0


class ZoningResponse(BaseModel):
    """Model metres. When needsPoints, nothing is aligned: zones and labels are in the plan's own metres (identity
    transform) for the two-point fallback, and fitError is the best automatic fit's."""

    zones: list[Zone]
    entrances: list[ZoningEntrance]
    escalatorLabels: list[EscalatorLabel]
    doorways: list[Doorway] = []
    storeOutline: Optional[list[XY]] = None  # the plan's lease line in model metres: simulated shoppers stay inside it
    transform: ZoningTransform
    fitError: Optional[float]
    needsPoints: bool
    message: Optional[str] = None


def read_zoning(raw: RawPrimitives, metresPerUnit: Optional[float] = None) -> tuple[ImportResult, Optional[str]]:
    """The plan mapped as usual, keeping only the zones with a drawn name, and the message to show when none is left."""
    result = map_primitives(raw, metresPerUnit)
    zones = [z for z in result.floorPlan.zones if z.suggestedCategory]
    result.floorPlan.zones = zones
    return result, None if zones else SCAN_MESSAGE if raw.raster else NO_ZONES_MESSAGE


def _ring(z: Zone) -> list[tuple[float, float]]:
    if z.polygon:
        return [(p.x, p.y) for p in z.polygon]
    x0, y0, x1, y1 = z.x - z.width / 2, z.y - z.depth / 2, z.x + z.width / 2, z.y + z.depth / 2
    return [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]


def _moved(z: Zone, tr, src: FilledFrom) -> Zone:
    pts = tr(_ring(z))
    poly = Polygon(pts)
    x0, y0, x1, y1 = poly.bounds
    is_rect = abs(poly.area - (x1 - x0) * (y1 - y0)) <= 0.01 * poly.area
    return z.model_copy(update={
        "x": round((x0 + x1) / 2, 6), "y": round((y0 + y1) / 2, 6), "width": round(x1 - x0, 6), "depth": round(y1 - y0, 6),
        "polygon": None if is_rect else [XY(x=round(x, 6), y=round(y, 6)) for x, y in pts],
        "staffOnly": True if STAFF.search(z.name) else None, "from_": {"name": src.model_copy(update={"label": z.name})}})


def _on_line(store: Polygon, p: tuple[float, float]) -> tuple[tuple[float, float], float]:
    """The nearest point on the store's outline, and the rotation (degrees) of the edge it lies on."""
    ring = list(store.exterior.coords)
    q = store.exterior.interpolate(store.exterior.project(Point(p)))
    a, b = min(zip(ring, ring[1:]), key=lambda s: LineString(s).distance(q))
    return (q.x, q.y), round(float(np.degrees(np.arctan2(b[1] - a[1], b[0] - a[0]))), 2)


NOT_ON_PLAN = "Door (not an entrance on the plan)"
GAP_CELL = 0.1  # m
GAP_BAND = (0.6, 0.8)  # m outside a staff zone: floor there that a straight step reaches from inside is past an opening
GAP_WIDTH = (0.6, 5.0)  # m: narrower is a crack between wall pieces; wider is open floor the plan drew a line across


def _wall_gaps(zone: Polygon, solids: list, known: list[tuple[float, float]]) -> list[tuple[float, float, float, float]]:
    """Openings in the model's walls around a staff zone that the model has no door object for: (x, y, width, rotation),
    on the zone's outline. A point just outside the zone counts as past an opening when the straight line from it to
    0.6 m inside the zone crosses no wall or column (the zone outline may sit up to ~0.3 m off the wall either way)."""
    import cv2
    from shapely.ops import unary_union
    from shapely.prepared import prep
    near = [w for w in solids if w.distance(zone) < 1.2]
    block = prep(unary_union(near)) if near else None
    x0, y0, x1, y1 = zone.buffer(GAP_BAND[1] + GAP_CELL).bounds
    cols, rows = int((x1 - x0) / GAP_CELL) + 1, int((y1 - y0) / GAP_CELL) + 1
    mask = np.zeros((rows, cols), np.uint8)
    ring = zone.exterior
    for r in range(rows):
        for c in range(cols):
            q = Point(x0 + (c + 0.5) * GAP_CELL, y0 + (r + 0.5) * GAP_CELL)
            d = zone.exterior.distance(q)
            if zone.contains(q) or not GAP_BAND[0] <= d <= GAP_BAND[1]:
                continue
            b = ring.interpolate(ring.project(q))
            v = np.array([b.x - q.x, b.y - q.y]) / d
            inner = Point(b.x + v[0] * 0.6, b.y + v[1] * 0.6)
            if zone.contains(inner) and (block is None or not block.intersects(LineString([q, inner]))):
                mask[r, c] = 1
    n, lab = cv2.connectedComponents(mask, connectivity=8)
    out = []
    for i in range(1, n):
        rr, cc = np.nonzero(lab == i)
        pts = [Point(x0 + (c + 0.5) * GAP_CELL, y0 + (r + 0.5) * GAP_CELL) for r, c in zip(rr, cc)]
        on = sorted(ring.project(q) for q in pts)
        width = on[-1] - on[0]
        if not GAP_WIDTH[0] <= width <= GAP_WIDTH[1]:
            continue
        mid = ring.interpolate((on[0] + on[-1]) / 2)
        if any(np.hypot(mid.x - kx, mid.y - ky) <= 1.0 for kx, ky in known):
            continue  # the model's own door is there: handled with the other openings
        (x, y), rot = _on_line(zone, (mid.x, mid.y))
        out.append((round(x, 3), round(y, 3), round(width, 2), rot))
    return out


def _labels(f, tr, objs: list[ModelObject], zones: list[Zone]) -> tuple[list[ZoningEntrance], list[EscalatorLabel], list[Doorway]]:
    """Plan labels on the model's openings and escalator landings; a door into a staff-only zone is a staff door."""
    openings = [o for o in objs if o.kind in ("door", "entrance", "exit") and o.source != "escalator"]
    box = lambda o: Box(o.x, o.y, o.width, o.depth, o.rotation).poly
    walls = [o for o in objs if o.kind == "wall"]
    entrances, named = [], set()
    rings = [Polygon(tr(r)) for r in f.outline if len(r) >= 3] if len(f.outline) == 1 else []  # the lease line only
    store = max(rings, key=lambda p: p.area).buffer(0) if rings else None
    doorways = []
    for name, c in f.markers:
        (x, y), = tr([c])
        o = min(openings, key=lambda o: box(o).distance(Point(x, y)), default=None)
        if o is not None and box(o).distance(Point(x, y)) <= MARKER_REACH:
            named.add(id(o))
            at, width, rot = (o.x, o.y), o.width, o.rotation
        else:  # an opening the model does not have yet (e.g. NEW OPENING): placed at the marker, along the nearest wall
            w = min(walls, key=lambda w: box(w).distance(Point(x, y)), default=None)
            at, width, rot = (round(x, 3), round(y, 3)), SHOPFRONT_M, w.rotation if w else 0
        if store is not None and store.exterior.distance(Point(at)) > ON_LINE_M:
            # Shoppers enter at the shopfront: the plan draws its arrows just outside the lease line (on the corridor or
            # a floor-finish extension), so the entrance goes on the line, along it. A model door further out stays a
            # plain doorway.
            if o is not None and id(o) in named and (o.x, o.y) == at:
                doorways.append(Doorway(x=o.x, y=o.y))
            at, rot = _on_line(store, (x, y))  # from the plan's arrow, which points at the shopfront it marks
        entrances.append(ZoningEntrance(name=name, kind="entrance", x=round(at[0], 3), y=round(at[1], 3), width=width, rotation=rot))
    staff = [(z, Polygon(_ring(z))) for z in zones if z.staffOnly]
    for o in openings:
        if id(o) in named:
            continue
        r = np.radians(o.rotation + 90)
        sides = [Point(o.x + s * 0.6 * np.cos(r), o.y + s * 0.6 * np.sin(r)) for s in (1, -1)]
        z = next((z for z, poly in staff if any(poly.contains(q) for q in sides)), None)
        if z:
            entrances.append(ZoningEntrance(name=f"{z.name} Door", kind="door", x=o.x, y=o.y, width=o.width, rotation=o.rotation))
        elif store is not None and store.contains(Point(o.x, o.y)) and store.exterior.distance(Point(o.x, o.y)) >= INSIDE_M:
            doorways.append(Doorway(x=o.x, y=o.y))
        elif store is not None and f.markers:
            # on the store's edge but not one of the entrances the plan marks: the plan decides where shoppers come in,
            # so it stays a closed door (a service or fire door) until the user says otherwise
            entrances.append(ZoningEntrance(name=NOT_ON_PLAN, kind="door", x=o.x, y=o.y, width=o.width, rotation=o.rotation))
    # Any opening into a staff-only zone is a staff door, also a plain gap in the model's walls with no door object.
    solids = [box(o) for o in objs if o.kind in ("wall", "pillar")]
    for z, poly in staff:
        for x, y, w, rot in _wall_gaps(poly, solids, [(o.x, o.y) for o in openings]):
            entrances.append(ZoningEntrance(name=f"{z.name} Door", kind="door", x=x, y=y, width=w, rotation=rot))
    landings = [o for o in objs if o.kind == "entrance" and o.source == "escalator"]  # not the run-block walls
    pairs = sorted(((float(np.hypot(*(tr([c])[0] - (o.x, o.y)))), i, j) for i, (_, c) in enumerate(f.esc_labels)
                    for j, o in enumerate(landings)))
    at: dict[int, ModelObject] = {}
    for d, i, j in pairs:  # nearest first, one label per landing
        if d <= ESCALATOR_REACH and i not in at and landings[j] not in at.values():
            at[i] = landings[j]
    labels = []
    for i, (name, c) in enumerate(f.esc_labels):
        x, y = (at[i].x, at[i].y) if i in at else tuple(round(float(v), 3) for v in tr([c])[0])
        labels.append(EscalatorLabel(name=name, x=x, y=y))
    return entrances, labels, doorways


def _size_to_model(f, objects: list[ModelObject]) -> Optional[float]:
    """How much to scale the plan by so its outline spans the model's walls, or None when there is nothing to
    compare or the proportions differ (more than 6%): then it is not the same store, or not drawn whole."""
    walls = [Box(o.x, o.y, o.width, o.depth, o.rotation).poly for o in objects if o.kind == "wall"]
    if not walls or not f.outline:
        return None
    mx0, my0, mx1, my1 = walls[0].bounds
    for w in walls[1:]:
        b = w.bounds
        mx0, my0, mx1, my1 = min(mx0, b[0]), min(my0, b[1]), max(mx1, b[2]), max(my1, b[3])
    pts = np.vstack(f.outline)
    pw, ph = np.ptp(pts[:, 0]), np.ptp(pts[:, 1])
    if pw <= 0 or ph <= 0:
        return None
    kw, kh = (mx1 - mx0) / pw, (my1 - my0) / ph
    return (kw + kh) / 2 if abs(kw / kh - 1) <= 0.06 else None


def align_zoning(data: bytes, file_name: str, model: ModelPlan, points: Optional[list[dict]] = None) -> ZoningResponse:
    raw = parse(data, file_name)
    result, message = read_zoning(raw)
    if message:
        return ZoningResponse(zones=[], entrances=[], escalatorLabels=[], transform=ZoningTransform(), fitError=None,
                              needsPoints=False, message=message)
    f = plan_features(raw, result)
    if not points and result.scale.source == "assumed" and (k := _size_to_model(f, model.objects)):
        # The plan states no scale (no scale bar, dimension or size text), so its assumed one is a guess: size it
        # to the model instead, when the two have the same proportions.
        result, _ = read_zoning(raw, result.scale.metresPerUnit * k)
        f = plan_features(raw, result)
    if points:  # plan points arrive in the plan file's units (pt / px), model points in metres
        mpu, o = result.scale.metresPerUnit, result.origin
        tr = refine(f, model.objects, from_points([{**q, "plan": {"x": (q["plan"]["x"] - o.x) * mpu, "y": (q["plan"]["y"] - o.y) * mpu}} for q in points]))
        err, ok = fit_error(f, model.objects, tr), True
    else:
        tr, err, ok = align(f, model.objects)
    if not ok or tr is None:  # never applied silently: the plan's own frame, for the user to pick two points on
        tr = Transform(1, 0, 0, 0)
    src = FilledFrom(kind="zoning-plan", file=file_name, page=raw.source.page + 1 if raw.source.page is not None else None)
    zones = [_moved(z, tr, src) for z in result.floorPlan.zones]
    entrances, labels, doorways = _labels(f, tr, model.objects, zones) if ok else ([], [], [])
    outline = ([XY(x=round(float(x), 4), y=round(float(y), 4)) for x, y in tr(f.outline[0])] if ok and len(f.outline) == 1 else None)
    return ZoningResponse(zones=zones, entrances=entrances, escalatorLabels=labels, doorways=doorways, storeOutline=outline, transform=ZoningTransform(**tr.dump()),
                          fitError=err, needsPoints=not ok, message=None if ok else POOR_FIT_MESSAGE)
