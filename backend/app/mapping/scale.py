"""Scale resolution (PLAN-4 §2.2): the user's value wins; otherwise every piece of scale evidence on the sheet becomes a
weighted candidate, candidates that agree within 2% are clustered, and the heaviest cluster is applied. With no evidence
the scale is assumed (decision 3). It is always applied; needsConfirmation only flags low confidence."""
import math
import re
import statistics

import shapely
from typing import Callable, Optional

from app.importers.common import label_metres
from app.models import Primitive, RawPrimitives, Scale, ScaleCandidate

from .geom import is_solid, is_tint, min_box, near, shape, text_pos
from .zones import label_m2

W_FILE, W_LABEL, W_LABEL_MORE, W_BAR, W_NOTATION, W_UNITS, W_ASSUMED = 0.95, 0.9, 0.05, 0.85, 0.6, 0.5, 0.2
LOW = 0.6  # below this the scale is flagged (needsConfirmation)
SHEET_LONG_M = {f"A{n}": 1.189 / 2 ** (n / 2) for n in range(5)}  # ISO A0-A4 long side
NAME = {"file-units": "file units", "dimension-text": "dimension labels", "scale-bar": "scale bar",
        "scale-notation": "scale notation", "units-text": "units text"}
# Text is matched with spaces removed and upper-cased: OCR drops spaces ("SCALE1:100@A3IUNITSMETRES").
BAR = re.compile(r"^(GRAPHICSCALE|SCALE)?:?0([-–—~])?(\d+(?:[.,]\d+)?)(MM|CM|M)$")
NOTATION = re.compile(r"(?<![\d.])(?<!\d:)1:(\d+(?:[.,]\d+)?)(?:@?(A[0-4]))?")
UNITS = re.compile(r"UNITS?:?(METRES|METERS|MILLIMETRES|MILLIMETERS|MM|CM|M)(?![A-Z])")
UNIT_M = {"MM": 0.001, "MILLIMETRES": 0.001, "MILLIMETERS": 0.001, "CM": 0.01, "M": 1.0, "METRES": 1.0, "METERS": 1.0}


def _flat(t: Optional[str]) -> str:
    return re.sub(r"\s+", "", t or "").upper()


def _centre(p: Primitive) -> Optional[tuple[float, float]]:
    """A text's position: its anchor point, or the middle of an OCR 4-corner box."""
    if not p.points:
        return None
    return (sum(x for x, _ in p.points) / len(p.points), sum(y for _, y in p.points) / len(p.points))


def _agree(a: float, b: float) -> bool:
    return abs(a - b) <= 0.02 * max(a, b)


def _segments(prims: list[Primitive]):
    """Straight pieces a scale bar can be drawn with: stroke segments, and the long axis of thin filled bars."""
    for p in prims:
        if p.type not in ("line", "polyline", "polygon") or not p.points or len(p.points) < 2:
            continue
        poly = shape(p) if p.fill else None
        if poly is not None:
            box, ratio = min_box(poly)
            if ratio >= 0.85 and box.d > 0 and box.w / box.d > 6:
                yield box.ends
                continue
        pts = list(p.points) + ([p.points[0]] if p.closed or p.type == "polygon" else [])
        yield from zip(pts, pts[1:])


