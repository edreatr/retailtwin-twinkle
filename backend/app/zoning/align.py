"""Line a zoning plan up with a 3D model's floor plan (PLAN-11 §3, AUDIT-11 §2).

The plan's scale comes from the sheet and is never searched. Its outline (the lease line, else its walls) and its
escalator core are matched to the model's walls by chamfer distance over 4 quarter turns, refined to 0.05 m / 0.05°.
A near-symmetric store is decided by the plan's openings and escalator core. A poor fit asks for two points."""
import math
import re
from dataclasses import dataclass, field
from typing import Optional

import cv2
import numpy as np
from shapely.geometry import Point, Polygon, box
from shapely.ops import unary_union

from app.mapping import _lease, _scaled
from app.mapping.geom import Box, colour, shape, text_pos
from app.mapping.zones import _label, display, label_m2
from app.models import ImportResult, RawPrimitives

RES = 0.1  # distance-field cell, m
CAP = 2.0  # a point further than this from the model counts as this far
MAX_OUTLINE_MEDIAN = 0.3  # m: the plan's outline (lease line) lies on the model's walls. Plan to model only: a
# furnished model has many interior walls a zoning plan never draws (client fixtures model: 34% of its walls near the
# plan at the right fit), so "how much of the model the plan explains" rejects right pairs.
MIN_OVERLAP = 0.6  # plan and model extents, intersection over union
TIE = 0.05  # m: rotations closer than this in chamfer cost are decided by openings and the escalator core
OPENING = re.compile(r"ENTRANCE|OPENING|EXIT|DOOR", re.I)
ESC_LABEL = re.compile(r"(TO|FROM)\s*(L|LEVEL)\s*\d+", re.I)


@dataclass
class PlanFeatures:
    """Plan metres (the zoning ImportResult's frame)."""

    outline: list[np.ndarray]  # rings/boxes as point arrays
    core: Optional[Polygon] = None
    markers: list[tuple[str, tuple[float, float]]] = field(default_factory=list)  # entrance labels at their red triangle
    esc_labels: list[tuple[str, tuple[float, float]]] = field(default_factory=list)
    openings: list[tuple[float, float]] = field(default_factory=list)


def _box_ring(o) -> np.ndarray:
    return np.array(Box(o.x, o.y, o.width, o.depth, o.rotation).poly.exterior.coords)


def _red(c) -> bool:
    return bool(c) and c[0][0] >= 180 and max(c[0][1:]) < 80


