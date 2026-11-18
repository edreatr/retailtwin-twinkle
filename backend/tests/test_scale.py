"""PLAN-4 §2.2 / §2.3: each automatic scale source in isolation, disagreement, fallback and the user override.

Synthetic sheets: a 10 x 8 m room (centrelines, 0.2 m filled walls, plan 10.2 x 8.2 m) drawn at `k` metres per file unit,
with only the evidence under test added. Dimension labels go through `pair_dimensions` (the parsers' pairing step)
and then `map_primitives`, the same path as parse -> map.
"""
import pytest

from app.importers.common import pair_dimensions
from app.mapping import map_primitives
from app.models import Primitive, RawPrimitives

PT = 0.0254 / 72  # metres on paper per PDF point
INK = "#26343b"
FONT = 0.25  # m, about 7 pt at 1:105


def rect(x0, y0, x1, y1, **kw):
    return {"type": "polygon", "closed": True, "points": [(x0, y0), (x1, y0), (x1, y1), (x0, y1)], **kw}


def room():
    """10 x 8 m (centrelines), 0.2 m walls, a 2 m gap in the south wall."""
    f = {"fill": "#333333"}
    return [rect(-0.1, -0.1, 10.1, 0.1, **f), rect(-0.1, 0.1, 0.1, 8.1, **f), rect(9.9, 0.1, 10.1, 8.1, **f),
            rect(0.1, 7.9, 4, 8.1, **f), rect(6, 7.9, 9.9, 8.1, **f)]


def line(a, b, width=0.05):
    return {"type": "line", "points": [a, b], "stroke": INK, "strokeWidth": width}


def text(s, x, y, size=FONT, angle=0.0, **kw):
    return {"type": "text", "text": s, "points": [(x, y)], "fontSize": size, "angle": angle, **kw}


def ocr_text(s, x, y, w, size=FONT):
    """OCR output: a 4-corner box in file units, fontSize = box height, layer OCR (PLAN-4 §2.3)."""
    h = size / 2
    return {"type": "text", "text": s, "layer": "OCR", "fontSize": size, "angle": 0.0,
            "points": [(x - w / 2, y - h), (x + w / 2, y - h), (x + w / 2, y + h), (x - w / 2, y + h)]}


def width_label(s="10.00 m"):
    """A 10 m dimension line under the plan with its label just above it (as in the test-pack PDFs)."""
    return [line((0, 9), (10, 9)), text(s, 5, 8.8)]


def scale_bar():
    """'GRAPHIC SCALE 0–4 m': a 4 m line with 5 ticks every 1 m and the label under it (test-pack style)."""
    ticks = [line((x, 9.85), (x, 10.15), 0.03) for x in range(6, 11)]
    return [line((6, 10), (10, 10)), *ticks, text("GRAPHIC SCALE 0–4 m", 8, 10.5)]


def sheet(prims, k, kind="pdf", units=("pt", None), paper=None, raster=None, pair=True):
    """Draw metre-designed primitives at k metres per file unit and wrap them as parser output."""
    def s(v):
        return v / k

    out = []
    for i, p in enumerate(prims):
        q = dict(p, id=f"p{i}")
        q["points"] = [(s(x), s(y)) for x, y in p["points"]]
        for key in ("fontSize", "strokeWidth"):
            if key in p:
                q[key] = s(p[key])
        out.append(Primitive.model_validate(q))
    if pair:
        out = pair_dimensions(out)
    xs = [x for p in out for x, _ in p.points or []]
    ys = [y for p in out for _, y in p.points or []]
    return RawPrimitives.model_validate({
        "source": {"type": kind, "fileName": "t"},
        "units": {"name": units[0], "metresPerUnit": units[1], "paperMetresPerUnit": paper},
        "bounds": {"minX": min(xs), "minY": min(ys), "maxX": max(xs), "maxY": max(ys)},
        "primitives": [p.model_dump(exclude_none=True) for p in out],
        "raster": raster})


