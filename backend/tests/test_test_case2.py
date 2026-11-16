"""fixtures/test_case2 (PLAN-2D-r2 §3.5): the 'testing' plan with an item schedule, internal partition and 2 columns."""
import json
import re

import pytest

from tests.conftest import FIX, kinds, map_raw, parse

CASE2 = FIX / "test_case2"
E = json.loads((CASE2 / "expected.json").read_text())
SIZE_TEXT = re.compile(r"\d+(\.\d+)?\s*[×x]\s*\d+(\.\d+)?\s*m", re.I)


@pytest.fixture(scope="module")
def raws(client):
    names = {"svg": "testing.svg", "pdf": "testing.pdf", "png": "testing.png", "dxf": "testing_floor_plan.dxf"}
    return {f: parse(client, CASE2 / n) for f, n in names.items()}


@pytest.mark.parametrize("fmt", ["svg", "pdf"])
def test_drawing_layout(client, raws, fmt):
    r = map_raw(client, raws[fmt], E[fmt]["metresPerUnit"])
    fp, p = r["floorPlan"], E["plan"]
    assert fp["widthM"] == pytest.approx(p["widthM"], rel=0.01)
    assert fp["depthM"] == pytest.approx(p["depthM"], rel=0.01)
    assert len(kinds(r, "wall")) == p["walls"]
    assert len(kinds(r, "pillar")) == p["pillars"]
    assert "Room" in [z["name"] for z in fp["zones"]]


@pytest.mark.parametrize("fmt", ["svg", "pdf", "dxf"])
def test_no_size_text_zone_names(client, raws, fmt):
    r = map_raw(client, raws[fmt], E.get(fmt, {}).get("metresPerUnit"))
    names = [z["name"] for z in r["floorPlan"]["zones"]]
    assert not [n for n in names if SIZE_TEXT.search(n)], names


def test_size_text_regex():
    for s in ("1.20 × 1.20 m", "0.50 x 0.45 m", "2×3m"):
        assert SIZE_TEXT.search(s)
    for s in ("Room", "Zone 2", "Patio Table", "97.69 m²"):
        assert not SIZE_TEXT.search(s)


def test_png_walls_at_real_scale(client, raws):
    raw, e = raws["png"], E["png"]
    assert [raw["raster"]["pxWidth"], raw["raster"]["pxHeight"]] == e["raster"]
    r = map_raw(client, raw, e["metresPerUnit"])
    assert len(kinds(r, "wall")) >= e["minWalls"], "outer walls plus the partition"
    fp = r["floorPlan"]
    assert fp["widthM"] == pytest.approx(E["plan"]["widthM"], rel=0.05)
    assert fp["depthM"] == pytest.approx(E["plan"]["depthM"], rel=0.05)