def plan_features(raw: RawPrimitives, result: ImportResult) -> PlanFeatures:
    mpu, o = result.scale.metresPerUnit, result.origin
    prims = [_scaled(p, mpu) for p in raw.primitives]
    ox, oy = o.x * mpu, o.y * mpu
    shift = lambda pt: (pt[0] - ox, pt[1] - oy)
    texts = [t for t in prims if t.type == "text" and text_pos(t) and (t.text or "").strip()]
    objs = result.floorPlan.objects
    lease = _lease(prims)
    outline = ([np.array(lease[1].exterior.coords) - (ox, oy)] if lease
               else [_box_ring(w) for w in objs if w.kind == "wall"])
    if not outline and result.floorPlan.zones:
        # No lease line and no walls read (a zone plan whose strong fills hide them): the zones fill the store wall
        # to wall, so the outer edge of all of them together stands in for its outline.
        rings = [Polygon([(q.x, q.y) for q in z.polygon] if z.polygon else
                         box(z.x - z.width / 2, z.y - z.depth / 2, z.x + z.width / 2, z.y + z.depth / 2).exterior.coords)
                 for z in result.floorPlan.zones]
        joined = unary_union([r.buffer(0.3, join_style="mitre") for r in rings if r.is_valid]).buffer(-0.3, join_style="mitre")
        parts = [g for g in getattr(joined, "geoms", [joined]) if g.geom_type == "Polygon" and not g.is_empty]
        if parts:
            outline = [np.array(max(parts, key=lambda g: g.area).exterior.coords)]
    f = PlanFeatures(outline=outline, openings=[(w.x, w.y) for w in objs if w.kind in ("door", "entrance", "exit")])

    # The escalator core: the outline around an ESCALATOR label, the one whose area matches the label's area if given.
    polys = [s for p in prims if (s := shape(p)) is not None and s.area >= 4]
    for t in texts:
        if "ESCALATOR" not in t.text.upper():
            continue
        q = Point(text_pos(t))
        around = [s for s in polys if s.contains(q)]
        m2 = label_m2(_label(t, texts))
        pick = (min(around, key=lambda s: abs(s.area - m2)) if m2 and around and min(abs(s.area - m2) for s in around) <= 0.1 * m2
                else min(around, key=lambda s: s.area, default=None))
        if pick is not None:
            f.core = Polygon([shift(c) for c in pick.exterior.coords])
            break
    # Entrance markers: small filled red triangles, named by the ENTRANCE / OPENING label next to them.
    for p in prims:
        s = shape(p) if p.points and len(p.points) == 3 else None
        if s is None or not _red(colour(p.fill)) or not 0.02 <= s.area <= 2:
            continue
        c = (s.centroid.x, s.centroid.y)
        near = [t for t in texts if OPENING.search(t.text) and math.dist(text_pos(t), c) <= 3]
        if near:
            t = min(near, key=lambda t: math.dist(text_pos(t), c))
            f.markers.append((display(_label(t, texts)), shift(c)))
    # Escalator labels: "TO L4", or "FROM" / "L2" stacked.
    for t in texts:
        if re.match(r"(TO|FROM)\b", t.text.strip(), re.I) and ESC_LABEL.fullmatch(name := _label(t, texts)):
            f.esc_labels.append(("Escalator " + " ".join(name.upper().split()), shift(text_pos(t))))
    return f


def _sample(rings, step=0.2) -> np.ndarray:
    out = []
    for r in rings:
        r = np.asarray(r, float)
        for a, b in zip(r, r[1:]):
            n = max(1, int(math.dist(a, b) / step))
            out.append(a + (b - a) * (np.arange(n)[:, None] / n))
    return np.vstack(out) if out else np.zeros((0, 2))


class Field:
    """Distance (m, capped) from any point to the nearest feature point."""

    def __init__(self, pts: np.ndarray, margin: float = 10):
        self.x0, self.y0 = pts.min(0) - margin
        w, h = ((pts.max(0) + margin - (self.x0, self.y0)) / RES).astype(int) + 1
        img = np.full((h, w), 255, np.uint8)
        ij = ((pts - (self.x0, self.y0)) / RES).astype(int)
        img[ij[:, 1], ij[:, 0]] = 0
        self.d = np.minimum(cv2.distanceTransform(img, cv2.DIST_L2, 5) * RES, CAP)

    def __call__(self, pts: np.ndarray) -> np.ndarray:
        ij = np.round((pts - (self.x0, self.y0)) / RES).astype(int)
        ok = (ij[..., 0] >= 0) & (ij[..., 1] >= 0) & (ij[..., 0] < self.d.shape[1]) & (ij[..., 1] < self.d.shape[0])
        return np.where(ok, self.d[np.clip(ij[..., 1], 0, self.d.shape[0] - 1), np.clip(ij[..., 0], 0, self.d.shape[1] - 1)], CAP)


@dataclass
class Transform:
    """model = scale · R(rotation) · plan + (dx, dy); rotation in degrees, clockwise on screen (y down)."""

    scale: float
    rotation: float
    dx: float
    dy: float

    def __call__(self, pts) -> np.ndarray:
        r = math.radians(self.rotation)
        m = self.scale * np.array([[math.cos(r), -math.sin(r)], [math.sin(r), math.cos(r)]])
        return np.asarray(pts, float) @ m.T + (self.dx, self.dy)

    def dump(self) -> dict:
        return {"scale": round(float(self.scale), 6), "rotation": round(float(self.rotation) % 360, 3),
                "dx": round(float(self.dx), 3), "dy": round(float(self.dy), 3)}