def _bars(prims: list[Primitive], dims: list[Primitive]) -> tuple[list[ScaleCandidate], list[tuple]]:
    """Graphic scale bars: a "0–N m" label beside a bar parallel to it, or a "0" at one end of a bar and an "N m" label
    (or a dimension the parser paired with the bar) at the other. Returns candidates and the bar segments."""
    texts = [(p, c) for p in prims if p.type == "text" and (c := _centre(p))]
    segs = [(a, b) for a, b in _segments(prims) if near(a, b) > 0]
    out, used = [], []

    def add(metres: float, a, b, label: str):
        out.append(ScaleCandidate(source="scale-bar", metresPerUnit=metres / near(a, b), confidence=W_BAR,
                                  evidence=f"scale bar 0–{label}"))
        used.append((a, b))

    for p, c in texts:
        m = BAR.match(_flat(p.text))
        if not m or not (m[1] or m[2]):
            continue
        fs, ang = p.fontSize or 0, math.radians(p.angle or 0)
        best = None
        for a, b in segs:
            (x1, y1), (x2, y2), L = a, b, near(a, b)
            if L < 2 * fs or abs(math.sin(math.atan2(y2 - y1, x2 - x1) - ang)) > math.sin(math.radians(5)):
                continue
            t = ((c[0] - x1) * (x2 - x1) + (c[1] - y1) * (y2 - y1)) / L ** 2
            dist = abs((c[0] - x1) * (y2 - y1) - (c[1] - y1) * (x2 - x1)) / L
            if 0 <= t <= 1 and dist <= 4 * fs and (best is None or dist < best[0]):
                best = (dist, a, b)
        if best:
            add(float(m[3].replace(",", ".")) * UNIT_M[m[4]], best[1], best[2], f"{m[3]} {m[4].lower()}")

    for z, zc in texts:
        if (z.text or "").strip() != "0":
            continue
        fs = z.fontSize or 0
        # A dimension the parser paired with the bar: one end at the "0", same lettering as the "0".
        on_bar = [d for d in dims if d.points and min(near(zc, d.points[0]), near(zc, d.points[-1])) <= 2 * fs]
        if on_bar:
            d = min(on_bar, key=lambda d: abs((d.fontSize or fs) - fs))
            metres = d.measurementM or label_metres(d.text)
            if metres:
                add(metres, d.points[0], d.points[-1], (d.text or f"{metres:g} m").strip())
            continue
        # A bar with the "0" at one end and an "N m" label just past the other.
        for a, b in segs:
            far = b if near(zc, a) <= 2 * fs else a if near(zc, b) <= 2 * fs else None
            lbl = far and next((t for t, tc in texts if (metres := label_metres(t.text)) and
                                near(tc, far) <= 2 * fs + 0.3 * (t.fontSize or fs) * len(t.text or "")), None)
            if lbl and near(a, b) >= 2 * fs:
                add(label_metres(lbl.text), a, b, lbl.text.strip())
                break
    return out, used


def _labels(dims: list[Primitive], bars: list[tuple]) -> list[ScaleCandidate]:
    """One candidate per group of agreeing dimension labels: 0.9, +0.05 per further label. A dimension lying on a scale
    bar is not a label vote."""
    def on_bar(d):  # the bar's own line, or the other edge of a bar drawn as a box
        return any(max(min(near(d.points[0], a), near(d.points[0], b)), min(near(d.points[-1], a), near(d.points[-1], b)))
                   <= 0.01 * near(a, b) + (d.fontSize or 0) for a, b in bars)
    votes = []
    for d in dims:
        if not d.points or len(d.points) < 2 or on_bar(d):
            continue
        length, metres = near(d.points[0], d.points[-1]), d.measurementM or label_metres(d.text)
        if length > 0 and metres:
            votes.append((metres / length, (d.text or f"{metres:g} m").strip()))
    out = []
    for group in _groups(votes, lambda v: v[0]):
        shown = ", ".join(lbl for _, lbl in group[:4]) + (f" +{len(group) - 4} more" if len(group) > 4 else "")
        out.append(ScaleCandidate(source="dimension-text", metresPerUnit=statistics.median(v for v, _ in group),
                                  confidence=min(1.0, W_LABEL + W_LABEL_MORE * (len(group) - 1)),
                                  evidence=f"dimension label{'s' if len(group) > 1 else ''} {shown}"))
    return out


def _area_labels(prims: list[Primitive]) -> list[ScaleCandidate]:
    """Zone area labels ("GROSS: 753 SQFT") inside a filled shape: each implies a scale, √(label m² / drawn area).
    Three or more agreeing labels make one candidate, weighted like a scale bar."""
    fills = [s for p in prims if (is_solid(p.fill) or is_tint(p.fill)) and (s := shape(p)) is not None]
    votes = []
    for t in prims:
        if t.type != "text" or not (m2 := label_m2(t.text or "")) or not (pos := text_pos(t)):
            continue
        q = shapely.Point(pos)
        inside = [s for s in fills if s.contains(q)]
        if inside:
            votes.append(math.sqrt(m2 / min(s.area for s in inside)))
    if len(votes) < 3:
        return []
    mid = statistics.median(votes)
    group = max(_groups(sorted(votes, key=lambda v: abs(v - mid)), lambda v: v), key=len)
    return [ScaleCandidate(source="dimension-text", metresPerUnit=statistics.median(group), confidence=W_BAR,
                           evidence=f"{len(group)} zone area labels")] if len(group) >= 3 else []


