import math
"""Round 11, T4: POST /api/v1/import/zoning lines a zoning plan up with the 3D model (requirements C2, C3, C5).

S1 and the test-pack room (N1) are committed. The client's files are not: RETAILTWIN_TEST_OBJ = the client OBJ,
RETAILTWIN_R11_DIR = the folder of its zoning plan (importing/round11); those tests skip without them."""
import glob
import json
import os
import re
from pathlib import Path

import numpy as np
import pytest
from shapely.geometry import MultiPoint, Point, Polygon

from app.importers import parse
from app.model3d import build
from app.zoning import ModelPlan, NO_ZONES_MESSAGE, read_zoning
from app.zoning.align import Transform, align, from_points, plan_features

R11 = Path(__file__).resolve().parents[1].parent / "fixtures" / "round11"
N1 = R11.parent / "test_pack" / "A103_category_zoning.pdf"
S1 = json.loads((R11 / "S1.expected.json").read_text())
OBJ = os.environ.get("RETAILTWIN_TEST_OBJ", "")
P1 = next(iter(glob.glob(os.path.join(os.environ.get("RETAILTWIN_R11_DIR") or "/nonexistent", "*GROSS*LAYOUT*.pdf"))), "")
needs_client = pytest.mark.skipif(not (OBJ and Path(OBJ).is_file() and P1), reason="set RETAILTWIN_TEST_OBJ and RETAILTWIN_R11_DIR")


def _model(path) -> dict:
    r, _ = build(Path(path).read_bytes(), Path(path).name)
    return r.model_dump(mode="json", by_alias=True, exclude_none=True)


@pytest.fixture(scope="module")
def s1_model():
    return _model(R11 / "S1_store.obj")


def _post(client, plan_file: Path, model: dict, points=None):
    data = {"plan": json.dumps(model["floorPlan"])} | ({"points": json.dumps(points)} if points else {})
    r = client.post("/api/v1/import/zoning", files={"file": (plan_file.name, plan_file.read_bytes())}, data=data)
    assert r.status_code == 200, r.text
    return r.json()


def _poly(z) -> Polygon:
    if z.get("polygon"):
        return Polygon([(p["x"], p["y"]) for p in z["polygon"]])
    x0, y0, x1, y1 = z["x"] - z["width"] / 2, z["y"] - z["depth"] / 2, z["x"] + z["width"] / 2, z["y"] + z["depth"] / 2
    return Polygon([(x0, y0), (x1, y0), (x1, y1), (x0, y1)])


def _with_landings(model: dict) -> dict:
    """S1's model plus its two escalator landings, as the Spatial builder's T3 will add them."""
    fp = json.loads(json.dumps(model["floorPlan"]))
    for i, e in enumerate(S1["escalators"]):
        lz = e["landing_on_L3"]
        fp["objects"].append({"id": f"esc-{i}", "kind": "entrance", "name": "Entrance", "x": lz["x"], "y": lz["y"], "rotation": 0,
                              "width": 1.0, "depth": 0.2, "height": 2.4, "locked": True, "permanent": True, "source": "escalator"})
        fp["objects"].append({**fp["objects"][-1], "id": f"run-{i}", "kind": "wall", "x": lz["x"] + 0.3, "width": 0.1})  # a run block
    return {**model, "floorPlan": fp}


@pytest.mark.parametrize("pdf", ["S1_zoning.pdf", "S1_zoning_rot90.pdf"])
def test_s1_zones_land_on_the_model(client, s1_model, pdf):
    r = _post(client, R11 / pdf, _with_landings(s1_model))
    assert not r["needsPoints"] and r["fitError"] is not None and r["fitError"] <= 0.3
    truth = {z["name"]: Polygon(z["polygon"]) for z in S1["zones"]}
    got = {z["name"]: z for z in r["zones"]}
    assert sorted(got) == sorted(truth)
    for name, poly in truth.items():
        assert _poly(got[name]).hausdorff_distance(poly) <= 0.3, name
        assert got[name]["from"]["name"] == {"kind": "zoning-plan", "file": pdf, "page": 1, "label": name}
        assert got[name].get("staffOnly", False) == (name == "BOH")
    ents = {e["name"]: e for e in r["entrances"]}
    assert ents["Main Entrance"]["kind"] == "entrance" and abs(ents["Main Entrance"]["x"] - 5.5) < 0.5 and ents["Main Entrance"]["y"] > 19
    assert ents["BOH Door"]["kind"] == "door" and abs(ents["BOH Door"]["x"] - 26.5) < 0.5 and ents["BOH Door"]["y"] < 1
    labels = {e["name"]: (e["x"], e["y"]) for e in r["escalatorLabels"]}
    for e in S1["escalators"]:
        # the model's landing (T3) is within B1's 0.5 m of the truth; the label names that landing
        assert math.dist(labels[f"Escalator {e['plan_label']}"], (e["landing_on_L3"]["x"], e["landing_on_L3"]["y"])) < 0.5


