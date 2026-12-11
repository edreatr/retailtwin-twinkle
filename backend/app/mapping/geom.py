"""Small geometry helpers shared by the mapping rules. All values are metres, y down, rotation clockwise degrees."""
import math
import re
from dataclasses import dataclass
from typing import Optional

from shapely.geometry import LineString, Polygon

from app.models import Primitive


@dataclass
class Box:
    """Oriented box, the same shape as a FloorPlanObject: width along `rot`, depth across it."""

    cx: float
    cy: float
    w: float
    d: float
    rot: float
    conf: float = 0.0
    kind: str = "wall"
    fill: Optional[str] = None
    layer: Optional[str] = None
    src: Optional[str] = None  # primitive id
    line: bool = False  # drawn as a single line: the line is the wall, its thickness is assumed
    name: Optional[str] = None  # a more specific name than the kind's (e.g. "Checkout counter")

    @property
    def dir(self) -> tuple[float, float]:
        r = math.radians(self.rot)
        return math.cos(r), math.sin(r)

    @property
    def ends(self) -> tuple[tuple[float, float], tuple[float, float]]:
        ux, uy = self.dir
        h = self.w / 2
        return (self.cx - ux * h, self.cy - uy * h), (self.cx + ux * h, self.cy + uy * h)

    @property
    def poly(self) -> Polygon:
        ux, uy = self.dir
        hw, hd = self.w / 2, self.d / 2
        return Polygon([(self.cx + sx * ux * hw - sy * uy * hd, self.cy + sx * uy * hw + sy * ux * hd)
                        for sx, sy in ((-1, -1), (1, -1), (1, 1), (-1, 1))])


def snap_rot(deg: float) -> float:
    r = deg % 180
    for a in (0, 90, 180):
        if abs(r - a) < 0.5:
            return float(a % 180)
    return r


def box_from_rect(rect: Polygon, **kw) -> Box:
    """Box from a 4-corner rectangle (e.g. shapely's minimum_rotated_rectangle)."""
    c = list(rect.exterior.coords)[:4]
    e1 = (c[1][0] - c[0][0], c[1][1] - c[0][1])
    e2 = (c[2][0] - c[1][0], c[2][1] - c[1][1])
    l1, l2 = math.hypot(*e1), math.hypot(*e2)
    long_e = e1 if l1 >= l2 else e2
    ctr = rect.centroid
    return Box(ctr.x, ctr.y, max(l1, l2), min(l1, l2), snap_rot(math.degrees(math.atan2(long_e[1], long_e[0]))), **kw)


def min_box(poly: Polygon, **kw) -> tuple[Box, float]:
    """Min-area box and how much of it the shape fills (1.0 = a true rectangle)."""
    rect = poly.minimum_rotated_rectangle
    if rect.geom_type != "Polygon" or rect.area <= 0:
        return Box(poly.centroid.x, poly.centroid.y, 0, 0, 0, **kw), 0.0
    return box_from_rect(rect, **kw), poly.area / rect.area


def shape(p: Primitive) -> Optional[Polygon]:
    """Closed polygon of a primitive, with holes; None if it is not a valid closed shape."""
    if not p.points or len(p.points) < 3:
        return None
    # A polyline that ends where it starts is closed too (SVG/PDF outlines often are).
    closed = p.type == "polygon" or (p.type == "polyline" and (p.closed or (len(p.points) >= 4 and p.points[0] == p.points[-1])))
    if not closed:
        return None
    poly = Polygon(p.points, p.holes or [])
    if not poly.is_valid:
        poly = poly.buffer(0)
    return poly if poly.geom_type == "Polygon" and poly.area > 0 else None


def segments(p: Primitive) -> list[LineString]:
    """Open line work as 2-point segments (closed shapes are handled as polygons)."""
    if p.type not in ("line", "polyline") or not p.points or shape(p) is not None:
        return []
    return [LineString([a, b]) for a, b in zip(p.points, p.points[1:]) if a != b]


def text_pos(p: Primitive) -> Optional[tuple[float, float]]:
    if p.center:
        return p.center
    return p.points[0] if p.points else None


_RGBA = re.compile(r"rgba?\(\s*([\d.]+)[ ,]+([\d.]+)[ ,]+([\d.]+)(?:[ ,/]+([\d.]+%?))?\s*\)", re.I)


def colour(fill: Optional[str]) -> Optional[tuple[tuple[float, float, float], float]]:
    """(rgb 0-255, alpha 0-1) or None for no fill."""
    if not fill or fill.lower() in ("none", "transparent"):
        return None
    f = fill.strip()
    if f.startswith("#") and len(f) in (4, 7, 9):
        h = "".join(ch * 2 for ch in f[1:]) if len(f) == 4 else f[1:]
        a = int(h[6:8], 16) / 255 if len(h) == 8 else 1.0
        return (int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16)), a
    m = _RGBA.match(f)
    if m:
        a = m.group(4)
        alpha = 1.0 if a is None else (float(a[:-1]) / 100 if a.endswith("%") else float(a))
        return (float(m.group(1)), float(m.group(2)), float(m.group(3))), alpha
    return (0, 0, 0), 1.0  # named colour: treat as an opaque ink


def is_solid(fill: Optional[str]) -> bool:
    """Opaque, non-white fill: what wall bands and fixtures are drawn with."""
    c = colour(fill)
    return c is not None and c[1] >= 0.5 and min(c[0]) < 240


def is_tint(fill: Optional[str]) -> bool:
    c = colour(fill)
    return c is not None and 0 < c[1] < 0.5


def is_pastel(fill: Optional[str]) -> bool:
    """Light, clearly coloured: how a translucent zone tint looks once flattened (PNG, PDF)."""
    c = colour(fill)
    return c is not None and 200 <= min(c[0]) < 245 and max(c[0]) - min(c[0]) >= 8


def is_saturated(fill: Optional[str]) -> bool:
    """A strong colour such as a glazing line (#247b93), not a grey."""
    c = colour(fill)
    return c is not None and max(c[0]) - min(c[0]) >= 60


def is_white(fill: Optional[str]) -> bool:
    c = colour(fill)
    return c is not None and min(c[0]) >= 240


def local(b: Box, pt: tuple[float, float]) -> tuple[float, float]:
    """(along, across) offsets of a point in the box's frame."""
    dx, dy = pt[0] - b.cx, pt[1] - b.cy
    ux, uy = b.dir
    return dx * ux + dy * uy, -dx * uy + dy * ux


def near(a: tuple[float, float], b: tuple[float, float]) -> float:
    return math.hypot(a[0] - b[0], a[1] - b[1])

