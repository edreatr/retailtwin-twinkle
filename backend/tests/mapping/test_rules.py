"""Mapping rules on hand-made primitives, plus two parser outputs copied into data/ (no layers: the hardest case)."""
from collections import Counter
from pathlib import Path

import pytest

from app.mapping import map_primitives
from app.models import RawPrimitives

DATA = Path(__file__).parent / "data"


def raw(prims, units=("m", 1.0), bounds=(0, 0, 10, 10), raster=None):
    return RawPrimitives.model_validate({
        "source": {"type": "png" if raster else "dxf", "fileName": "t"},
        "units": {"name": units[0], "metresPerUnit": units[1]},
        "bounds": dict(zip(("minX", "minY", "maxX", "maxY"), bounds)),
        "primitives": [{"id": f"p{i}", **p} for i, p in enumerate(prims)],
        "raster": raster})


def rect(x0, y0, x1, y1, **kw):
    return {"type": "polygon", "closed": True, "points": [(x0, y0), (x1, y0), (x1, y1), (x0, y1)], **kw}


def room(**kw):
    """10 x 8 m room (centrelines), 0.2 m walls, a 2 m gap in the south wall from x=4 to x=6."""
    return [rect(-0.1, -0.1, 10.1, 0.1, **kw), rect(-0.1, 0.1, 0.1, 8.1, **kw), rect(9.9, 0.1, 10.1, 8.1, **kw),
            rect(0.1, 7.9, 4, 8.1, **kw), rect(6, 7.9, 9.9, 8.1, **kw)]


def counts(r):
    return Counter(o.kind for o in r.floorPlan.objects)


def test_store_pdf_without_layers():
    r = map_primitives(RawPrimitives.model_validate_json((DATA / "store_24x16_pdf.json").read_text()))
    assert (r.scale.source, r.scale.needsConfirmation) == ("dimension-text", False)  # PLAN-4: labels are applied
    fp = r.floorPlan
    assert (fp.widthM, fp.depthM) == pytest.approx((24.2, 16.2), rel=1e-3)  # outer wall extent (PLAN-3 decision 10)
    c = counts(r)
    assert (c["wall"], c["pillar"], c["window"], c["entrance"], c["exit"]) == (8, 4, 2, 1, 1)
    assert sum(c[k] for k in ("shelf", "gondola", "fixture", "table", "counter")) == 36 and c["shelf"] == 24
    assert c["table"] == 2  # the two square displays, guessed by shape and flagged (check)
    ent = next(o for o in fp.objects if o.kind == "entrance")
    assert (ent.x, ent.y, ent.width) == pytest.approx((9.1, 16.1, 3), abs=0.05)  # origin = outer corner, 0.1 m outside the centreline
    assert sorted(z.name for z in fp.zones) == sorted(f"{n} zone" for n in ("Skincare", "Makeup", "Fragrance", "Haircare", "Wellness"))
    # wall shelves face the room: west bays turn 270, north bays 0 (as in sample.ts)
    shelves = [o for o in fp.objects if o.kind == "shelf"]
    assert {o.rotation for o in shelves if o.x < 1} == {270}
    assert {o.rotation for o in shelves if o.y < 1} == {0}
    assert all(o.provenance == "imported" for o in fp.objects)


def test_test_case_svg_noise_and_room():
    r = map_primitives(RawPrimitives.model_validate_json((DATA / "my_first_plan_svg.json").read_text()))
    assert r.scale.metresPerUnit == pytest.approx(0.010703, rel=1e-3)
    # PLAN-4: the "0–2.00 m" scale bar is its own candidate, never a dimension-label vote
    (labels,) = [c for c in r.scale.candidates if c.source == "dimension-text"]
    assert "2.00 m" not in labels.evidence
    assert {c.source for c in r.scale.candidates} == {"dimension-text", "scale-bar"} and not r.scale.note
    assert counts(r) == {"wall": 5}  # no scale bar wall, no north-arrow or label-box fixture
    (z,) = r.floorPlan.zones
    assert (z.name, z.width, z.depth) == ("Room", pytest.approx(12.21, rel=1e-3), pytest.approx(12.72, rel=1e-3))
    assert z.confidence == pytest.approx(0.8)  # label + matching "155.32 m²"


def test_no_scale_is_assumed_and_flagged():
    """PLAN-4 decision 3: no evidence is never a blank plan; an assumed, low-confidence scale is applied and noted."""
    r = map_primitives(raw(room(fill="#333333"), units=(None, None)))
    assert r.scale.source == "assumed" and r.scale.metresPerUnit and r.scale.needsConfirmation
    assert r.scale.note
    assert r.floorPlan.objects


def test_paper_units_are_not_world_units():
    # A4-sized drawing in mm: the walls come out 0.3 m wide, so file units are rejected for the 12 m label.
    k = 0.03
    prims = [{**p, "points": [(x * k, y * k) for x, y in p["points"]]} for p in room(fill="#333333")]
    prims.append({"type": "dimension", "points": [(0, 9 * k), (10 * k, 9 * k)], "measurementM": 10.0})
    r = map_primitives(raw(prims, units=("m", 1.0), bounds=(0, 0, 0.31, 0.25)))
    assert (r.scale.source, r.scale.needsConfirmation) == ("dimension-text", False)
    assert r.floorPlan.widthM == pytest.approx(10.2)  # 10 m centrelines + 2 x half of the 0.2 m wall


