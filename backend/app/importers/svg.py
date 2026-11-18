"""SVG → primitives (svgelements). Coordinates are viewBox user units, y down."""
import io
import math
import re

import svgelements as se

from app.models import Primitive

from .common import METRES, ImportFailure, bounds_of, drop_page_background, text_centre

CURVE_STEPS = 12
# Ids that drawing tools generate (Matplotlib patch_12/line2d_3/axes_1, Illustrator g12/path34/Layer_1): not layer names.
AUTO_ID = re.compile(r"^(figure|axes|patch|line2d|text|g|path|rect|polygon|polyline|line|circle|ellipse|use|layer|group"
                     r"|legend|xtick|ytick|matplotlib\.axis|\w*collection)[_-]?\d+$", re.I)
GLYPH = re.compile(r"^[A-Za-z][\w.-]*-([0-9a-f]{2,})$")  # Matplotlib font glyph defs: DejaVuSans-41, DejaVuSans-Bold-2e
XLINK_HREF = "{http://www.w3.org/1999/xlink}href"


def _colour(c) -> str | None:
    if c is None or c.value is None or c.alpha == 0:
        return None
    return c.hexrgb if c.alpha == 255 else f"rgba({c.red},{c.green},{c.blue},{c.alpha / 255:.3g})"


def _flatten(path: se.Path, inv: se.Matrix) -> list[tuple[list, bool]]:
    """Each subpath → (points, closed), curves sampled, in user units."""
    out = []
    for sub in path.as_subpaths():
        pts, closed = [], False
        for seg in se.Path(sub):
            if isinstance(seg, se.Move):
                pts.append(seg.end)
            elif isinstance(seg, se.Close):
                closed = True
            elif isinstance(seg, se.Line):
                pts.append(seg.end)
            else:
                pts += [seg.point(i / CURVE_STEPS) for i in range(1, CURVE_STEPS + 1)]
        pts = [tuple(inv.point_in_matrix_space(p)) for p in pts if p is not None]
        if closed and len(pts) > 1 and pts[0] == pts[-1]:
            pts.pop()
        if len(pts) > 1:
            out.append((pts, closed))
    return out


def _clip_box(svg: se.SVG, node, inv: se.Matrix):
    ref = re.match(r"url\(#([^)]+)\)", str(node.values.get("clip-path") or ""))
    clip = svg.get_element_by_id(ref.group(1)) if ref else None
    if clip is None:
        return None
    pts = [q for el in clip if isinstance(el, se.Shape) for sub, _ in _flatten(se.Path(el), inv) for q in sub]
    if not pts:
        return None
    xs, ys = zip(*pts)
    return (min(xs), min(ys), max(xs), max(ys))


def _outside(p: Primitive, box) -> bool:
    if box is None:
        return False
    b = bounds_of([p])
    return b.maxX < box[0] or b.minX > box[2] or b.maxY < box[1] or b.minY > box[3]


def _shape(el, inv: se.Matrix, scale: float, layer) -> list[Primitive]:
    fill, stroke = _colour(el.fill), _colour(el.stroke)
    if fill is None and stroke is None:
        return []
    kw = {"fill": fill, "stroke": stroke, "strokeWidth": el.stroke_width * scale if stroke else None,
          "layer": layer}
    if isinstance(el, (se.Circle, se.Ellipse)) and math.isclose(el.rx, el.ry, rel_tol=1e-3) and el.rx > 0:
        c = tuple(inv.point_in_matrix_space((el.cx, el.cy)))
        return [Primitive(id="", type="circle", center=c, radius=el.rx * scale, **kw)]
    out = []
    for pts, closed in _flatten(se.Path(el), inv):
        if not closed and len(pts) == 2:
            out.append(Primitive(id="", type="line", points=pts, **kw))
        else:
            out.append(Primitive(id="", type="polygon" if closed else "polyline", points=pts, closed=closed, **kw))
    return out


def _text(el: se.Text, inv: se.Matrix, layer) -> list[Primitive]:
    fill = _colour(el.fill)
    if fill is None or not (el.text or "").strip():
        return []  # stroke-only text is a halo
    m = se.Matrix(el.transform) * inv
    x, y = m.point_in_matrix_space((el.x, el.y))
    x2, y2 = m.point_in_matrix_space((el.x + 1, el.y))
    angle = math.degrees(math.atan2(y2 - y, x2 - x))
    size = (el.font_size or 16) * math.hypot(x2 - x, y2 - y)
    text = el.text.strip()
    return [Primitive(id="", type="text", text=text, fontSize=size, angle=angle, fill=fill, layer=layer,
                      points=[text_centre(x, y, angle, size, text, el.anchor or "start")])]


