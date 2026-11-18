"""Parser fixes from PLAN-3 (Import/Parsing): SVG DOCTYPE (F9), outlier filter (P6), payload (P4), CRLF and \\U+ DXF (P3)."""
import io
import json
import re

import ezdxf
import pytest

from tests.conftest import STORE, parse

SVG_BODY = b'<svg xmlns="http://www.w3.org/2000/svg" width="200mm" height="100mm" viewBox="0 0 200 100">' \
           b'<rect x="10" y="10" width="180" height="80" fill="#333"/></svg>'
PUBLIC_DOCTYPE = b'<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">'


def post(client, name, data):
    return client.post("/api/v1/import/parse", files={"file": (name, data)})


def dxf_bytes(build, insunits=6) -> str:
    doc = ezdxf.new("R2018")
    doc.header["$INSUNITS"] = insunits
    build(doc.modelspace())
    s = io.StringIO()
    doc.write(s)
    return s.getvalue()


def room(msp, w=10, d=8):
    for a, b in (((0, 0), (w, 0)), ((w, 0), (w, d)), ((w, d), (0, d)), ((0, d), (0, 0))):
        msp.add_line(a, b, dxfattribs={"layer": "WALLS"})


def test_svg_standard_doctype_is_accepted(client):
    r = post(client, "matplotlib.svg", b'<?xml version="1.0"?>' + PUBLIC_DOCTYPE + SVG_BODY)
    assert r.status_code == 200, r.text
    assert r.json()["primitives"]


@pytest.mark.parametrize("doctype", [b'<!DOCTYPE svg [ ]>', b'<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "x.dtd" [ <!ATTLIST svg a CDATA "b"> ]>'])
def test_svg_doctype_with_internal_subset_is_rejected(client, doctype):
    r = post(client, "subset.svg", b'<?xml version="1.0"?>' + doctype + SVG_BODY)
    assert r.status_code == 422


def test_svg_path_without_d_does_not_crash(client):
    svg = SVG_BODY.replace(b"</svg>", b'<defs><path id="DejaVuSans-30" transform="scale(0.015625)"/></defs></svg>')
    assert post(client, "glyph.svg", svg).status_code == 200


def test_outliers_are_dropped_with_a_warning(client):
    def build(msp):
        room(msp)
        msp.add_line((200, 200), (200.5, 200.5))  # a stray marker 190 m away
        msp.add_line((200, 200.5), (200.5, 200))
    raw = parse_bytes(client, "outlier.dxf", dxf_bytes(build).encode())
    assert any(re.fullmatch(r"Dropped \d+ items far from the drawing\.", w) for w in raw["warnings"]), raw["warnings"]
    b = raw["bounds"]
    assert b["maxX"] - b["minX"] < 20, "bounds recomputed without the outlier"


def test_no_outlier_no_warning(client):
    raw = parse_bytes(client, "room.dxf", dxf_bytes(room).encode())
    assert not [w for w in raw["warnings"] if "Dropped" in w]


@pytest.mark.parametrize("name", ["store_24x16.dxf", "store_24x16.svg", "store_24x16.pdf"])
def test_parse_payload_is_lean(client, name):
    r = post(client, name, (STORE / name).read_bytes())
    assert r.status_code == 200
    prims = r.json()["primitives"]
    assert len(r.content) <= 250 * len(prims), f"{len(r.content)} bytes for {len(prims)} primitives"
    assert "null" not in json.dumps(prims), "null fields are left out of primitives (P4)"


def test_crlf_dxf_with_unicode_escape(client):
    text = dxf_bytes(lambda msp: (room(msp), msp.add_text("AREA_M2", dxfattribs={"insert": (5, 4), "height": 0.3})))
    text = text.replace("AREA_M2", "AREA 80 m\\U+00B2").replace("\r\n", "\n").replace("\n", "\r\n")
    raw = parse_bytes(client, "crlf.dxf", text.encode("utf-8"))
    assert {k: raw["units"][k] for k in ("name", "metresPerUnit")} == {"name": "m", "metresPerUnit": 1.0}
    assert [p["text"] for p in raw["primitives"] if p["type"] == "text"] == ["AREA 80 m²"]
    assert sum(p["type"] == "line" for p in raw["primitives"]) == 4


def parse_bytes(client, name, data):
    r = post(client, name, data)
    assert r.status_code == 200, r.text
    return r.json()


def test_store_dxf_still_parses_via_the_strict_reader(client):
    raw = parse(client, STORE / "store_24x16.dxf")
    assert not [w for w in raw["warnings"] if "repaired" in w]
