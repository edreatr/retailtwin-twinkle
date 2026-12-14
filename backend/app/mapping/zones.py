"""Zones: closed areas on a room/zone/category layer, tinted areas, or large filled areas, named by the text inside them."""
import math
import re
from typing import Optional

from shapely.geometry import Point
from shapely.ops import unary_union

from app.models import Primitive

from .geom import is_pastel, is_saturated, is_solid, is_tint, shape, text_pos
from .words import split_run_together

ZONE_LAYER = re.compile(r"ROOM|ZONE|AREA|SPACE|^CATEGOR|DEPARTMENT", re.I)
CATEGORY_LAYER = re.compile(r"^CATEGOR(?:Y|IES)[-_ ]+(.+)$", re.I)  # CATEGORY_SKINCARE -> "Skincare"
AREA_TEXT = re.compile(r"^\s*([\d.,]+)\s*(m²|m2|sq\.?\s?m|㎡)\s*$", re.I)
# Numbers, lengths, areas and sizes ("1.20 × 1.20 m", "1.2m x 0.45m") are never zone names.
NUMBERISH = re.compile(r"^[\d\s.,:/%°'\"×*x-]*((mm|cm|m)\s*[×*x][\d\s.,]*)?(mm|cm|m|m²|m2)?$", re.I)
# Nor are drawing tags: column, door, fixture ids such as C01, G-01, WS-02, POS-01.
TAG = re.compile(r"^[A-Z]{1,4}[-_ ]?\d{1,4}[A-Z]?$", re.I)
# Area labels ("GROSS: 753 SQFT", "NLA 40 m²") give a zone's area, never its name.
AREA_LABEL = re.compile(r"\b(GROSS|NETT?|NLA|GFA|SQ\.?\s?FT|SQFT|SF|SQ\.?\s?M|SQM)\b", re.I)
SQFT = re.compile(r"(\d[\d,]*(?:\.\d+)?)\s*(?:SQ\.?\s?FT|SQFT|SF)\b", re.I)
SQFT_M2 = 0.09290304
AREA_OFF = 0.05  # a drawn area further than this from its label is flagged (areaCheck)
MIN_TINT_M2 = 4  # a smaller tinted shape is a fixture, not a zone
RASTER_CONF = 0.55  # traced zones are always "(check)"
# A numbered zone label, "Zone 3 · Grocery aisles" (OCR may lose the spaces and read the dot as junk): the zone's own name.
ZONE_NO = re.compile(r"^\s*zone\s*\d+\s*[\W_]*\s*", re.I)


def display(name: str) -> str:
    """Drawn text kept as written, but all-caps is title-cased ("MEN'S GROOMING" -> "Men's Grooming"). A short
    one-word acronym ("BOH") stays upper case. A "Zone 3 · " number prefix goes: the name is what follows it. Store
    words that text reading ran together get their space back ("GROCERYAISLES" -> "Grocery Aisles")."""
    rest = ZONE_NO.sub("", name)
    name = " ".join(split_run_together((rest if re.search(r"[^\W\d_]{2}", rest) else name).replace("\ufffd", " ")).split())
    name = re.sub(r",(?=\S)", ", ", re.sub(r"\s*&\s*", " & ", name))
    if not name.isupper() or (len(name) <= 3 and name.isalpha()):
        return name
    return re.sub(r"[^\W\d_]+(?:'[^\W\d_]+)?", lambda m: m[0].capitalize(), name)


def label_m2(text: str) -> Optional[float]:
    """The area an area label states, in m² ("GROSS: 1,709 SQFT", "40.5 m²"), else None."""
    if m := SQFT.search(text):
        return float(m[1].replace(",", "")) * SQFT_M2
    if m := AREA_TEXT.match(text):
        return float(m[1].replace(",", ""))
    return None


def _label(first: Primitive, pool: list[Primitive]) -> str:
    """The label's text: `first` joined with the runs of the same size stacked directly above or below it, top to
    bottom (P1 "MAKE UP PRESTIGE" / "BRAND SPA")."""
    size, (x0, y0) = first.fontSize or 0, text_pos(first)
    a = math.radians(first.angle or 0)
    ux, uy = math.cos(a), math.sin(a)

    def off(t):  # (along, across) the first line's reading direction
        dx, dy = text_pos(t)[0] - x0, text_pos(t)[1] - y0
        return dx * ux + dy * uy, -dx * uy + dy * ux

    lines = [first]
    for t in sorted(pool, key=lambda t: abs(off(t)[1])):
        along, across = off(t)
        overlap = 0.3 * size * (len(t.text.strip()) + len(first.text.strip()))  # half widths: lines share some width
        if (t is first or not size or abs((t.fontSize or 0) - size) > 0.1 * size or abs(along) > overlap
                or abs((t.angle or 0) - (first.angle or 0)) > 1):
            continue
        if min(abs(across - off(q)[1]) for q in lines) <= 1.6 * size:
            lines.append(t)
    return " ".join(t.text.strip() for t in sorted(lines, key=lambda t: off(t)[1]))