def _paper(raw: RawPrimitives, sheet: Optional[str]) -> Optional[float]:
    """Metres on paper per file unit: from the parser, else a whole-sheet raster whose aspect matches the named sheet."""
    if raw.units.paperMetresPerUnit:
        return raw.units.paperMetresPerUnit
    r = raw.raster
    if sheet and r and r.pxWidth and r.pxHeight:
        long_, short = max(r.pxWidth, r.pxHeight), min(r.pxWidth, r.pxHeight)
        if abs(long_ / short - math.sqrt(2)) <= 0.01 * math.sqrt(2):  # a crop of the sheet would be off (store_24x16.png)
            return SHEET_LONG_M[sheet] / long_
    return None


def _groups(items: list, value: Callable) -> list[list]:
    """Greedy 2% clusters, each seeded by its first item (callers pass the heaviest first)."""
    groups: list[list] = []
    for it in items:
        g = next((g for g in groups if _agree(value(g[0]), value(it))), None)
        g.append(it) if g else groups.append([it])
    return groups


def _weighted_median(cs: list[ScaleCandidate]) -> float:
    cs = sorted(cs, key=lambda c: c.metresPerUnit)
    half, acc = sum(c.confidence for c in cs) / 2, 0.0
    for c in cs:
        acc += c.confidence
        if acc >= half:
            return c.metresPerUnit
    return cs[-1].metresPerUnit


def _pct(a: float, b: float) -> str:
    return f"{100 * (a - b) / b:+.1f}%".replace("-", "−")


def _note(lost: list[ScaleCandidate], win: list[ScaleCandidate], mpu: float) -> Optional[str]:
    names = " and ".join(dict.fromkeys(NAME[c.source] for c in win))
    head = "give" if " and " in names or names.endswith("s") else "gives"
    out, odd = [], []
    for c in lost:
        if c.source == "scale-notation":
            n = float(re.search(r"1:([\d.]+)", c.evidence)[1])
            out.append(f"Sheet says {c.evidence.removeprefix('scale ')}; the {names} {head} 1:{n * mpu / c.metresPerUnit:.0f} "
                       f"({_pct(c.metresPerUnit, mpu)}).")
        else:
            odd.append(f"{c.evidence} ({_pct(c.metresPerUnit, mpu)})")
    if odd:
        out.append(f"Disagreeing: {'; '.join(odd)}.")
    return " ".join(out) + f" Using the {names}." if out else None


def candidates(raw: RawPrimitives, plausible: Callable[[float], bool]) -> list[ScaleCandidate]:
    prims = raw.primitives
    dims = [p for p in prims if p.type == "dimension"]
    out = []
    u = raw.units
    if u.metresPerUnit and plausible(u.metresPerUnit):
        out.append(ScaleCandidate(source="file-units", metresPerUnit=u.metresPerUnit, confidence=W_FILE,
                                  evidence=f"file units ({u.name or 'unnamed'})"))
    bars, bar_segs = _bars(prims, dims)
    out += _labels(dims, bar_segs) + bars
    if not out:  # sheet units only: area labels say how big the drawn zones are
        out += _area_labels(prims)
    paper_file = u.paperMetresPerUnit or u.name in ("pt", "px")  # its units are paper, never drawing units
    real_size = bool(out) and out[0].source == "file-units"  # drawn at real size: no paper scale applies
    seen = set()
    for p in prims:
        if p.type != "text":
            continue
        s = _flat(p.text)
        if not real_size and (m := NOTATION.search(s)) and (paper := _paper(raw, m[2])) and m[0] not in seen:
            seen.add(m[0])
            n = float(m[1].replace(",", "."))
            out.append(ScaleCandidate(source="scale-notation", metresPerUnit=paper * n, confidence=W_NOTATION,
                                      evidence=f"scale 1:{n:g}" + (f" @ {m[2]}" if m[2] else "")))
        if (m := UNITS.search(s)) and not u.metresPerUnit and not paper_file and m[1] not in seen \
                and plausible(UNIT_M[m[1]]):
            seen.add(m[1])
            out.append(ScaleCandidate(source="units-text", metresPerUnit=UNIT_M[m[1]], confidence=W_UNITS,
                                      evidence=f"units text {m[1].lower()}"))
    return out


