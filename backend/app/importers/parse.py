"""parse(bytes, fileName) → RawPrimitives. Dispatches on content, not extension."""
import logging
import math

from app.models import Raster, RawPrimitives, Source, Units

from . import dxf, ocr, pdf, png, svg
from .common import MAX_BYTES, ImportFailure, _length, bounds_of, drop_outliers, finish, sniff

log = logging.getLogger(__name__)


def parse(data: bytes, file_name: str) -> RawPrimitives:
    if len(data) > MAX_BYTES:
        raise ImportFailure(413, "The file is larger than 25 MB.")
    kind = sniff(data)
    try:
        return _parse(kind, data, file_name)
    except ImportFailure:
        raise
    except Exception:
        log.exception("parse failed for %s", file_name)
        raise ImportFailure(422, f"The {kind.upper()} file could not be read. It may be damaged.")


def _parse(kind: str, data: bytes, file_name: str) -> RawPrimitives:
    raster, page, img, segs = None, None, None, ()
    if kind == "dxf":
        prims, units, warnings = dxf.parse_dxf(data)
    elif kind == "svg":
        prims, units, warnings = svg.parse_svg(data)
    elif kind == "pdf":
        page = 0
        prims, units, warnings, img = pdf.parse_pdf(data, page)
    else:
        prims, units, warnings, img = [], ("px", None, png.paper_per_px(data)), [], png.decode(data)
    if img is not None:
        texts = ocr.read_text(img)  # text only: mapping never makes geometry from it
        prims = png.trace(img) + texts
        segs = png.hairlines(img, [t for t in texts if any(c.isdigit() for c in t.text)])  # lines for the labels
        raster = Raster(pxWidth=img.shape[1], pxHeight=img.shape[0])
    # Only DXF units are real-world; SVG pt/mm are paper units, where "1 mm" and "1 m cells" would be wrong.
    mpu = units[1] if kind == "dxf" else None
    tiny = 0.001 / mpu if mpu else 0  # < 1 mm: tessellation dust (BASE MODEL: 10% of its lines)
    prims = [p for p in prims if p.type not in ("line", "polyline", "polygon", "arc") or _length(p) > tiny]
    if mpu:
        prims, dropped = drop_outliers(prims, 1 / mpu)
        if dropped:
            warnings.append(f"Dropped {dropped} items far from the drawing.")
    prims = finish(prims, pair_labels=kind != "dxf", extra_segs=segs)  # DXF has real DIMENSION entities
    if not prims:
        warnings.append("No drawing geometry was found in this file.")
    else:
        _round(prims)
    return RawPrimitives(
        source=Source(type=kind, fileName=file_name, page=page),
        units=Units(name=units[0], metresPerUnit=units[1], paperMetresPerUnit=units[2] if len(units) > 2 else None),
        bounds=bounds_of(prims),
        primitives=prims,
        raster=raster,
        warnings=warnings,
    )


def _round(prims: list) -> None:
    """Round coordinates to 1e-7 of the drawing extent (0.01 mm on a 100 m plan) to shrink the payload."""
    b = bounds_of(prims)
    extent = max(b.maxX - b.minX, b.maxY - b.minY)
    if extent <= 0:
        return
    nd = max(0, math.ceil(-math.log10(extent * 1e-7)))

    def r(pts):
        return [(round(x, nd), round(y, nd)) for x, y in pts]

    for p in prims:
        if p.points:
            p.points = r(p.points)
        if p.holes:
            p.holes = [r(h) for h in p.holes]
        if p.center:
            p.center = r([p.center])[0]