def _furnished(model: dict) -> dict:
    """S1 with the interior partitions a furnished SketchUp model has and a zoning plan never draws: a grid of short
    walls (fitting rooms, display bays) that outnumber the outer walls, so most of the model is not on the plan."""
    fp = json.loads(json.dumps(model["floorPlan"]))
    for i in range(12):
        for j in range(6):
            fp["objects"].append({"id": f"bay-{i}-{j}", "kind": "wall", "name": "Wall", "x": 2.5 + i * 2.2, "y": 3 + j * 2.8,
                                  "rotation": 90 * (i % 2), "width": 2.0, "depth": 0.1, "height": 2.4})
    return {**model, "floorPlan": fp}


@pytest.mark.parametrize("pdf", ["S1_zoning.pdf", "S1_zoning_rot90.pdf"])
def test_a_furnished_model_still_lines_up_without_points(client, s1_model, pdf):
    """Round 11b, F1: the client's fixtures model was refused (needsPoints) at the right fit because few of its many
    interior walls are on the plan. Judge the fit by the plan's outline on the model's walls instead."""
    r = _post(client, R11 / pdf, _with_landings(_furnished(s1_model)))
    assert not r["needsPoints"], r["message"]
    truth = {z["name"]: Polygon(z["polygon"]) for z in S1["zones"]}
    for z in r["zones"]:
        assert _poly(z).hausdorff_distance(truth[z["name"]]) <= 0.3, z["name"]


def test_a_furnished_model_with_the_wrong_plan_still_asks_for_points(client, s1_model):
    r = _post(client, N1, _furnished(s1_model))
    assert r["needsPoints"] and r["entrances"] == []


SKP = os.environ.get("RETAILTWIN_TEST_FIXTURES_SKP", "")


@pytest.mark.skipif(not (SKP and Path(SKP).is_file() and P1), reason="set RETAILTWIN_TEST_FIXTURES_SKP and RETAILTWIN_R11_DIR")
def test_client_fixtures_model_lines_up_with_its_zoning_plan(client):
    """The client's furnished .skp (L2 & L3 fixtures) + its zoning plan: lined up with no input, the plan's lease line
    on the model's walls, and nearly every fixture inside a zone (by centre, or within 0.5 m of one)."""
    m = _model(SKP)
    r = _post(client, Path(P1), m)
    assert not r["needsPoints"] and r["fitError"] <= 0.35
    zones = [_poly(z) for z in r["zones"]]
    merch = [o for o in m["floorPlan"]["objects"] if o["kind"] in ("shelf", "gondola", "table", "counter", "display", "fixture")]
    outside = [o for o in merch if min(p.distance(Point(o["x"], o["y"])) for p in zones) > 0.5]
    assert len(merch) > 150 and len(outside) <= 0.02 * len(merch), [(o["name"], o["x"], o["y"]) for o in outside]
    # the booth-row doors inside the lease line are doorways, not entrances; the plan's four openings are entrances
    assert sum(1 for d in r["doorways"] if 16 < d["y"] < 18) >= 4
    assert {e["name"] for e in r["entrances"] if e["kind"] == "entrance"} >= {"Existing Main Entrance", "New Entrance", "New Opening", "Existing Side Entrance"}
    # shoppers enter at the shopfront: every plan entrance sits on the lease line the response gives
    store = Polygon([(p["x"], p["y"]) for p in r["storeOutline"]])
    assert store.area > 1500
    for e in r["entrances"]:
        if e["kind"] == "entrance":
            assert store.exterior.distance(Point(e["x"], e["y"])) <= 0.05, e
    # the model's opening on the north wall behind Skin Spa is no entrance on the plan: a closed door
    north = [e for e in r["entrances"] if e["y"] < 1 and e["x"] > 40]
    assert north and all(e["kind"] == "door" for e in north)
    # the model's ~1.5 m gap from BOH into Device has no door object: it becomes BOH's staff door (and only it)
    doors = [e for e in r["entrances"] if e["kind"] == "door" and e["name"] == "BOH Door"]
    assert len(doors) == 1 and Point(doors[0]["x"], doors[0]["y"]).distance(Point(35.0, 8.85)) < 0.5