def _assumed(walls_at: Callable, extent: Callable) -> Optional[tuple[float, str, str]]:
    """Decision 3: traced outer walls are 200 mm thick; with no outer walls, the building's longest side is 30 m.
    Walls need a scale to be found, so they are looked for at the 30 m scale first."""
    box = extent()
    if not box or max(box[2] - box[0], box[3] - box[1]) <= 0:
        return None
    trial = 30 / max(box[2] - box[0], box[3] - box[1])
    walls = [w for w in walls_at(trial) if not w.line]
    if walls:
        x0, y0, x1, y1 = (f(w.poly.bounds[i] for w in walls) for i, f in enumerate((min, min, max, max)))
        outer = [w for w in walls if min(abs(a - b) for a, b in zip(w.poly.bounds, (x0, y0, x1, y1))) <= w.d]
        if len(outer) >= 4:
            return (0.2 * trial / statistics.median(w.d for w in outer), "outer walls assumed 200 mm thick",
                    "No scale in the drawing; size estimated from wall thickness (200 mm). Check it or use Calibrate.")
    return (trial, "longest side assumed 30 m",
            "No scale in the drawing; size estimated by taking the building's longest side as 30 m. "
            "Check it or use Calibrate.")


def resolve(raw: RawPrimitives, user: Optional[float], walls_at: Callable, extent: Callable) -> tuple[Scale, list[str]]:
    """walls_at(mpu) -> walls found at that scale; extent() -> the main drawing's bounds in file units (or None)."""
    if user:
        return Scale(metresPerUnit=user, source="user", needsConfirmation=False, confidence=1.0,
                     evidence="entered by the user"), []

    def plausible(mpu: float) -> bool:  # judged on the building (walls, else the main drawing), never the sheet
        walls = walls_at(mpu)
        if walls:
            b = (min(w.poly.bounds[0] for w in walls), min(w.poly.bounds[1] for w in walls),
                 max(w.poly.bounds[2] for w in walls), max(w.poly.bounds[3] for w in walls))
        else:
            b = [v * mpu for v in extent() or (0, 0, 0, 0)]
        return 2 <= max(b[2] - b[0], b[3] - b[1]) <= 500

    cands = sorted(candidates(raw, plausible), key=lambda c: -c.confidence)
    if not cands:
        guess = _assumed(walls_at, extent)
        if not guess:
            return Scale(needsConfirmation=True), ["No drawing found to size. Enter a known dimension."]
        mpu, evidence, note = guess
        c = ScaleCandidate(source="assumed", metresPerUnit=mpu, confidence=W_ASSUMED, evidence=evidence)
        return Scale(metresPerUnit=mpu, source="assumed", needsConfirmation=True, evidence=evidence,
                     confidence=W_ASSUMED, note=note, candidates=[c]), []
    groups = _groups(cands, lambda c: c.metresPerUnit)
    order = list(NAME)
    win = max(groups, key=lambda g: (sum(c.confidence for c in g), g[0].confidence, -order.index(g[0].source)))
    mpu = _weighted_median(win)
    conf = round(min(1.0, win[0].confidence), 2)
    lost = [g[0] for g in groups if g is not win]
    return Scale(metresPerUnit=mpu, source=win[0].source, needsConfirmation=conf < LOW, confidence=conf,
                 evidence=" + ".join(c.evidence for c in win), note=_note(lost, win, mpu), candidates=cands), []
