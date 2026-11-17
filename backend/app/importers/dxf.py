"""DXF → primitives (ezdxf). Model space only; y is flipped so y points down."""
import io

import ezdxf
from ezdxf import colors, path, recover
from ezdxf.document import Drawing
from ezdxf.filemanagement import dxf_stream_info
from ezdxf.lldxf.encoding import decode_dxf_unicode, has_dxf_unicode
from ezdxf.lldxf.tagger import binary_tags_loader

from app.models import Primitive

from .common import ImportFailure, colour, label_metres

INSUNITS = {1: ("in", 0.0254), 2: ("ft", 0.3048), 4: ("mm", 0.001), 5: ("cm", 0.01), 6: ("m", 1.0)}
FLAT = 0.01  # flattening tolerance, file units


def _xy(v) -> tuple:
    return (float(v[0]), -float(v[1]))


def _stroke(e, doc) -> str | None:
    if e.dxf.hasattr("true_color"):
        return colour(tuple(c / 255 for c in colors.int2rgb(e.dxf.true_color)))
    aci = e.dxf.get("color", 256)
    if aci == 256 and doc.layers.has_entry(e.dxf.layer):
        aci = doc.layers.get(e.dxf.layer).color
    return colour(tuple(c / 255 for c in colors.aci2rgb(abs(aci)))) if 0 < abs(aci) < 256 else None


def _shape(pts: list, closed: bool, **kw) -> Primitive:
    if closed and len(pts) > 1 and pts[0] == pts[-1]:
        pts = pts[:-1]
    return Primitive(id="", type="polygon" if closed else "polyline", points=pts, closed=closed, **kw)


def _entity(e, doc, depth=0) -> list[Primitive]:
    t = e.dxftype()
    if t == "INSERT":
        return [p for v in e.virtual_entities() for p in _entity(v, doc, depth + 1)] if depth < 8 else []
    kw = {"layer": e.dxf.get("layer"), "stroke": _stroke(e, doc)}
    if t == "LINE":
        return [Primitive(id="", type="line", points=[_xy(e.dxf.start), _xy(e.dxf.end)], **kw)]
    if t in ("LWPOLYLINE", "POLYLINE", "SPLINE", "ELLIPSE"):
        if t == "POLYLINE" and not (e.is_2d_polyline or e.is_3d_polyline):
            return []  # polyface/mesh
        pts = [_xy(v) for v in path.make_path(e).flattening(FLAT)]
        closed = bool(getattr(e, "closed", False) or getattr(e, "is_closed", False)) or (
            len(pts) > 2 and pts[0] == pts[-1]
        )
        return [_shape(pts, closed, **kw)]
    if t == "CIRCLE":
        return [Primitive(id="", type="circle", center=_xy(e.dxf.center), radius=e.dxf.radius, **kw)]
    if t == "ARC":
        pts = [_xy(v) for v in path.make_path(e).flattening(FLAT)]
        # y-flip mirrors angles; sweep stays increasing from start to end.
        start, end = (-e.dxf.end_angle) % 360, (-e.dxf.start_angle) % 360
        return [Primitive(id="", type="arc", center=_xy(e.dxf.center), radius=e.dxf.radius,
                          startAngle=start, endAngle=end, points=pts, **kw)]
    if t in ("TEXT", "MTEXT"):
        if t == "TEXT":
            aligned = e.dxf.get("halign", 0) or e.dxf.get("valign", 0)
            at = e.dxf.align_point if aligned and e.dxf.hasattr("align_point") else e.dxf.insert
            text, size = e.plain_text(), e.dxf.height
        else:
            at, text, size = e.dxf.insert, e.plain_text(), e.dxf.char_height
        if not text.strip():
            return []
        return [Primitive(id="", type="text", points=[_xy(at)], text=text.strip(), fontSize=size,
                          angle=-e.dxf.get("rotation", 0.0), **kw)]
    if t == "HATCH":
        out = []
        for p in path.from_hatch(e):
            pts = [_xy(v) for v in p.flattening(FLAT)]
            if len(pts) > 2:
                out.append(_shape(pts, True, layer=kw["layer"], fill=kw["stroke"]))
        return out
    if t == "DIMENSION":
        try:
            value = float(e.get_measurement())
        except Exception:
            value = None
        label = e.dxf.get("text", "")
        dimtype = e.dxf.get("dimtype", 0) & 7
        ends = ("defpoint2", "defpoint3") if dimtype in (0, 1) else ("defpoint", "text_midpoint")
        pts = [_xy(e.dxf.get(k)) for k in ends if e.dxf.hasattr(k)]
        return [Primitive(id="", type="dimension", points=pts or None, measurement=value,
                          text=label if label not in ("", "<>") else None,
                          measurementM=label_metres(label), **kw)]
    return []


def _read(data: bytes) -> tuple[Drawing, list[str]]:
    """The fast strict reader first; ezdxf's recover mode (about 2× slower) only when the structure is broken."""
    try:
        if data.startswith(b"AutoCAD Binary DXF"):
            return Drawing.load(binary_tags_loader(data)), []
        enc = dxf_stream_info(io.StringIO(data[:65536].decode("cp1252", "ignore"), newline=None)).encoding
        text = data.decode(enc, "surrogateescape")
        if has_dxf_unicode(text):  # "\\U+00B2" escapes; recover mode decodes these itself
            text = decode_dxf_unicode(text)
        return ezdxf.read(io.StringIO(text, newline=None)), []  # newline=None: CRLF files
    except (ezdxf.DXFError, LookupError, ValueError):
        pass
    try:
        doc, auditor = recover.read(io.BytesIO(data))
    except ezdxf.DXFStructureError as exc:
        raise ImportFailure(422, f"The DXF file is damaged and could not be read ({exc}).")
    if not data.rstrip().endswith(b"EOF") and not len(doc.modelspace()):
        raise ImportFailure(422, "The DXF file is incomplete (it stops before the drawing). Export it again.")
    return doc, [f"The DXF had {len(auditor.errors)} errors; ezdxf repaired what it could."] if auditor.has_errors else []


def parse_dxf(data: bytes) -> tuple[list[Primitive], tuple, list[str]]:
    """Returns (primitives, (unitName, metresPerUnit), warnings)."""
    doc, warnings = _read(data)
    units = INSUNITS.get(doc.header.get("$INSUNITS", 0), (None, None))
    if units[0] is None:
        warnings.append("The DXF does not state its units ($INSUNITS). Enter a known dimension to set the scale.")
    prims = [p for e in doc.modelspace() for p in _entity(e, doc)]
    return prims, units, warnings
