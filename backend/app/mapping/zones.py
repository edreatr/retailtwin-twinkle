"""Zones: closed areas on a room/zone layer, tinted areas, or large filled areas, named by the text inside them."""
import re

from shapely.geometry import Point

from app.models import Primitive

from .geom import is_solid, is_tint, shape, text_pos

ZONE_LAYER = re.compile(r"ROOM|ZONE|AREA|SPACE", re.I)
AREA_TEXT = re.compile(r"^\s*([\d.,]+)\s*(m²|m2|sq\.?\s?m|㎡)\s*$", re.I)
# Numbers, lengths, areas and sizes ("1.20 × 1.20 m", "1.2m x 0.45m") are never zone names.
NUMBERISH = re.compile(r"^[\d\s.,:/%°'\"×*x-]*((mm|cm|m)\s*[×*x][\d\s.,]*)?(mm|cm|m|m²|m2)?$", re.I)


def find_zones(prims: list[Primitive], walls_polys) -> tuple[list[tuple], set[str]]:
    """Returns [(polygon, name, confidence)] and the used ids."""
    texts = [t for t in prims if t.type == "text" and text_pos(t)]
    out, used = [], set()
    for p in prims:
        poly = shape(p)
        if poly is None or poly.area < 1:
            continue
        on_layer = bool(p.layer and ZONE_LAYER.search(p.layer))
        if not on_layer and (p.layer or not (is_tint(p.fill) or (is_solid(p.fill) and poly.area > 10))):
            continue
        if not on_layer and walls_polys is not None and poly.intersection(walls_polys).area > 0.5 * poly.area:
            continue
        inside = [t for t in texts if poly.contains(Point(text_pos(t)))]
        names = [t for t in inside if not NUMBERISH.match(t.text or "")]
        c = poly.centroid
        names.sort(key=lambda t: (not re.search("LABEL", t.layer or "", re.I), Point(text_pos(t)).distance(c)))
        conf = 0.9 if on_layer and names else 0.75 if names else 0.6
        for t in inside:
            m = AREA_TEXT.match(t.text or "")
            if m and abs(float(m.group(1).replace(",", "")) - poly.area) <= 0.02 * poly.area:
                conf += 0.05
                break
        out.append((poly, names[0].text.strip() if names else None, min(conf, 1.0)))
        used.add(p.id)
        used.update(t.id for t in names[:1])
    return out, used
