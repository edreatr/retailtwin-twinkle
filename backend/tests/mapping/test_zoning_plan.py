"""Round 11, T2: a zoning plan read on its own (requirements A1-A6).

S1 is committed (fixtures/round11). The client's plans are NDA files, never in git: set RETAILTWIN_R11_DIR to the
folder holding them (importing/round11) and RETAILTWIN_R11_N2 to the base-model PDF; those tests skip without them."""
import glob
import json
import os
from pathlib import Path

import pytest
from shapely.geometry import Polygon

from app.importers import parse
from app.mapping import map_primitives
from app.mapping.zones import display
from app.zoning import SCAN_MESSAGE, NO_ZONES_MESSAGE, read_zoning

from test_rules import raw, rect

R11 = Path(__file__).resolve().parents[3] / "fixtures" / "round11"
S1 = json.loads((R11 / "S1.expected.json").read_text())
CLIENT = os.environ.get("RETAILTWIN_R11_DIR", "")
N2 = os.environ.get("RETAILTWIN_R11_N2", "")


def _one(pattern: str) -> str:
    found = glob.glob(os.path.join(CLIENT, pattern)) if CLIENT else []
    return found[0] if found else ""


P1, P2 = _one("*GROSS*LAYOUT*.pdf"), _one("*scan*dpi.png")
needs_p1 = pytest.mark.skipif(not P1, reason="set RETAILTWIN_R11_DIR to the round-11 client files")
needs_p2 = pytest.mark.skipif(not P2, reason="set RETAILTWIN_R11_DIR to the round-11 client files")
needs_n2 = pytest.mark.skipif(not os.path.isfile(N2), reason="set RETAILTWIN_R11_N2 to the base-model PDF")


def _read(path):
    return parse(Path(path).read_bytes(), Path(path).name)


def _area(z) -> float:
    return Polygon([(p.x, p.y) for p in z.polygon]).area if z.polygon else z.width * z.depth


@pytest.fixture(scope="module")
def p1():
    return map_primitives(_read(P1))


@pytest.mark.parametrize("text, name", [("MEN'S GROOMING", "Men's Grooming"), ("BOH", "BOH"), ("CAFE / WELLNESS", "Cafe / Wellness"),
                                        ("HAIR & NAIL COLOR SPA", "Hair & Nail Color Spa"), ("SKINCARE (1)", "Skincare (1)"),
                                        ("Make Up", "Make Up")])
def test_display_names(text, name):
    assert display(text) == name


@pytest.mark.parametrize("pdf", ["S1_zoning.pdf", "S1_zoning_rot90.pdf"])
def test_s1_alone_names_areas_and_scale(pdf):
    r = map_primitives(_read(R11 / pdf))
    assert r.scale.metresPerUnit == pytest.approx(S1["zoning_scale"]["metres_per_pt"], rel=0.01)
    assert r.scale.source != "assumed"
    got = {z.name: z for z in r.floorPlan.zones}
    assert sorted(got) == sorted(z["name"] for z in S1["zones"])
    for z in S1["zones"]:
        zone = got[z["name"]]
        assert _area(zone) == pytest.approx(z["area_m2"], rel=0.03)
        assert zone.suggestedCategory == zone.name  # a plan alone only suggests (PLAN-3 decision 3)
        assert zone.areaCheck is None


@needs_p1
def test_p1_sixteen_named_zones(p1):
    exp = json.loads((Path(P1).parent / "P1.expected.json").read_text())
    names = sorted(z.name for z in p1.floorPlan.zones)
    assert names == sorted(z["expected_name"] for z in exp["zones"])


@needs_p1
def test_p1_areas_match_gross_labels_and_scale_from_sheet(p1):
    exp = json.loads((Path(P1).parent / "P1.expected.json").read_text())
    assert p1.scale.metresPerUnit == pytest.approx(exp["sheet"]["expected_metres_per_pt"], rel=0.01)
    assert p1.scale.source != "assumed"
    got = {z.name: z for z in p1.floorPlan.zones}
    for z in exp["zones"]:
        zone = got[z["expected_name"]]
        assert _area(zone) == pytest.approx(z["gross_m2"], rel=0.05), z["expected_name"]
        assert zone.areaCheck is None, z["expected_name"]


@needs_p1
def test_p1_plan_is_the_lease_line_not_the_title_block(p1):
    fp = p1.floorPlan
    assert fp.widthM == pytest.approx(53.6, abs=1.0) and fp.depthM == pytest.approx(60.2, abs=1.0)


def test_area_label_off_by_more_than_5_percent_is_flagged():
    prims = [rect(0, 0, 10, 10, fill="#ffdf7f"), {"type": "text", "text": "SHOES", "points": [(5, 4)], "fontSize": 0.4},
             {"type": "text", "text": "GROSS: 1200 SQFT", "points": [(5, 4.5)], "fontSize": 0.4}]
    z = map_primitives(raw(prims, bounds=(0, 0, 10, 10)), 1.0).floorPlan.zones
    assert [x.name for x in z] == ["Shoes"]
    assert z[0].areaCheck and z[0].areaCheck.drawnM2 == pytest.approx(100) and z[0].areaCheck.labelM2 == pytest.approx(111.48, abs=0.01)


def test_zoning_mode_keeps_named_zones_only():
    prims = [rect(0, 0, 10, 10, fill="#ffdf7f"), {"type": "text", "text": "SHOES", "points": [(5, 5)], "fontSize": 0.4},
             rect(10, 0, 20, 10, fill="#7fbfff")]
    alone = map_primitives(raw(prims, bounds=(0, 0, 20, 10)), 1.0)
    assert len(alone.floorPlan.zones) == 2  # alone: unchanged, the unnamed zone stays "Zone N"
    r, msg = read_zoning(raw(prims, bounds=(0, 0, 20, 10)), 1.0)
    assert [z.name for z in r.floorPlan.zones] == ["Shoes"] and msg is None
    r, msg = read_zoning(raw(prims[2:], bounds=(10, 0, 20, 10)), 1.0)
    assert r.floorPlan.zones == [] and msg == NO_ZONES_MESSAGE


def test_s1_scan_cannot_be_zoned():
    r, msg = read_zoning(_read(R11 / "S1_zoning_scan150dpi.png"))
    assert r.floorPlan.zones == [] and msg == SCAN_MESSAGE
    assert SCAN_MESSAGE in map_primitives(_read(R11 / "S1_zoning_scan150dpi.png")).warnings


@needs_p2
def test_p2_scan_cannot_be_zoned():
    r, msg = read_zoning(_read(P2))
    assert r.floorPlan.zones == [] and msg == SCAN_MESSAGE


@needs_n2
def test_n2_has_no_zones():
    r, msg = read_zoning(_read(N2))
    assert r.floorPlan.zones == [] and msg == NO_ZONES_MESSAGE
