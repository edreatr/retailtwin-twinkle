"""Zones: closed areas on a room/zone/category layer, tinted areas, or large filled areas, named by the text inside them."""
import re

from shapely.geometry import Point

from app.models import Primitive

from .geom import is_pastel, is_solid, is_tint, shape, text_pos

ZONE_LAYER = re.compile(r"ROOM|ZONE|AREA|SPACE|^CATEGOR|DEPARTMENT", re.I)
CATEGORY_LAYER = re.compile(r"^CATEGOR(?:Y|IES)[-_ ]+(.+)$", re.I)  # CATEGORY_SKINCARE -> "Skincare"
AREA_TEXT = re.compile(r"^\s*([\d.,]+)\s*(m²|m2|sq\.?\s?m|㎡)\s*$", re.I)
# Numbers, lengths, areas and sizes ("1.20 × 1.20 m", "1.2m x 0.45m") are never zone names.
NUMBERISH = re.compile(r"^[\d\s.,:/%°'\"×*x-]*((mm|cm|m)\s*[×*x][\d\s.,]*)?(mm|cm|m|m²|m2)?$", re.I)
# Nor are drawing tags: column, door, fixture ids such as C01, G-01, WS-02, POS-01.
TAG = re.compile(r"^[A-Z]{1,4}[-_ ]?\d{1,4}[A-Z]?$", re.I)
MIN_TINT_M2 = 4  # a smaller tinted shape is a fixture, not a zone
RASTER_CONF = 0.55  # traced zones are always "(check)"


def display(name: str) -> str:
    """Drawn text kept as written, but all-caps is title-cased ("CAFE / WELLNESS" -> "Cafe / Wellness")."""
    name = " ".join(name.split())
    return name.title() if name.isupper() else name


def find_zones(prims: list[Primitive], walls_polys) -> tuple[list[tuple], set[str]]:
    """Returns [(polygon, name, confidence, suggested category)] and the used ids."""
    texts = [t for t in prims if t.type == "text" and text_pos(t) and (t.text or "").strip()]
    out, used = [], set()
    for p in prims:
        poly = shape(p)
        if poly is None or poly.area < 1:
            continue
        raster = p.layer == "RASTER"
        on_layer = bool(p.layer and ZONE_LAYER.search(p.layer))
        if raster:
            if not (poly.area >= MIN_TINT_M2 and (is_pastel(p.fill) or is_tint(p.fill))):
                continue
        elif not on_layer and (p.layer or not ((is_tint(p.fill) and poly.area >= MIN_TINT_M2) or (is_solid(p.fill) and poly.area > 10))):
            continue
        if not on_layer and walls_polys is not None and poly.intersection(walls_polys).area > 0.5 * poly.area:
            continue
        inside = [t for t in texts if poly.contains(Point(text_pos(t)))]
        names = [t for t in inside if not NUMBERISH.match(t.text) and not TAG.match(t.text.strip())
                 and len(re.findall(r"[^\W\d_]", t.text)) >= 2]  # a stray letter (OCR, grid) names nothing
        c = poly.centroid
        # Text on the zone's own layer first, then a LABEL layer, then the text nearest the middle.
        names.sort(key=lambda t: (t.layer != p.layer or p.layer is None, not re.search("LABEL", t.layer or "", re.I),
                                  Point(text_pos(t)).distance(c)))
        name = display(names[0].text) if names else None
        cat = CATEGORY_LAYER.match(p.layer or "")
        suffix = display(cat.group(1).replace("_", " ")) if cat else None
        # The suggestion is the label when it mentions the layer's category ("Cafe / Wellness" on CATEGORY_CAFE),
        # else the layer's category, else the label. It is only offered, never applied.
        suggestion = name if name and (not suffix or suffix.lower() in name.lower()) else suffix
        conf = RASTER_CONF if raster else 0.9 if on_layer and names else 0.75 if names else 0.6
        for t in inside:
            m = AREA_TEXT.match(t.text)
            if m and abs(float(m.group(1).replace(",", "")) - poly.area) <= 0.02 * poly.area:
                conf += 0.05
                break
        out.append((poly, name, min(conf, 1.0), suggestion))
        used.add(p.id)
        used.update(t.id for t in names[:1])
    return out, used