def plan(r):
    return (r.floorPlan.widthM, r.floorPlan.depthM)


def sources(r):
    return {c.source for c in r.scale.candidates}


def assert_confident(r, source, mpu, rel=1e-3):
    s = r.scale
    assert s.source == source, (s.source, s.evidence, s.note)
    assert s.metresPerUnit == pytest.approx(mpu, rel=rel)
    assert s.needsConfirmation is False
    assert s.confidence is not None and s.confidence >= 0.6
    assert source in sources(r), "the winning source is listed among the candidates"


# -- 1. file units --------------------------------------------------------------------------------------------------

def test_file_units():
    r = map_primitives(sheet(room(), 1.0, kind="dxf", units=("m", 1.0)))
    assert_confident(r, "file-units", 1.0)
    assert r.scale.confidence == pytest.approx(0.95)
    assert plan(r) == pytest.approx((10.2, 8.2))
    assert not r.scale.note


def test_file_units_in_mm():
    r = map_primitives(sheet(room(), 0.001, kind="dxf", units=("mm", 0.001)))
    assert_confident(r, "file-units", 0.001)
    assert plan(r) == pytest.approx((10.2, 8.2))


# -- 2. dimension labels --------------------------------------------------------------------------------------------

K = 0.037031  # the test pack's real plot scale, about 1:105 on paper


@pytest.mark.parametrize("label", ["10.00 m", "10.00m", "10 m", "10000 mm"])
def test_dimension_label(label):
    r = map_primitives(sheet(room() + width_label(label), K))
    assert_confident(r, "dimension-text", K)
    assert r.scale.confidence >= 0.9
    assert plan(r) == pytest.approx((10.2, 8.2), rel=1e-3)


def test_ocr_label_box():
    """OCR text arrives as a 4-corner box with the spaces lost; its centre (not a corner) pairs with the line."""
    prims = room() + [line((0, 9), (10, 9)), ocr_text("10.00m", 5, 8.8, 1.2)]
    r = map_primitives(sheet(prims, K))
    assert_confident(r, "dimension-text", K)
    assert plan(r) == pytest.approx((10.2, 8.2), rel=1e-3)


def test_horizontal_label_on_a_vertical_line():
    """Test pack '15.00 m': horizontal text centred beside the vertical dimension line (PLAN-4 §2.3)."""
    prims = room() + [line((-1, 0), (-1, 8)), text("8.00 m", -1.15, 4.05)]
    r = map_primitives(sheet(prims, K))
    assert_confident(r, "dimension-text", K)
    assert plan(r) == pytest.approx((10.2, 8.2), rel=1e-3)


def test_label_pairing_any_orientation():
    """Both labels of a sheet pair, so they vote together (test pack: '20.00 m' and '15.00 m')."""
    prims = room() + width_label() + [line((-1, 0), (-1, 8)), text("8.00 m", -1.15, 4.05)]
    dims = [p for p in sheet(prims, K).primitives if p.type == "dimension"]
    assert sorted(p.measurementM for p in dims) == [8.0, 10.0]


def test_agreeing_labels_raise_confidence():
    one = map_primitives(sheet(room() + width_label(), K))
    two = map_primitives(sheet(room() + width_label() + [line((-1, 0), (-1, 8)), text("8.00 m", -1.15, 4.05)], K))
    assert two.scale.confidence > one.scale.confidence >= 0.9
    assert two.scale.metresPerUnit == pytest.approx(K, rel=1e-3)


# -- 3. scale bar ---------------------------------------------------------------------------------------------------

def test_scale_bar():
    r = map_primitives(sheet(room() + scale_bar(), K))
    assert_confident(r, "scale-bar", K, rel=0.01)
    assert r.scale.confidence == pytest.approx(0.85, abs=0.05)
    assert plan(r) == pytest.approx((10.2, 8.2), rel=0.01)


def test_scale_bar_is_not_a_wall_or_object():
    r = map_primitives(sheet(room() + scale_bar(), K))
    assert all(o.y < 9 for o in r.floorPlan.objects), "the bar or its ticks were mapped as objects"


