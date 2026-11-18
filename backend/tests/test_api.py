"""API contract: versioned routes, re-map without upload, output matches shared/geometry.schema.json."""
import json

import pytest
from app.models import ImportResult, RawPrimitives
from tests.conftest import FIX, STORE, map_raw, parse


def test_unversioned_route_is_404(client):
    assert client.post("/api/import/parse").status_code == 404
    assert client.get("/api/health").status_code == 404


def test_parse_requires_a_file(client):
    assert client.post("/api/v1/import/parse").status_code == 422


def test_map_rejects_bad_scale(client):
    raw = parse(client, STORE / "store_24x16.dxf")
    assert client.post("/api/v1/import/map", json={"raw": raw, "metresPerUnit": 0}).status_code == 422


def test_remap_with_double_scale(client):
    raw = parse(client, STORE / "store_24x16.svg")
    r1 = map_raw(client, raw)
    r2 = map_raw(client, raw, 0.002)
    # outer wall extent (PLAN-3 decision 10): 24.2 x 16.2 m at the file scale
    assert r2["floorPlan"]["widthM"] == pytest.approx(48.4, rel=0.01)
    assert r2["floorPlan"]["depthM"] == pytest.approx(32.4, rel=0.01)
    assert r2["scale"]["source"] == "user"
    # ids are stable across re-maps (imp-<kind>-<n>)
    assert [o["id"] for o in r1["floorPlan"]["objects"]] == [o["id"] for o in r2["floorPlan"]["objects"]]


@pytest.mark.parametrize("path", sorted((FIX / "store_24x16").glob("store_24x16.*")) + sorted((FIX / "test_case").glob("my_first_plan*")), ids=lambda p: p.name)
def test_output_matches_contract(client, path):
    raw = parse(client, path)
    RawPrimitives.model_validate(raw)
    ImportResult.model_validate(map_raw(client, raw, 0.02 if path.suffix == ".png" else None))


def test_shared_schema_is_up_to_date():
    from pydantic.json_schema import models_json_schema

    from app import models as m

    shared = json.loads((FIX.parent / "shared" / "geometry.schema.json").read_text())
    _, built = models_json_schema([(x, "validation") for x in (m.RawPrimitives, m.ImportResult, m.MapRequest)], ref_template="#/$defs/{model}")
    assert built["$defs"] == shared["$defs"], "regenerate shared/geometry.schema.json from backend/app/models.py"
