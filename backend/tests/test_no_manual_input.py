"""PLAN-4 §3 / §8: every fixture file imports with NO manual input.

parse -> map with no user scale must give `scale.metresPerUnit`, an evidence-based source (never 'assumed' or
'user' for these files) and the plan size within the §3 tolerance of the drawing's true size.
"""
import json
from collections import Counter

import pytest

from tests.conftest import CASE, FIX, STORE, map_raw, parse

PACK = FIX / "test_pack"
CASE2 = FIX / "test_case2"
PT = 0.0254 / 72


def _pack():
    out = []
    for e_path in sorted(PACK.glob("*.expected.json")):
        e = json.loads(e_path.read_text())
        for fmt, name in e["files"].items():
            tol = {"dxf": ("abs", 0.01), "png": ("rel", 0.01)}.get(fmt, ("rel", 0.005))
            out.append((PACK / name, fmt, e["size"], tol))
    return out


def _store():
    files = {"dxf": "store_24x16.dxf", "pdf": "store_24x16.pdf", "svg": "store_24x16.svg", "png": "store_24x16.png",
             "scan": "store_24x16_scan.pdf"}
    return [(STORE / n, f, [24.2, 16.2], ("rel", 0.01)) for f, n in files.items()]


def _case():
    e = json.loads((CASE / "expected.json").read_text())
    # The DXF is a different plan from the SVG/PDF/PNG drawing (see its expected.json note).
    out = [(CASE / "my_first_plan_floor_plan.dxf", "dxf", e["dxf"]["wallExtentM"], ("rel", 0.01))]
    out += [(CASE / f"my_first_plan.{f}", f, e["plan"], ("rel", 0.01 if f == "png" else 0.005)) for f in ("pdf", "svg", "png")]
    return out


CASE2_FILES = {"dxf": "testing_floor_plan.dxf", "pdf": "testing.pdf", "svg": "testing.svg", "png": "testing.png"}
E2 = json.loads((CASE2 / "expected.json").read_text())


def _case2():
    return [(CASE2 / n, f, E2[f]["plan"], ("rel", 0.01 if f == "png" else 0.005)) for f, n in CASE2_FILES.items()]


FILES = _pack() + _store() + _case() + _case2()
assert len(FILES) == 16 + 5 + 4 + 4


@pytest.fixture(scope="module")
def mapped(client):
    out = {}

    def get(path):
        if path not in out:
            raw = parse(client, path)
            out[path] = (raw, map_raw(client, raw))
        return out[path]

    return get


@pytest.mark.parametrize("path,fmt,size,tol", FILES, ids=[f"{p.parent.name}/{p.name}" for p, *_ in FILES])
def test_maps_with_no_user_scale(mapped, path, fmt, size, tol):
    raw, r = mapped(path)
    s, fp = r["scale"], r["floorPlan"]
    assert s["metresPerUnit"], f"{path.name}: no scale without manual input ({s})"
    assert s["source"] not in ("user", "assumed"), (s["source"], s["evidence"], s["note"])
    assert s["needsConfirmation"] is False, (s["source"], s["confidence"], s["note"])
    assert s["evidence"]
    kind, t = tol
    approx = pytest.approx(size, abs=t) if kind == "abs" else pytest.approx(size, rel=t)
    assert [fp["widthM"], fp["depthM"]] == approx, (s["source"], s["metresPerUnit"], s["evidence"])
    assert fp["objects"], "the drawing maps at the automatic scale"


@pytest.mark.parametrize("fmt", list(CASE2_FILES))
def test_case2_counts_at_the_automatic_scale(mapped, fmt):
    """test_case2 counts (pinned at the known scale in test_test_case2) also hold at the automatic scale."""
    e, fp = E2[fmt], mapped(CASE2 / CASE2_FILES[fmt])[1]["floorPlan"]
    kinds = Counter(o["kind"] for o in fp["objects"])
    assert kinds.pop("wall", 0) == e["walls"]
    assert kinds.pop("pillar", 0) == e["pillars"]
    assert dict(kinds) == e.get("objects", {})
    assert sorted(z["name"] for z in fp["zones"]) == e["zones"]


# -- paper size reaches mapping (PLAN-4 §2.1 Units.paperMetresPerUnit) ---------------------------------------------

@pytest.mark.parametrize("name,expected", [
    ("A101_empty_architectural.pdf", PT),
    ("A101_empty_architectural.svg", PT),  # viewBox in pt
    ("A101_empty_architectural.png", 1 / 6102),  # pHYs 6102 px/m = 155 dpi
])
def test_paper_metres_per_unit(mapped, name, expected):
    raw = mapped(PACK / name)[0]
    assert raw["units"]["paperMetresPerUnit"] == pytest.approx(expected, rel=0.01)
    assert raw["units"]["metresPerUnit"] is None, "paper units are never world units"


def test_scanned_pdf_paper_per_pixel(mapped):
    """Scanned PDF: page pt / rendered px (rendered at SCAN_DPI = 300)."""
    raw = mapped(STORE / "store_24x16_scan.pdf")[0]
    assert raw["units"]["paperMetresPerUnit"] == pytest.approx(0.0254 / 300, rel=0.01)


@pytest.mark.parametrize("name", ["A101_empty_architectural.svg", "A101_empty_architectural.png"])
def test_text_reaches_mapping(mapped, name):
    """SVG glyphs are decoded and PNG text is OCR'd into text primitives (PLAN-4 §2.3); spaces may be lost."""
    texts = [(p.get("text") or "").replace(" ", "") for p in mapped(PACK / name)[0]["primitives"] if p["type"] in ("text", "dimension")]
    assert any("20.00m" in t for t in texts), texts[:20]
    assert any("1:100" in t for t in texts), texts[:20]