def _glyph_text(glyphs: list, inv: se.Matrix, layer) -> list[Primitive]:
    """Matplotlib draws each string as glyph <use>s (href "#DejaVuSans-32": hex codepoint after the last '-')
    with transform translate(x y) rotate(a) scale(s -s), font size = 100 s. One run → one text primitive:
    `points` = 4 corners of the run's box (ink length × em height), `center` = its middle."""
    text = "".join(chr(int(GLYPH.match(h).group(1), 16)) for _, h in glyphs)
    if not text.strip():
        return []
    m = se.Matrix(glyphs[0][0].transform) * inv
    (ox, oy), (px, py) = m.point_in_matrix_space((0, 0)), m.point_in_matrix_space((1, 0))
    size = 100 * math.hypot(px - ox, py - oy)
    ux, uy = (px - ox) / (size / 100), (py - oy) / (size / 100)
    along = [0.0]
    for el, _ in glyphs:
        if (b := el.bbox()) is not None:
            for x, y in ((b[0], b[1]), (b[2], b[3]), (b[0], b[3]), (b[2], b[1])):
                qx, qy = inv.point_in_matrix_space((x, y))
                along.append((qx - ox) * ux + (qy - oy) * uy)
    a0, a1 = min(along), max(along)
    corners = [(ox + ux * a + uy * b, oy + uy * a - ux * b) for a, b in
               ((a0, -0.2 * size), (a1, -0.2 * size), (a1, 0.8 * size), (a0, 0.8 * size))]  # (uy, -ux) points up
    return [Primitive(id="", type="text", text=text.strip(), fontSize=size, angle=math.degrees(math.atan2(uy, ux)),
                      layer=layer, points=corners, center=tuple(sum(c) / 4 for c in zip(*corners)))]


def _walk(svg, node, inv, scale, clip, layer, out):
    """Depth-first; a group's id (or inkscape:label) becomes the layer of everything inside it."""
    glyphs = []
    for el in node:
        if el.values.get("display") == "none" or el.values.get("visibility") == "hidden":
            continue
        own = _clip_box(svg, el, inv) if isinstance(el, se.SVGElement) else None
        box = own or clip
        href = (el.values.get(XLINK_HREF) or el.values.get("href") or "").lstrip("#") if isinstance(el, se.Use) else ""
        if GLYPH.match(href):
            glyphs.append((el, href))  # text drawn as glyph outlines is never geometry, but it is text
            continue
        if isinstance(el, (se.Group, se.Use)):
            name = el.values.get("{http://www.inkscape.org/namespaces/inkscape}label") or el.values.get("id")
            _walk(svg, el, inv, scale, box, layer if name is None or AUTO_ID.match(name) else name, out)
        elif isinstance(el, se.Text):
            out += [p for p in _text(el, inv, layer) if not _outside(p, box)]
        elif isinstance(el, se.Shape):
            out += [p for p in _shape(el, inv, scale, layer) if not _outside(p, box)]
    if glyphs:
        out += _glyph_text(glyphs, inv, layer)


def parse_svg(data: bytes) -> tuple[list[Primitive], tuple, list[str]]:
    head = data[:65536].lower()
    # The standard SVG 1.1 DOCTYPE (Matplotlib, Illustrator) is harmless; entities and internal subsets are not.
    if b"<!entity" in head or re.search(rb"<!doctype[^>\[]*\[", head):
        raise ImportFailure(422, "SVG files with entities or an internal DOCTYPE subset are not supported. Export a plain SVG.")
    data = re.sub(rb"<path\b(?![^>]*\sd\s*=)", b'<path d=""', data)  # svgelements crashes on a <path> without d (empty glyphs)
    try:
        svg = se.SVG.parse(io.BytesIO(data), reify=True)
    except Exception as exc:
        raise ImportFailure(422, f"The SVG file could not be read ({exc}).")
    vb = svg.viewbox
    inv = ~se.Matrix(svg.viewbox_transform) if vb is not None and svg.viewbox_transform else se.Matrix()
    scale = math.sqrt(abs(inv.determinant))
    out: list[Primitive] = []
    _walk(svg, svg, inv, scale, None, None, out)

    warnings, units = [], ("px", None, None)
    w = re.match(r"^\s*([\d.]+)\s*(mm|cm|m|in|pt)\s*$", str(svg.values.get("width") or ""))
    if w and vb is not None and vb.width:
        per_unit = float(w.group(1)) * (METRES.get(w.group(2)) or 0.0254 / 72) / vb.width
        # The width may be the real size (store_24x16: 28000mm) or the paper size; mapping decides. pt is always paper.
        units = (w.group(2), None if w.group(2) == "pt" else per_unit, per_unit)
        if w.group(2) != "pt":
            warnings.append(f"The SVG says it is {w.group(1)}{w.group(2)} wide. Check that this is the real size and not the paper size.")
    if vb is not None:
        out = drop_page_background(out, vb.width, vb.height)
    return out, units, warnings