# -- 4. scale notation x paper size ---------------------------------------------------------------------------------

@pytest.mark.parametrize("note", ["SCALE 1:100 @ A3", "SCALE1:100@A3", "1:100"])
def test_scale_notation_pdf(note):
    k = 100 * PT  # 0.0352778 m/pt
    r = map_primitives(sheet(room() + [text(note, 8, 11.5)], k, paper=PT))
    s = r.scale
    assert s.source == "scale-notation", (s.source, s.evidence, s.note)
    assert s.metresPerUnit == pytest.approx(k, rel=1e-3)
    assert s.confidence == pytest.approx(0.6, abs=0.05)
    assert plan(r) == pytest.approx((10.2, 8.2), rel=1e-3)


def test_scale_notation_ocr_with_units_text():
    """RapidOCR reads the test-pack title block as one run: 'SCALE1:100@A3IUNITSMETRES'."""
    k = 100 * PT
    r = map_primitives(sheet(room() + [ocr_text("SCALE1:100@A3IUNITSMETRES", 8, 11.5, 6)], k, paper=PT))
    assert r.scale.source == "scale-notation"
    assert r.scale.metresPerUnit == pytest.approx(k, rel=1e-3)


def test_scale_notation_svg_mm():
    r = map_primitives(sheet(room() + [text("SCALE 1:50", 8, 11.5)], 0.05, kind="svg", units=("mm", None), paper=0.001))
    assert r.scale.source == "scale-notation"
    assert r.scale.metresPerUnit == pytest.approx(0.05, rel=1e-3)


def test_scale_notation_needs_a_paper_size():
    """'1:100' alone says nothing about file units; with no paper size it is no candidate."""
    r = map_primitives(sheet(room() + [text("SCALE 1:100", 8, 11.5)], 100 * PT))
    assert r.scale.source != "scale-notation"
    assert "scale-notation" not in sources(r)


def test_scale_notation_a3_raster_without_dpi():
    """A whole-sheet raster (A3 aspect) with '@ A3': sheet width 420 mm / image px gives paper metres per px."""
    px_w, px_h = 1188, 840
    k = 100 * 0.42 / px_w
    r = map_primitives(sheet(room() + [ocr_text("SCALE 1:100 @ A3", 8, 11.5, 3)], k, kind="png", units=("px", None),
                             raster={"pxWidth": px_w, "pxHeight": px_h}))
    assert r.scale.source == "scale-notation", (r.scale.source, r.scale.evidence)
    assert r.scale.metresPerUnit == pytest.approx(k, rel=0.01)


# -- 5. units text --------------------------------------------------------------------------------------------------

@pytest.mark.parametrize("note,mpu", [("UNITS METRES", 1.0), ("UNITSMETRES", 1.0), ("Units m", 1.0), ("UNITS MM", 0.001)])
def test_units_text_fixes_a_unitless_file(note, mpu):
    r = map_primitives(sheet(room() + [text(note, 8, 11.5)], mpu, kind="dxf", units=(None, None)))
    s = r.scale
    assert s.source == "units-text", (s.source, s.evidence)
    assert s.metresPerUnit == pytest.approx(mpu)
    assert s.confidence == pytest.approx(0.5, abs=0.05)
    assert s.needsConfirmation is True, "a single weak source (< 0.6) is flagged, not blocked"
    assert plan(r) == pytest.approx((10.2, 8.2))


# -- 6. disagreement ------------------------------------------------------------------------------------------------

def test_labels_beat_a_wrong_notation():
    """Test pack: 'SCALE 1:100 @ A3' but plotted at about 1:105. Labels win, the note mentions 1:100, nothing blocks."""
    prims = room() + width_label() + [text("SCALE 1:100 @ A3", 8, 11.5)]
    r = map_primitives(sheet(prims, K, paper=PT))
    assert_confident(r, "dimension-text", K)
    assert r.scale.confidence >= 0.9
    assert r.scale.note and "1:100" in r.scale.note, r.scale.note
    assert {"dimension-text", "scale-notation"} <= sources(r)
    assert plan(r) == pytest.approx((10.2, 8.2), rel=1e-3)