def find_zones(prims: list[Primitive], walls_polys) -> tuple[list[tuple], set[str]]:
    """Returns [(polygon, name, confidence, suggested category, (drawn m², label m²) or None)] and the used ids."""
    texts = [t for t in prims if t.type == "text" and text_pos(t) and (t.text or "").strip()]
    cands, bits = [], []  # bits: small unlabelled coloured fills, kept only to rejoin the zone they were split from
    for p in prims:
        poly = shape(p)
        if poly is None or poly.area < 1:
            continue
        raster = p.layer == "RASTER"
        on_layer = bool(p.layer and ZONE_LAYER.search(p.layer))
        bit = False
        if raster:
            if not (poly.area >= MIN_TINT_M2 and (is_pastel(p.fill) or is_tint(p.fill))):
                continue
        elif not on_layer and (p.layer or not ((is_tint(p.fill) and poly.area >= MIN_TINT_M2) or (is_solid(p.fill) and poly.area > 10))):
            if p.layer or not is_saturated(p.fill):  # grey/black bits are ink: columns, wall pieces
                continue
            bit = True
        if not on_layer and walls_polys is not None and poly.intersection(walls_polys).area > 0.5 * poly.area:
            continue
        def naming(area):
            inside = [t for t in texts if area.contains(Point(text_pos(t)))]
            return inside, [t for t in inside if not NUMBERISH.match(t.text) and not TAG.match(t.text.strip())
                            and not AREA_LABEL.search(t.text) and len(re.findall(r"[^\W\d_]", t.text)) >= 2]  # a stray letter (OCR, grid) names nothing
        inside, names = naming(poly)
        if raster and not any(ZONE_NO.match(t.text) for t in names):
            # A traced zone's outline can bend round a counter its label sits on: look across its hull too.
            hull_inside, hull_names = naming(poly.convex_hull)
            if any(ZONE_NO.match(t.text) for t in hull_names):
                inside, names = hull_inside, hull_names
        if bit:
            if not inside:
                bits.append((poly, p))
            continue
        cands.append([poly, p, raster, on_layer, inside, names])
    used = set()
    for poly, p in bits:  # an unlabelled strip of a zone's fill joins the labelled neighbour it shares most edge with
        edge = lambda c: poly.buffer(0.05).intersection(c[0].exterior).length if c[5] and c[1].fill == p.fill else 0
        best = max(cands, key=edge, default=None)
        if best and edge(best) > 0:
            merged = unary_union([best[0], poly]).buffer(0.05, join_style="mitre").buffer(-0.05, join_style="mitre")
            if merged.geom_type == "Polygon":
                best[0] = merged
                used.add(p.id)
    out = []
    for poly, p, raster, on_layer, inside, names in cands:
        c = poly.centroid
        # Text on the zone's own layer first, then a LABEL layer, then the text nearest the middle.
        names.sort(key=lambda t: (not ZONE_NO.match(t.text), t.layer != p.layer or p.layer is None,
                                  not re.search("LABEL", t.layer or "", re.I), Point(text_pos(t)).distance(c)))
        name = display(_label(names[0], names)) if names else None
        cat = CATEGORY_LAYER.match(p.layer or "")
        suffix = display(cat.group(1).replace("_", " ")) if cat else None
        # The suggestion is the label when it mentions the layer's category ("Cafe / Wellness" on CATEGORY_CAFE),
        # else the layer's category, else the label. It is only offered, never applied.
        suggestion = name if name and (not suffix or suffix.lower() in name.lower()) else suffix
        conf = RASTER_CONF if raster else 0.9 if on_layer and names else 0.75 if names else 0.6
        label = next((m2 for t in inside if (m2 := label_m2(t.text))), None)
        if label and abs(label - poly.area) <= 0.02 * poly.area:
            conf += 0.05
        check = (poly.area, label) if label and abs(poly.area - label) > AREA_OFF * label else None
        out.append((poly, name, min(conf, 1.0), suggestion, check))
        used.add(p.id)
        used.update(t.id for t in names[:1])
    # One zone drawn twice (a DXF hatch and its boundary polyline, a PDF fill and its stroke): keep the surer one.
    kept = []
    for z in sorted(out, key=lambda z: (z[1] is None, -z[2])):
        if not any(z[0].intersection(k[0]).area >= 0.9 * max(z[0].area, k[0].area) for k in kept):
            kept.append(z)
    return [z for z in out if any(z is k for k in kept)], used
