"""fixtures/test_case2 (PLAN-2D-r2 §3.5): the 'testing' plan with an item schedule, internal partition and 2 columns."""
import json
import re
from collections import Counter

import pytest

from tests.conftest import FIX, map_raw, parse

CASE2 = FIX / "test_case2"
E = json.loads((CASE2 / "expected.json").read_text())
FILES = {"svg": "testing.svg", "pdf": "testing.pdf", "png": "testing.png", "dxf": "testing_floor_plan.dxf"}
SIZE_TEXT = re.compile(r"\d+(\.\d+)?\s*[×x]\s*\d+(\.\d+)?\s*m", re.I)


@pytest.fixture(scope="module")
def mapped(client):
    out = {}
    for f, n in FILES.items():
        raw = parse(client, CASE2 / n)
        out[f] = (raw, map_raw(client, raw, E[f]["metresPerUnit"]))
    return out


@pytest.mark.parametrize("fmt", list(FILES))
def test_layout(mapped, fmt):
    e, fp = E[fmt], mapped[fmt][1]["floorPlan"]
    assert [fp["widthM"], fp["depthM"]] == pytest.approx(e["plan"], abs=0.01)
    kinds = Counter(o["kind"] for o in fp["objects"])
    assert kinds.pop("wall", 0) == e["walls"]
    assert kinds.pop("pillar", 0) == e["pillars"]
    assert dict(kinds) == e.get("objects", {})
    assert sorted(z["name"] for z in fp["zones"]) == e["zones"]


@pytest.mark.parametrize("fmt", list(FILES))
def test_no_size_text_zone_names(mapped, fmt):
    names = [z["name"] for z in mapped[fmt][1]["floorPlan"]["zones"]]
    assert not [n for n in names if SIZE_TEXT.search(n)], names


def test_size_text_regex():
    for s in ("1.20 × 1.20 m", "0.50 x 0.45 m", "2×3m"):
        assert SIZE_TEXT.search(s)
    for s in ("Room", "Zone 2", "Patio Table", "97.69 m²"):
        assert not SIZE_TEXT.search(s)


def test_png_raster_and_scale(mapped):
    raw, r = mapped["png"]
    assert [raw["raster"]["pxWidth"], raw["raster"]["pxHeight"]] == E["png"]["raster"]
    assert raw["units"]["metresPerUnit"] is None, "a raster never guesses its own scale"


def test_dxf_uses_file_units(mapped):
    s = mapped["dxf"][1]["scale"]
    assert (s["source"], s["metresPerUnit"], s["needsConfirmation"]) == ("file-units", 1.0, False)