def test_labels_and_bar_beat_a_wrong_notation():
    prims = room() + width_label() + scale_bar() + [text("SCALE 1:100 @ A3", 8, 11.5)]
    r = map_primitives(sheet(prims, K, paper=PT))
    assert r.scale.source in ("dimension-text", "scale-bar")
    assert r.scale.metresPerUnit == pytest.approx(K, rel=1e-3)
    assert r.scale.needsConfirmation is False
    assert "1:100" in (r.scale.note or "")


def test_agreeing_sources_leave_no_note():
    k = 100 * PT  # notation exact (store_24x16.pdf)
    prims = room() + width_label() + [text("SCALE 1:100 @ A3", 8, 11.5)]
    r = map_primitives(sheet(prims, k, paper=PT))
    assert r.scale.metresPerUnit == pytest.approx(k, rel=1e-3)
    assert not r.scale.note


def test_file_units_disagreeing_with_a_label():
    """File units (0.95) beat a single label (0.9); the disagreement is noted, never blocking."""
    prims = room() + [line((0, 9), (10, 9)), text("12.00 m", 5, 8.8)]
    r = map_primitives(sheet(prims, 1.0, kind="svg", units=("m", 1.0)))
    assert_confident(r, "file-units", 1.0)
    assert r.scale.note


# -- 7. fallback ----------------------------------------------------------------------------------------------------

def assert_assumed(r):
    s = r.scale
    assert s.source == "assumed", (s.source, s.evidence)
    assert s.metresPerUnit and s.metresPerUnit > 0
    assert s.confidence is not None and s.confidence <= 0.2
    assert s.needsConfirmation is True
    assert s.note


def test_fallback_with_walls():
    """No evidence: the 200 mm outer-wall rule (or, per decision 3, the 30 m default if QA found the rule worse)."""
    k = 0.03
    r = map_primitives(sheet(room(), k))
    assert_assumed(r)
    w, d = plan(r)
    by_walls = r.scale.metresPerUnit == pytest.approx(k, rel=0.15)
    by_default = max(w, d) == pytest.approx(30, rel=0.05)
    assert by_walls or by_default, (r.scale.metresPerUnit, w, d)
    assert w / d == pytest.approx(10.2 / 8.2, rel=0.02)
    assert r.floorPlan.objects, "the assumed scale maps the drawing (decision 5: never block)"


def test_fallback_without_walls_is_30m_long():
    """No walls: the building's longest side is assumed to be 30 m."""
    shapes = [rect(x, y, x + 1, y + 0.5, stroke=INK) for x, y in ((0, 0), (19, 0), (0, 12), (19, 12), (10, 6))]
    r = map_primitives(sheet(shapes, 0.05))
    assert_assumed(r)
    assert max(plan(r)) == pytest.approx(30, rel=0.05)


def test_fallback_note_mentions_calibrate():
    r = map_primitives(sheet(room(), 0.03))
    assert "Calibrate" in r.scale.note


# -- 8. user override -----------------------------------------------------------------------------------------------

def test_user_scale_wins():
    prims = room() + width_label() + scale_bar() + [text("SCALE 1:100 @ A3", 8, 11.5)]
    r = map_primitives(sheet(prims, K, paper=PT), 0.05)
    s = r.scale
    assert (s.source, s.metresPerUnit, s.needsConfirmation) == ("user", 0.05, False)
    assert plan(r) == pytest.approx((10.2 * 0.05 / K, 8.2 * 0.05 / K), rel=1e-3)


def test_user_scale_beats_file_units():
    r = map_primitives(sheet(room(), 1.0, kind="dxf", units=("m", 1.0)), 0.5)
    assert (r.scale.source, r.scale.metresPerUnit) == ("user", 0.5)
    assert plan(r) == pytest.approx((5.1, 4.1))
