"""PDF → primitives (pdfplumber), or a scanned page rendered with pypdfium2 and traced like a PNG."""
import io
import math

import numpy as np
import pdfplumber
import pypdfium2 as pdfium

from app.models import Primitive

from .common import ImportFailure, colour, drop_page_background, text_centre

CURVE_STEPS = 12
SCAN_DPI = 300
SCAN_MAX_PX = 6000
PT = 0.0254 / 72  # metres on paper per PDF point


def _rgb(c):
    if c is None or isinstance(c, str):
        return None
    c = c if isinstance(c, (tuple, list)) else (c,)
    if len(c) == 1:
        return (c[0],) * 3
    if len(c) == 3:
        return tuple(c)
    if len(c) == 4:  # CMYK
        k = c[3]
        return tuple((1 - x) * (1 - k) for x in c[:3])
    return None


def _flatten(path) -> list[tuple[list, bool]]:
    """pdfplumber path commands (already y-down) → subpaths of points."""
    subs, pts, closed = [], [], False
    for cmd in path:
        op = cmd[0]
        if op == "m":
            if len(pts) > 1:
                subs.append((pts, closed))
            pts, closed = [cmd[1]], False
        elif op == "l":
            pts.append(cmd[1])
        elif op == "c" and pts:
            p0, (p1, p2, p3) = pts[-1], cmd[1:4]
            for i in range(1, CURVE_STEPS + 1):
                t = i / CURVE_STEPS
                u = 1 - t
                pts.append(tuple(u**3 * a + 3 * u * u * t * b + 3 * u * t * t * c + t**3 * d
                                 for a, b, c, d in zip(p0, p1, p2, p3)))
        elif op == "h":
            closed = True
    if len(pts) > 1:
        subs.append((pts, closed))
    return subs


def _shapes(obj) -> list[Primitive]:
    fill = colour(_rgb(obj.get("non_stroking_color"))) if obj.get("fill") else None
    stroke = colour(_rgb(obj.get("stroking_color"))) if obj.get("stroke") else None
    if fill is None and stroke is None:
        return []
    kw = {"fill": fill, "stroke": stroke, "strokeWidth": obj.get("linewidth") if stroke else None}
    out = []
    for pts, closed in _flatten(obj.get("path") or [("m", p) if i == 0 else ("l", p) for i, p in enumerate(obj["pts"])]):
        pts = [(float(x), float(y)) for x, y in pts]
        if len(pts) > 2 and pts[0] == pts[-1]:
            pts.pop()
            closed = True
        if not closed and len(pts) == 2:
            out.append(Primitive(id="", type="line", points=pts, **kw))
        else:
            out.append(Primitive(id="", type="polygon" if closed else "polyline", points=pts, closed=closed, **kw))
    return out


def _texts(chars, page_h: float) -> list[Primitive]:
    """Group chars into strings: same direction and size, each char starting where the last one ended."""
    runs = []
    for ch in chars:
        a, b, _, _, e, f = ch["matrix"]
        size = ch["size"] if ch["upright"] else ch["x1"] - ch["x0"]  # pdfplumber's size is the advance when rotated
        prev = runs[-1] if runs else None
        if prev:
            pa, pb, pe, pf = prev["dir"] + prev["end"]
            if (abs(pa - a) < 1e-3 and abs(pb - b) < 1e-3 and abs(prev["size"] - size) < 0.1 * size
                    and math.hypot(e - pe, f - pf) < 0.5 * size):
                prev["text"] += ch["text"]
                prev["end"] = _advance(e, f, a, b, ch["adv"])
                continue
        runs.append({"text": ch["text"], "dir": (a, b), "size": size, "start": (e, f), "end": _advance(e, f, a, b, ch["adv"]),
                     "fill": colour(_rgb(ch.get("non_stroking_color")))})
    out = []
    for r in runs:
        text = r["text"].strip()
        if not text:
            continue
        (sx, sy), (ex, ey) = r["start"], r["end"]
        angle = math.degrees(math.atan2(-r["dir"][1], r["dir"][0]))  # y-down
        mid = ((sx + ex) / 2, page_h - (sy + ey) / 2)
        out.append(Primitive(id="", type="text", text=text, fontSize=r["size"], angle=angle, fill=r["fill"],
                             points=[text_centre(*mid, angle, r["size"], text, "middle")]))
    return out


def _advance(e, f, a, b, adv):
    return (e + adv * a, f + adv * b)  # pdfminer's adv is in text space: the char matrix scales it (e.g. 0.12)


def parse_pdf(data: bytes, page_no: int = 0) -> tuple[list[Primitive], tuple, list[str], np.ndarray | None]:
    """Returns (primitives, (unit name, metres per unit, paper metres per unit), warnings, scanned image or None)."""
    try:
        pdf = pdfplumber.open(io.BytesIO(data))
        pages = pdf.pages
    except Exception as exc:
        raise ImportFailure(422, f"The PDF file could not be read ({type(exc).__name__}).")
    if not pages:
        raise ImportFailure(422, "The PDF has no pages.")
    warnings = [f"The PDF has {len(pages)} pages; only page {page_no + 1} was read."] if len(pages) > 1 else []
    page = pages[min(page_no, len(pages) - 1)]
    w, h = float(page.width), float(page.height)
    vectors = page.rects + page.lines + page.curves
    if len(vectors) < 5 and any((i["x1"] - i["x0"]) * (i["bottom"] - i["top"]) >= 0.5 * w * h for i in page.images):
        scale = min(SCAN_DPI / 72, SCAN_MAX_PX / max(w, h))
        doc = pdfium.PdfDocument(data)
        img = doc[page.page_number - 1].render(scale=scale).to_numpy()
        warnings.append("This PDF page is a scanned image; walls and columns were traced from pixels.")
        return [], ("px", None, w * PT / img.shape[1]), warnings, img[:, :, :3].copy()
    prims = [p for o in vectors for p in _shapes(o)] + _texts(page.chars, h)
    prims = drop_page_background(prims, w, h)
    warnings.append(f"The PDF page is {w / 72 * 25.4:.0f} × {h / 72 * 25.4:.0f} mm; PDF points are paper units, not the real store.")
    return prims, ("pt", None, PT), warnings, None
