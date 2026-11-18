"""fixtures/test_pack (PLAN-3 §3): A101–A104 × DXF/PDF/SVG/PNG through parse -> map, the same path as the API."""
import json
import math
import re
from collections import Counter

import pytest

from tests.conftest import FIX, map_raw, parse

PACK = FIX / "test_pack"
DRAWINGS = sorted(p.name.removesuffix(".expected.json") for p in PACK.glob("*.expected.json"))
E = {d: json.loads((PACK / f"{d}.expected.json").read_text()) for d in DRAWINGS}
FORMATS = ["dxf", "pdf", "svg", "png"]
CASES = [(d, f) for d in DRAWINGS for f in FORMATS]
DOORS = ("door", "entrance", "exit")
MERCH = ("shelf", "gondola", "fixture", "table", "counter")
LOW = 0.6  # confidence below this shows "(check)"


@pytest.fixture(scope="module")
def results(client):
    """(drawing, fmt) -> (raw, mapped result). PLAN-4: every format maps with NO user scale (no manual input)."""
    out = {}

    def get(d, fmt):
        if (d, fmt) not in out:
            raw = parse(client, PACK / E[d]["files"][fmt])
            mapped = map_raw(client, raw)
            out[(d, fmt)] = (raw, mapped, mapped)
        return out[(d, fmt)]

    return get


def objs(fp, *kinds):
    return [o for o in fp["objects"] if o["kind"] in kinds]


def contains(o, x, y):
    """Point inside an oriented object box (rotation clockwise degrees, +y south)."""
    a = math.radians(o["rotation"])
    dx, dy = x - o["x"], y - o["y"]
    u = dx * math.cos(a) + dy * math.sin(a)
    v = -dx * math.sin(a) + dy * math.cos(a)
    return abs(u) <= o["width"] / 2 and abs(v) <= o["depth"] / 2


def case_id(c):
    return f"{c[0][:4]}-{c[1]}"


@pytest.mark.parametrize("d,fmt", CASES, ids=map(case_id, CASES))
def test_scale(results, d, fmt):
    f = E[d]["formats"][fmt]
    s = results(d, fmt)[1]["scale"]
    if f["scale"] == "file-units":
        assert (s["source"], s["metresPerUnit"], s["needsConfirmation"]) == ("file-units", 1.0, False)
        return
    # PLAN-4 §3: labels (+ the scale bar) give the real plot scale, about 1:105; the sheet's "1:100 @ A3" is noted.
    assert s["source"] in ("dimension-text", "scale-bar"), (s["source"], s["evidence"], s["note"])
    assert s["metresPerUnit"] == pytest.approx(f["metresPerUnit"], rel=0.005 if fmt != "png" else 0.01)
    assert s["needsConfirmation"] is False
    assert s["confidence"] >= 0.9
    assert "1:100" in (s["note"] or ""), s["note"]


@pytest.mark.parametrize("d,fmt", CASES, ids=map(case_id, CASES))
def test_size(results, d, fmt):
    fp = results(d, fmt)[2]["floorPlan"]
    assert [fp["widthM"], fp["depthM"]] == pytest.approx(E[d]["size"], abs=E[d]["formats"][fmt]["sizeTol"])


@pytest.mark.parametrize("d,fmt", CASES, ids=map(case_id, CASES))
def test_walls(results, d, fmt):
    e, f = E[d], E[d]["formats"][fmt]
    walls = objs(results(d, fmt)[2]["floorPlan"], "wall")
    if f["wallCheck"] == "count":
        assert len(walls) == e["walls"]
        return
    # Pieces may split at openings, so check total length; a split wall loses the door widths.
    total = sum(max(w["width"], w["depth"]) for w in walls)
    whole, split = e["wallLengthM"], e["wallLengthM"] - sum(e["doors"])
    assert total == pytest.approx(whole, rel=0.02) or total == pytest.approx(split, rel=0.02), (total, whole, split)


@pytest.mark.parametrize("d,fmt", CASES, ids=map(case_id, CASES))
def test_openings_and_pillars(results, d, fmt):
    e, f = E[d], E[d]["formats"][fmt]
    fp = results(d, fmt)[2]["floorPlan"]
    doors = objs(fp, *DOORS)
    assert sorted(max(o["width"], o["depth"]) for o in doors) == pytest.approx(sorted(e["doors"]), abs=2 * f["sizeTol"] + 0.05)
    if f["textNames"]:
        assert dict(Counter(o["kind"] for o in doors)) == e["doorKinds"], "Entrance / Exit come from the labels"
    else:
        assert all(o["kind"] == "door" and o["confidence"] < LOW for o in doors), "no text: a plain 'Door' flagged (check)"
    assert len(objs(fp, "window")) == e["windows"]
    assert len(objs(fp, "pillar")) == e["pillars"]


@pytest.mark.parametrize("d,fmt", CASES, ids=map(case_id, CASES))
def test_fixture_kinds(results, d, fmt):
    fp = results(d, fmt)[2]["floorPlan"]
    assert dict(Counter(o["kind"] for o in objs(fp, *MERCH))) == E[d]["fixtures"]


@pytest.mark.parametrize("d,fmt", CASES, ids=map(case_id, CASES))
def test_zones(results, d, fmt):
    e, f = E[d], E[d]["formats"][fmt]
    zones = results(d, fmt)[2]["floorPlan"]["zones"]
    assert len(zones) == len(e["zones"])
    assert all(z.get("categoryId") is None for z in zones), "imported zones are never categorised (decision 3)"
    names = sorted(z["name"] for z in zones)
    if f["textNames"]:
        squash = (lambda n: n.replace(" ", "")) if fmt == "png" else (lambda n: n)  # OCR drops spaces
        assert sorted(map(squash, names)) == sorted(map(squash, e["zones"]))
        assert all(z.get("suggestedCategory") for z in zones), "the name read from the file is offered as a suggestion"
    else:
        assert all(re.fullmatch(r"Zone \d+", n) for n in names), names


@pytest.mark.parametrize("fmt", FORMATS)
def test_wall_shelf_never_a_wall(results, fmt):
    d = "A102_existing_fixtures"
    fp = results(d, fmt)[2]["floorPlan"]
    for x, y in E[d]["wallShelfCentres"]:
        assert not [w["id"] for w in objs(fp, "wall") if contains(w, x, y)], f"wall over the wall shelf at {x},{y}"
        assert [o["id"] for o in objs(fp, "shelf") if contains(o, x, y)], f"no shelf at {x},{y}"