@pytest.mark.skipif(not (SKP and Path(SKP).is_file() and P1), reason="set RETAILTWIN_TEST_FIXTURES_SKP and RETAILTWIN_R11_DIR")
@pytest.mark.parametrize("err", [(0, 0), (0.8, -0.6), (-1.2, 1.0)])
def test_client_two_points_by_hand_line_up_as_well_as_the_automatic_fit(client, err):
    """A user clicks two grid crossings on P1 and the same two on the fixtures model, off by up to ~1.5 m: the zones
    land where the automatic fit puts them (lease line on the walls), at the sheet's scale."""
    m = _model(SKP)
    auto = _post(client, Path(P1), m)
    raw = parse(Path(P1).read_bytes(), "p.pdf")
    res = read_zoning(raw)[0]
    t = auto["transform"]
    truth = Transform(t["scale"], t["rotation"], t["dx"], t["dy"])
    unit = lambda x, y: {"x": x / res.scale.metresPerUnit + res.origin.x, "y": y / res.scale.metresPerUnit + res.origin.y}
    # two far-apart corners of the lease line, in plan metres; the model clicks are off by err (one each way)
    ring = np.array(plan_features(raw, res).outline[0])
    a, b = ring[np.argmin(ring.sum(1))], ring[np.argmax(ring.sum(1))]
    (ma, mb) = truth([a, b])
    pts = [{"plan": unit(*a), "model": {"x": ma[0] + err[0], "y": ma[1] + err[1]}},
           {"plan": unit(*b), "model": {"x": mb[0] - err[1], "y": mb[1] + err[0]}}]
    r = _post(client, Path(P1), m, pts)
    assert not r["needsPoints"] and r["transform"]["scale"] == pytest.approx(1)
    assert r["fitError"] <= auto["fitError"] + 0.05
    got = Polygon([(p["x"], p["y"]) for p in r["storeOutline"]])
    want = Polygon([(p["x"], p["y"]) for p in auto["storeOutline"]])
    assert got.symmetric_difference(want).area <= 0.02 * want.area
    assert {e["name"] for e in r["entrances"]} == {e["name"] for e in auto["entrances"]}


def test_s1_escalator_core_lies_over_the_escalators(s1_model):
    raw = parse((R11 / "S1_zoning.pdf").read_bytes(), "S1_zoning.pdf")
    f = plan_features(raw, read_zoning(raw)[0])
    tr, _, ok = align(f, ModelPlan.model_validate(_with_landings(s1_model)["floorPlan"]).objects)
    core = Polygon(tr(np.array(f.core.exterior.coords)))
    assert ok
    for e in S1["escalators"]:
        assert core.distance(Point(e["landing_on_L3"]["x"], e["landing_on_L3"]["y"])) <= 0.3  # landings at the core's ends


def test_wrong_pair_asks_for_two_points_and_applies_nothing(client, s1_model):
    r = _post(client, N1, s1_model)
    assert r["needsPoints"] and r["entrances"] == [] and r["escalatorLabels"] == []
    assert r["transform"] == {"scale": 1, "rotation": 0, "dx": 0, "dy": 0}  # zones stay in the plan's own frame
    assert r["message"]


def test_two_points_set_the_fit(client, s1_model):
    plan_zones = _post(client, N1, s1_model)["zones"]  # plan metres
    res = read_zoning(parse(N1.read_bytes(), N1.name))[0]
    unit = lambda p: {"x": p.x / res.scale.metresPerUnit + res.origin.x, "y": p.y / res.scale.metresPerUnit + res.origin.y}  # file units
    a, b = _poly(plan_zones[0]).centroid, _poly(plan_zones[1]).centroid
    pts = [{"plan": unit(a), "model": {"x": 5, "y": 5}}, {"plan": unit(b), "model": {"x": 5 + b.x - a.x, "y": 5 + b.y - a.y}}]
    r = _post(client, N1, s1_model, pts)
    assert not r["needsPoints"] and abs(r["transform"]["rotation"]) <= 5 and r["transform"]["scale"] == pytest.approx(1)
    # the clicks put it near (5, 5); it then settles onto the model's walls nearby, if its outline fits there
    assert _poly(r["zones"][0]).centroid.distance(Point(5, 5)) < 2 and isinstance(r["fitError"], float)


def test_from_points_turns_and_moves_but_never_scales():
    # the clicks are 1 m apart on the plan and 2 m on the model: a click error, not a scale. The midpoints agree.
    tr = from_points([{"plan": {"x": 0, "y": 0}, "model": {"x": 10, "y": 5}}, {"plan": {"x": 1, "y": 0}, "model": {"x": 10, "y": 7}}])
    assert tr.dump() == {"scale": 1.0, "rotation": 90.0, "dx": 10.0, "dy": 5.5}
    with pytest.raises(ValueError):
        from_points([{"plan": {"x": 0, "y": 0}, "model": {"x": 0, "y": 0}}] * 2)


