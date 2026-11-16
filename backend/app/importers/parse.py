"""parse(bytes, fileName) → RawPrimitives. Dispatches on content, not extension."""
import logging

from app.models import Raster, RawPrimitives, Source, Units

from . import dxf, pdf, png, svg
from .common import MAX_BYTES, ImportFailure, bounds_of, finish, sniff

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
    raster, page, img = None, None, None
    if kind == "dxf":
        prims, units, warnings = dxf.parse_dxf(data)
    elif kind == "svg":
        prims, units, warnings = svg.parse_svg(data)
    elif kind == "pdf":
        page = 0
        prims, units, warnings, img = pdf.parse_pdf(data, page)
    else:
        prims, units, warnings, img = [], ("px", None), [], png.decode(data)
    if img is not None:
        prims = png.trace(img)
        raster = Raster(pxWidth=img.shape[1], pxHeight=img.shape[0])
        warnings.append("Images carry no scale. Enter a known dimension.")
    prims = finish(prims, pair_labels=kind != "dxf")  # DXF has real DIMENSION entities
    if not prims:
        warnings.append("No drawing geometry was found in this file.")
    return RawPrimitives(
        source=Source(type=kind, fileName=file_name, page=page),
        units=Units(name=units[0], metresPerUnit=units[1]),
        bounds=bounds_of(prims),
        primitives=prims,
        raster=raster,
        warnings=warnings,
    )