def _about(c: np.ndarray, rot: float, t) -> Transform:
    """The transform that turns the plan by `rot` about its centre point `c` and puts that point at `t`."""
    tr = Transform(1, rot, 0, 0)
    (x, y), = tr([c])
    return Transform(1, rot, t[0] - x, t[1] - y)


def _descend(tr: Transform, c: np.ndarray, cost, max_turn: float = 2) -> Transform:
    """Local search: move in 0.5 → 0.05 m steps and turn ≤ max_turn° from the start, while the cost falls. Scale is
    never changed (the plan is already in metres at the sheet's scale)."""
    rot = tr.rotation
    for step, turn in ((0.5, 1), (0.25, 0.5), (0.1, 0.25), (0.05, 0.05)):
        moved = True
        while moved:
            moved = False
            for d in ((step, 0, 0), (-step, 0, 0), (0, step, 0), (0, -step, 0), (0, 0, turn), (0, 0, -turn)):
                if abs(tr.rotation + d[2] - rot) > max_turn:
                    continue
                # turn about the plan centre so a turn does not also move it
                (cx, cy), = tr([c])
                cand = _about(c, tr.rotation + d[2], (cx + d[0], cy + d[1]))
                if cost(cand) < cost(tr) - 1e-9:
                    tr, moved = cand, True
    return tr


def from_points(points: list[dict]) -> Transform:
    """Turn-and-move transform from two {plan:{x,y}, model:{x,y}} pairs (plan in metres at the sheet's scale). The
    scale stays 1: two hand-clicked points are never accurate enough to set it, and the sheet already gives it. The
    plan's first point lands on the model's first point, turned so the two lines from point 1 to point 2 agree."""
    (p1, m1), (p2, m2) = [((q["plan"]["x"], q["plan"]["y"]), (q["model"]["x"], q["model"]["y"])) for q in points]
    vp, vm = np.subtract(p2, p1), np.subtract(m2, m1)
    if np.hypot(*vp) < 1e-6 or np.hypot(*vm) < 1e-6:
        raise ValueError("The two points must be apart.")
    rot = math.degrees(math.atan2(vm[1], vm[0]) - math.atan2(vp[1], vp[0]))
    tr = Transform(1, rot, 0, 0)
    (x, y), = tr([(np.add(p1, p2)) / 2])  # midpoints agree, so a click error is shared by both ends
    mid = np.add(m1, m2) / 2
    return Transform(1, rot, mid[0] - x, mid[1] - y)


def refine(f: PlanFeatures, model: list, tr: Transform) -> Transform:
    """Settle a hand-placed fit onto the model's walls: the clicked points are close (within ~1-2 m and a few degrees),
    so a local search finishes the job. Returns tr unchanged when the model has no walls."""
    walls = [o for o in model if o.kind == "wall"]
    plan_pts = _sample(f.outline + ([np.array(f.core.exterior.coords)] if f.core is not None else []))
    if not walls or not len(plan_pts):
        return tr
    dist = Field(_sample([_box_ring(w) for w in walls]))
    done = _descend(tr, plan_pts.mean(0), lambda t: float(dist(t(plan_pts)).mean()), max_turn=5)
    outline = _sample(f.outline)
    # kept only when the lease line then lies on the walls; otherwise (a plan of another store) the user's clicks stand
    return done if len(outline) and float(np.median(dist(done(outline)))) <= MAX_OUTLINE_MEDIAN else tr


