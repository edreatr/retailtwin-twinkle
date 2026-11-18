"""The team's real samples (fixtures/test_case). Each must import; each is checked against what is in that file."""
import pytest

from tests.conftest import CASE, kinds, map_raw, parse

DRAWING = {"svg": "my_first_plan.svg", "pdf": "my_first_plan.pdf", "png": "my_first_plan.png"}


@pytest.fixture(scope="module")
def raws(client):
    files = {**DRAWING, "dxf": "my_first_plan_floor_plan.dxf"}
    return {f: parse(client, CASE / name) for f, name in files.items()}


def room(result, name="Room"):
    zones = [z for z in result["floorPlan"]["zones"] if z["name"] == name]
    assert len(zones) == 1, [z["name"] for z in result["floorPlan"]["zones"]]
    return zones[0]


@pytest.mark.parametrize("fmt", ["svg", "pdf"])
def test_drawing_scale_is_suggested_from_labels(client, raws, case_expected, fmt):
    r = map_raw(client, raws[fmt])
    s = r["scale"]
    assert (s["source"], s["needsConfirmation"]) == ("dimension-text", False), "page is 'not to scale': never use mm/pt"
    assert s["metresPerUnit"] == pytest.approx(case_expected[fmt]["metresPerUnit"], rel=0.01)


@pytest.mark.parametrize("fmt", ["svg", "pdf", "png"])
def test_drawing_room_size(client, raws, case_expected, fmt):
    r = map_raw(client, raws[fmt], case_expected[fmt]["metresPerUnit"])
    assert len(kinds(r, "wall")) >= 4
    if fmt == "png":
        return  # PNG maps walls and columns only (decision 3); the room is traced by hand
    z = room(r)
    e = case_expected["room"]
    assert z["width"] == pytest.approx(e["widthM"], rel=0.02)
    assert z["depth"] == pytest.approx(e["depthM"], rel=0.02)


@pytest.mark.parametrize("fmt", ["svg", "pdf", "png"])
def test_drawing_noise_ignored(client, raws, case_expected, fmt):
    r = map_raw(client, raws[fmt], case_expected[fmt]["metresPerUnit"])
    names = " ".join(z["name"] for z in r["floorPlan"]["zones"]) + " ".join(o["name"] for o in r["floorPlan"]["objects"])
    for noise in ("My First Plan", "SpacePlanner", "FLOOR PLAN", "Not to scale"):
        assert noise not in names
    assert not kinds(r, "pillar"), "north arrow or scale bar mapped as a column"


def test_png_raster(raws, case_expected):
    assert [raws["png"]["raster"]["pxWidth"], raws["png"]["raster"]["pxHeight"]] == case_expected["png"]["raster"]
    assert raws["png"]["units"]["metresPerUnit"] is None


def test_dxf_own_values(client, raws, case_expected):
    e = case_expected["dxf"]
    raw = raws["dxf"]
    assert {k: raw["units"][k] for k in ("name", "metresPerUnit")} == {"name": e["units"], "metresPerUnit": e["metresPerUnit"]}
    dims = sorted(p["measurement"] for p in raw["primitives"] if p["type"] == "dimension")
    assert dims == pytest.approx(e["dimensions"], abs=0.01)
    r = map_raw(client, raw)
    assert (r["scale"]["source"], r["scale"]["needsConfirmation"]) == ("file-units", False)
    assert kinds(r, "wall")
    z = room(r)
    assert sorted([z["width"], z["depth"]]) == pytest.approx(sorted([e["room"]["widthM"], e["room"]["depthM"]]), rel=0.02)
    assert not kinds(r, "pillar"), "SP_NORTH arrow mapped as a column"
