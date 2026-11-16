"""Corrupt and unsupported files fail with a clear {detail}, never a 500 or a traceback."""
import pytest

from tests.conftest import FIX, map_raw, parse

BAD = FIX / "bad"


@pytest.mark.parametrize("name,codes", [
    ("truncated.dxf", {422}),
    ("garbage.pdf", {422}),
    ("not_png.png", {415}),
    ("empty.dxf", {415, 422}),
    ("model.glb", {415}),
])
def test_bad_file(client, name, codes):
    r = client.post("/api/v1/import/parse", files={"file": (name, (BAD / name).read_bytes())})
    assert r.status_code in codes, (r.status_code, r.text)
    detail = r.json()["detail"]
    assert isinstance(detail, str) and detail
    assert "Traceback" not in detail and 'File "' not in detail


def test_too_large(client):
    r = client.post("/api/v1/import/parse", files={"file": ("big.png", b"\x89PNG\r\n\x1a\n" + b"\0" * (25 * 1024 * 1024 + 1))})
    assert r.status_code == 413
    assert r.json()["detail"]


def test_svg_with_entities_rejected(client):
    svg = b'<?xml version="1.0"?><!DOCTYPE svg [<!ENTITY x "boom">]><svg xmlns="http://www.w3.org/2000/svg"><text>&x;</text></svg>'
    r = client.post("/api/v1/import/parse", files={"file": ("x.svg", svg)})
    assert r.status_code in (415, 422)


def test_no_geometry_still_imports_with_warning(client):
    raw = parse(client, BAD / "no_geometry.svg")
    r = map_raw(client, raw, 0.01)
    assert r["floorPlan"]["objects"] == []
    assert r["warnings"]