def test_file_units_disagreeing_with_labels_are_noted():
    """PLAN-4 §2.2: file units (0.95) beat one label (0.9); the disagreement is a note, never a block."""
    prims = room(layer="WALL") + [{"type": "dimension", "points": [(0, 9), (10, 9)], "measurementM": 12.0}]
    r = map_primitives(raw(prims))
    assert (r.scale.source, r.scale.needsConfirmation) == ("file-units", False)
    assert r.scale.note


def test_gap_becomes_entrance_flagged_and_arc_confirms_it():
    label = {"type": "text", "text": "SHOP", "points": [(5, 4)], "fontSize": 0.2}  # the drawing has readable text
    r = map_primitives(raw(room(layer="WALL") + [label]))
    (ent,) = [o for o in r.floorPlan.objects if o.kind == "entrance"]
    assert (ent.x, ent.y, ent.width, ent.rotation) == pytest.approx((5.1, 8.1, 2, 0))
    assert ent.confidence < 0.6 and ent.locked is False  # low confidence stays editable
    swing = {"type": "arc", "center": (4.1, 8.0), "radius": 0.9, "startAngle": 270, "endAngle": 360}
    r = map_primitives(raw(room(layer="WALL") + [label, swing]))
    (ent,) = [o for o in r.floorPlan.objects if o.kind == "entrance"]
    assert ent.confidence == 0.8 and ent.locked


def test_gap_without_any_text_is_a_plain_door_to_check():
    # Decision 9: no readable text, so nothing says which door is the entrance; even a swing arc leaves it "(check)".
    swing = {"type": "arc", "center": (4.1, 8.0), "radius": 0.9, "startAngle": 270, "endAngle": 360}
    for extra in ([], [swing]):
        r = map_primitives(raw(room(layer="WALL") + extra))
        assert [(o.kind, o.confidence, o.locked) for o in r.floorPlan.objects if o.kind != "wall"] == [("door", 0.55, False)]


def test_l_shaped_wall_splits_and_duplicate_is_dropped():
    l_shape = {"type": "polygon", "layer": "WALL", "points": [(0, 0), (6, 0), (6, 0.3), (0.3, 0.3), (0.3, 5), (0, 5)]}
    dup = rect(0.05, 1, 0.25, 4, layer="WALL")
    r = map_primitives(raw([l_shape, dup]))
    walls = sorted(round(v, 6) for o in r.floorPlan.objects if o.kind == "wall" for v in (o.width, o.depth))
    assert walls == [0.3, 0.3, 4.7, 6]


def test_raster_ring_with_stair_steps():
    # 400 x 300 px ring, 10 px walls, 1 px stair-steps at two corners, plus a title-text blob far outside.
    ring = [(0, 0), (400, 0), (400, 296), (399, 296), (398, 300), (4, 300), (4, 299), (0, 298)]
    hole = [(10, 10), (390, 10), (390, 290), (10, 290)]
    blob = [(30, -60), (36, -60), (36, -30), (30, -30)]
    r = map_primitives(raw([{"type": "polygon", "layer": "RASTER", "points": ring, "holes": [hole]},
                            {"type": "polygon", "layer": "RASTER", "points": blob}],
                           units=("px", None), raster={"pxWidth": 500, "pxHeight": 400}), 0.02)
    walls = [o for o in r.floorPlan.objects if o.kind == "wall"]
    assert len(walls) == 4 and r.floorPlan.objects == walls
    assert sum(w.width for w in walls) == pytest.approx(2 * 8 + 2 * 5.6, rel=0.02)
    assert (r.floorPlan.widthM, r.floorPlan.depthM) == pytest.approx((8.0, 6.0), abs=0.03)  # outer extent of the ring


def test_ids_are_stable_across_a_small_rescale():
    data = RawPrimitives.model_validate_json((DATA / "store_24x16_pdf.json").read_text())
    ids = lambda r: [o.id for o in r.floorPlan.objects] + [z.id for z in r.floorPlan.zones]
    assert ids(map_primitives(data)) == ids(map_primitives(data, 0.0355))


def test_double_line_walls_when_no_bands():
    line = lambda a, b: {"type": "line", "points": [a, b]}
    prims = [line((0, 0), (8, 0)), line((0, 0.2), (8, 0.2)), line((0, 0), (0, 6)), line((0.2, 0), (0.2, 6)),
             line((0, 3), (0.1, 3))]  # a short tick is not a wall
    walls = [o for o in map_primitives(raw(prims)).floorPlan.objects if o.kind == "wall"]
    assert sorted(round(o.width, 3) for o in walls) == [6, 8]
    assert all(o.depth == pytest.approx(0.2) and o.confidence == 0.65 for o in walls)


def test_white_fixture_with_a_name_is_not_a_label_box():
    prims = room(layer="WALL") + [rect(4, 3, 6, 4, fill="#ffffff"),
                                  {"type": "text", "text": "Promo table", "points": [(5, 3.5)], "fontSize": 0.2}]
    assert counts(map_primitives(raw(prims)))["table"] == 1  # named "table": F2 maps it to the table kind
