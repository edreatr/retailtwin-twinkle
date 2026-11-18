"""The 24 x 16 m sample store, generated in four formats, must map back to the same plan (Phase 5 checklist)."""
import pytest

from tests.conftest import STORE, kinds, map_raw, parse

FORMATS = ["dxf", "svg", "pdf", "png"]
MERCH = ("shelf", "gondola", "fixture", "table", "counter")


@pytest.fixture(scope="module")
def raws(client):
    return {f: parse(client, STORE / f"store_24x16.{f}") for f in FORMATS}


@pytest.fixture(scope="module")
def results(client, raws, store_expected):
    # PNG has no units and no OCR, so the user scale is passed (decision 4). The PDF scale is a suggestion, accepted as is.
    return {f: map_raw(client, raws[f], store_expected["png"]["metresPerUnit"] if f == "png" else None) for f in FORMATS}


@pytest.mark.parametrize("fmt,units,mpu", [("dxf", "m", 1.0), ("svg", "mm", 0.001), ("pdf", "pt", None), ("png", "px", None)])
def test_parse_units_and_bounds(raws, fmt, units, mpu):
    raw = raws[fmt]
    assert raw["source"]["type"] == fmt
    assert raw["units"]["name"] in (units, None)
    if mpu is None:
        assert raw["units"]["metresPerUnit"] is None, "page units must never be taken as a world scale"
    else:
        assert raw["units"]["metresPerUnit"] == pytest.approx(mpu)
    b = raw["bounds"]
    assert b["maxX"] > b["minX"] and b["maxY"] > b["minY"]
    assert raw["primitives"]
    if fmt == "png":
        assert raw["raster"] == {"pxWidth": 1400, "pxHeight": 1050}


def test_dxf_layers_and_dimensions(raws):
    prims = raws["dxf"]["primitives"]
    by_layer = lambda name: [p for p in prims if p["layer"] == name and p["type"] in ("polyline", "polygon")]
    assert (len(by_layer("WALL")), len(by_layer("COLUMN")), len(by_layer("ZONE"))) == (8, 4, 5)
    assert len(by_layer("SHELF")) + len(by_layer("GONDOLA")) + len(by_layer("FIXTURE")) == 36
    dims = sorted(p["measurement"] for p in prims if p["type"] == "dimension")
    assert dims == pytest.approx([16.0, 24.0])


def test_dxf_y_is_flipped_down(raws):
    walls = [p for p in raws["dxf"]["primitives"] if p["layer"] == "WALL"]
    ys = [y for p in walls for _, y in p["points"]]
    assert min(ys) == pytest.approx(-0.1, abs=1e-6) and max(ys) == pytest.approx(16.1, abs=1e-6)


@pytest.mark.parametrize("fmt", FORMATS)
def test_size_is_24_by_16(results, fmt):
    plan = results[fmt]["floorPlan"]
    tol = 0.02 if fmt == "png" else 0.01
    # 24 x 16 m centrelines; the plan is the outer wall extent (PLAN-3 decision 10), + 0.2 m walls
    assert plan["widthM"] == pytest.approx(24.2, rel=tol)
    assert plan["depthM"] == pytest.approx(16.2, rel=tol), "the 17 m bug"


@pytest.mark.parametrize("fmt,source,confirm", [("dxf", "file-units", False), ("svg", "file-units", False), ("pdf", "dimension-text", True), ("png", "user", False)])
def test_scale_source(results, store_expected, fmt, source, confirm):
    s = results[fmt]["scale"]
    assert s["source"] == source
    assert s["needsConfirmation"] is confirm
    if fmt == "pdf":
        assert s["metresPerUnit"] == pytest.approx(store_expected["pdf"]["metresPerUnit"], rel=0.01)


def test_png_without_scale_maps_nothing(client, raws):
    r = map_raw(client, raws["png"])
    assert r["scale"]["metresPerUnit"] is None
    assert r["floorPlan"]["objects"] == []


@pytest.mark.parametrize("fmt", ["dxf", "svg", "pdf"])
def test_vector_objects(results, store_expected, fmt):
    r = results[fmt]
    e = store_expected
    assert len(kinds(r, "wall")) == e["walls"]
    assert len(kinds(r, "pillar")) == e["pillars"]
    assert len(kinds(r, "window")) == e["windows"]
    assert len(kinds(r, *MERCH)) == e["fixturesTotal"]  # PDF reads two square displays as tables
    for kind in ("entrance", "exit"):
        found = kinds(r, kind)
        assert len(found) == 1, kind
        assert found[0]["x"] == pytest.approx(e[kind]["x"], abs=0.5), "wrong opening or x mirrored"
        assert found[0]["y"] == pytest.approx(e[kind]["y"], abs=0.5), "y not flipped (DXF) or wrong frame"
    assert sorted(z["name"] for z in r["floorPlan"]["zones"]) == sorted(e["zones"])
    assert all(o["provenance"] == "imported" for o in r["floorPlan"]["objects"])


def test_png_walls_and_columns(results):
    r = results["png"]
    walls = kinds(r, "wall")
    assert 6 <= len(walls) <= 12
    # sample walls: 24.2 + 16 + 16 + 7.5 + 3.3 + 7.8 + 5 + 5 = 84.8 m
    assert sum(w["width"] for w in walls) == pytest.approx(84.8, rel=0.05)
    assert len(kinds(r, "pillar")) == 4
    # PLAN-3 decision 9B: PNG fixtures are traced too, types guessed
    assert len(kinds(r, *MERCH)) == 36
    assert [o["kind"] for o in kinds(r, "door", "entrance", "exit")] == ["door", "door"], "no text: plain doors"


@pytest.mark.parametrize("fmt", FORMATS)
def test_noise_is_ignored(results, fmt):
    # The title and scale bar sit north of y=-1.4 or south of y=17.4 (outside the walls). Nothing may be mapped there.
    for o in results[fmt]["floorPlan"]["objects"]:
        assert -1.0 < o["y"] < 17.0, o
    for z in results[fmt]["floorPlan"]["zones"]:
        assert "SAMPLE STORE" not in z["name"]


@pytest.mark.parametrize("fmt", ["dxf", "svg"])
def test_origin_is_top_left_outer_corner(results, fmt):
    # PLAN-3 decision 10: (0, 0) is the outer corner, so the 0.2 m walls' centrelines sit at 0.1 m
    walls = kinds(results[fmt], "wall")
    north = min(walls, key=lambda w: w["y"])
    assert north["y"] == pytest.approx(0.1, abs=0.05)
    west = min(walls, key=lambda w: w["x"])
    assert west["x"] == pytest.approx(0.1, abs=0.05)


def test_scanned_pdf_takes_the_raster_path(client):
    raw = parse(client, STORE / "store_24x16_scan.pdf")
    assert raw["source"]["type"] == "pdf"
    assert raw["raster"] and raw["raster"]["pxWidth"] > 1000
    assert raw["units"]["metresPerUnit"] is None
    assert any(p["type"] == "polygon" for p in raw["primitives"]), "walls were not traced from the scan"
