"""Scale resolution (PLAN §3 units rule): user > plausible file units > dimension labels > unknown."""
import re
import statistics
from typing import Callable, Optional

from app.models import Primitive, RawPrimitives, Scale

from .geom import near

_LABEL = re.compile(r"^\s*(\d+(?:[.,]\d+)?)\s*(mm|cm|m|ft|in|'|\")\s*$", re.I)
_TO_M = {"mm": 0.001, "cm": 0.01, "m": 1.0, "ft": 0.3048, "'": 0.3048, "in": 0.0254, '"': 0.0254}


def label_metres(text: Optional[str]) -> Optional[float]:
    m = _LABEL.match(text or "")
    return float(m.group(1).replace(",", ".")) * _TO_M[m.group(2).lower()] if m else None


def votes(prims: list[Primitive]) -> list[tuple[float, str]]:
    """(metresPerUnit, label) per dimension whose label reads as a length."""
    out = []
    for p in prims:
        if p.type != "dimension" or not p.points or len(p.points) < 2:
            continue
        length = near(p.points[0], p.points[-1])
        metres = p.measurementM or label_metres(p.text)
        if length > 0 and metres:
            out.append((metres / length, (p.text or f"{metres:g} m").strip()))
    return out


def _agree(a: float, b: float) -> bool:
    return abs(a - b) <= 0.02 * max(a, b)


def resolve(raw: RawPrimitives, user: Optional[float], dims: list[Primitive],
            plausible: Callable[[float], bool]) -> tuple[Scale, list[str]]:
    vs = votes(dims)
    med = statistics.median(v for v, _ in vs) if vs else None
    if user:
        return Scale(metresPerUnit=user, source="user", needsConfirmation=False, evidence="entered by the user"), []
    file_mpu = raw.units.metresPerUnit
    if file_mpu and plausible(file_mpu):
        s = Scale(metresPerUnit=file_mpu, source="file-units", needsConfirmation=False,
                  evidence=f"file units ({raw.units.name or 'unnamed'})")
        if med and not _agree(med, file_mpu):
            s.needsConfirmation = True
            return s, [f"The file units and the dimension labels disagree by more than 2% "
                       f"({', '.join(lbl for _, lbl in vs)}). Please confirm the scale."]
        return s, []
    if med:
        n_agree = sum(_agree(v, med) for v, _ in vs)
        labels = ", ".join(lbl for _, lbl in vs)
        warn = [] if n_agree == len(vs) else [f"Dimension labels disagree ({labels}); the median is suggested."]
        tail = f" ({n_agree} labels agree)" if len(vs) > 1 else ""
        return Scale(metresPerUnit=med, source="dimension-text", needsConfirmation=True,
                     evidence=labels + tail), warn
    return Scale(needsConfirmation=True), ["No scale found in the file. Enter a known dimension."]