def _tie_cost(tr: Transform, f: PlanFeatures, model_open: np.ndarray, escalators: np.ndarray) -> Optional[float]:
    """How far the plan's openings fall from the model's, plus how far the model's escalators fall outside the core."""
    costs = []
    plan_open = f.openings + [c for _, c in f.markers]
    if plan_open and len(model_open):
        po = tr(plan_open)
        costs.append(np.mean(np.min(np.linalg.norm(po[:, None] - model_open[None], axis=2), axis=1)))
    if f.core is not None and len(escalators):
        core = Polygon(tr(np.array(f.core.exterior.coords)))
        costs.append(np.mean([core.distance(Point(e)) for e in escalators]))
    return sum(costs) if costs else None


def align(f: PlanFeatures, model: list) -> tuple[Optional[Transform], Optional[float], bool]:
    """(transform, fit error in m, decided). The transform is None when the model has nothing to match."""
    walls = [o for o in model if o.kind == "wall"]
    plan_pts = _sample(f.outline + ([np.array(f.core.exterior.coords)] if f.core is not None else []))
    if not walls or not len(plan_pts):
        return None, None, False
    model_pts = _sample([_box_ring(w) for w in walls])
    dist = Field(model_pts)
    c = plan_pts.mean(0)
    coarse = plan_pts[:: max(1, len(plan_pts) // 400)]
    cost = lambda tr, pts=plan_pts: float(dist(tr(pts)).mean())
    lo, hi = model_pts.min(0), model_pts.max(0)
    gx, gy = np.meshgrid(np.arange(lo[0], hi[0] + 1, 1.0), np.arange(lo[1], hi[1] + 1, 1.0))
    grid = np.stack([gx.ravel(), gy.ravel()], 1)
    best = []
    for rot in (0, 90, 180, 270):
        base = _about(c, rot, (0, 0))(coarse)  # plan centre at the origin
        costs = np.array([dist(base + t).mean() for t in grid])
        t = grid[int(np.argmin(costs))]
        tr = _descend(_about(c, rot, t), c, cost)
        best.append((cost(tr), tr))
    best.sort(key=lambda b: b[0])
    model_open = np.array([(o.x, o.y) for o in model if o.kind in ("door", "entrance", "exit") and o.source != "escalator"]).reshape(-1, 2)
    escalators = np.array([(o.x, o.y) for o in model if o.kind == "entrance" and o.source == "escalator"]).reshape(-1, 2)
    close = [b for b in best if b[0] - best[0][0] < TIE]
    decided = len(close) == 1
    tr = best[0][1]
    if not decided:
        ties = [(_tie_cost(b[1], f, model_open, escalators), b[1]) for b in close]
        if all(t is not None for t, _ in ties):
            ties.sort(key=lambda t: t[0])
            decided = ties[1][0] - ties[0][0] >= 0.5  # openings / core clearly agree with one turn
            tr = ties[0][1]
    near_model = dist(tr(plan_pts))
    outline = _sample(f.outline)
    on_walls = len(outline) > 0 and float(np.median(dist(tr(outline)))) <= MAX_OUTLINE_MEDIAN
    # a plan of the same store spans most of the model (right pairs 0.71-1.0; N1 in S1's corner 0.5); a model with a far
    # larger surround (a whole mall level) would need the plan's outline matched to a part of it instead.
    pb, mb = box(*tr(plan_pts).min(0), *tr(plan_pts).max(0)), box(*model_pts.min(0), *model_pts.max(0))
    same_store = pb.intersection(mb).area >= MIN_OVERLAP * pb.union(mb).area
    return tr, round(float(np.median(near_model)), 2), decided and on_walls and same_store


def fit_error(f: PlanFeatures, model: list, tr: Transform) -> Optional[float]:
    walls = [o for o in model if o.kind == "wall"]
    plan_pts = _sample(f.outline + ([np.array(f.core.exterior.coords)] if f.core is not None else []))
    if not walls or not len(plan_pts):
        return None
    return round(float(np.median(Field(_sample([_box_ring(w) for w in walls]))(tr(plan_pts)))), 2)