def test_bad_inputs(client, s1_model):
    files = {"file": ("S1_zoning.pdf", (R11 / "S1_zoning.pdf").read_bytes())}
    assert client.post("/api/v1/import/zoning", files=files, data={"plan": "{"}).status_code == 422
    assert client.post("/api/v1/import/zoning", files=files, data={"plan": json.dumps(s1_model["floorPlan"]), "points": "[1]"}).status_code == 422


def test_a_plan_without_zones_says_so(client, s1_model, tmp_path):
    walls_only = tmp_path / "walls.svg"
    walls_only.write_text('<svg xmlns="http://www.w3.org/2000/svg" width="300mm" height="200mm" viewBox="0 0 300 200">'
                          '<rect x="10" y="10" width="280" height="4" fill="#000"/><rect x="10" y="186" width="280" height="4" fill="#000"/>'
                          '<rect x="10" y="10" width="4" height="180" fill="#000"/><rect x="286" y="10" width="4" height="180" fill="#000"/>'
                          '<rect x="50" y="50" width="100" height="80" fill="#c08040"/></svg>')
    r = _post(client, walls_only, s1_model)
    assert r["zones"] == [] and r["message"] == NO_ZONES_MESSAGE and not r["needsPoints"]


def _escalator_points(obj: Path, origin: dict) -> np.ndarray:
    """Plan positions of every vertex of a face drawn with an escalator material (client OBJ: mm, Y up)."""
    verts, pts, on = [], [], False
    for line in obj.read_text(errors="ignore").splitlines():
        if line.startswith("v "):
            verts.append([float(v) for v in line.split()[1:4]])
        elif line.startswith("usemtl"):
            on = bool(re.search("escalat", line, re.I))
        elif on and line.startswith("f "):
            pts += [verts[int(t.split("/")[0]) - 1] for t in line.split()[1:]]
    p = np.array(pts) / 1000
    return np.stack([p[:, 0] - origin["x"], p[:, 2] - origin["y"]], 1)


@needs_client
def test_client_plan_core_over_the_four_escalators_and_labels(client):
    model = _model(OBJ)
    raw = parse(Path(P1).read_bytes(), "p.pdf")
    f = plan_features(raw, read_zoning(raw)[0])
    tr, err, ok = align(f, ModelPlan.model_validate(model["floorPlan"]).objects)
    assert ok
    core = Polygon(tr(np.array(f.core.exterior.coords)))
    esc = _escalator_points(Path(OBJ), model["origin"])
    assert core.buffer(1.0).contains(MultiPoint(esc))
    r = _post(client, Path(P1), model)
    assert not r["needsPoints"] and len(r["zones"]) == 16
    assert {e["name"] for e in r["entrances"]} >= {"Existing Main Entrance", "New Opening", "New Entrance", "Existing Side Entrance"}
    labels = {e["name"]: e["x"] for e in r["escalatorLabels"]}
    assert sorted(labels) == ["Escalator FROM L2", "Escalator FROM L4", "Escalator TO L2", "Escalator TO L4"]
    mid = core.centroid.x
    assert labels["Escalator TO L4"] < mid and labels["Escalator TO L2"] < mid and labels["Escalator FROM L2"] > mid


@needs_client
def test_client_model_with_the_wrong_plan_asks_for_points(client):
    r = _post(client, N1, _model(OBJ))
    assert r["needsPoints"] and r["entrances"] == []


def test_a_gap_in_the_walls_around_a_staff_zone_is_its_door():
    from app.mapping.geom import Box
    from app.zoning import _wall_gaps
    zone = Polygon([(0, 0), (10, 0), (10, 8), (0, 8)])
    wall = lambda x0, y0, x1, y1: Box((x0 + x1) / 2, (y0 + y1) / 2, max(abs(x1 - x0), 0.2), max(abs(y1 - y0), 0.2), 0).poly
    # walls 0.2 m outside the drawn zone (a plan is never exactly on the model); the east wall has a 1.5 m gap at y 3-4.5
    # and a 0.3 m crack at y 6.5-6.8; the south side has no wall at all (open floor: not a door)
    solids = [wall(-0.2, -0.2, 10.2, -0.2), wall(-0.2, -0.2, -0.2, 8.2), wall(10.2, -0.2, 10.2, 3), wall(10.2, 4.5, 10.2, 6.5), wall(10.2, 6.8, 10.2, 8.2)]
    gaps = _wall_gaps(zone, solids, [])
    assert len(gaps) == 1
    x, y, w, rot = gaps[0]
    assert x == pytest.approx(10, abs=0.05) and y == pytest.approx(3.75, abs=0.2) and w == pytest.approx(1.5, abs=0.3) and rot % 180 == 90
    assert _wall_gaps(zone, solids, [(10.2, 3.75)]) == []  # the model's own door there is used instead
