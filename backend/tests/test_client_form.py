"""Client form reader (round 11, E1–E5): field by field, no AI. B5 always runs; the client forms B1–B4, B6, B7 are read
from RETAILTWIN_R11_DIR (default: the git-ignored importing/round11/) and skipped when it is missing."""
import io
import json
import os
import re
import time
import zipfile
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
R11 = ROOT / "fixtures" / "round11"
CLIENT = Path(os.environ.get("RETAILTWIN_R11_DIR", ROOT / "importing" / "round11"))


def read(client, name: str, data: bytes) -> dict:
    r = client.post("/api/v1/client-form/read", files={"file": (name, data)})
    assert r.status_code == 200, r.text
    return r.json()


def client_file(pattern: str) -> Path:
    hits = sorted(CLIENT.glob(pattern)) if CLIENT.is_dir() else []
    if not hits:
        pytest.skip(f"client file {pattern} not available (set RETAILTWIN_R11_DIR)")
    return hits[0]


def expected(case: str) -> dict:
    p = R11 / f"{case}.expected.json" if case == "B5" else CLIENT / f"{case}.expected.json"
    if not p.is_file():
        pytest.skip(f"{case}.expected.json not available")
    return json.loads(p.read_text(encoding="utf-8"))


def test_b5_reads_exactly(client):
    t = time.perf_counter()
    out = read(client, "B5_S1_form.pdf", (R11 / "B5_S1_form.pdf").read_bytes())
    assert time.perf_counter() - t < 2  # E: form read < 2 s
    assert out["error"] is None
    assert out["formId"] == "retailtwin-client-form-v1"
    assert out["reading"] == expected("B5")["reading"]


def test_b5_every_value_has_field_page_and_label(client):
    out = read(client, "B5_S1_form.pdf", (R11 / "B5_S1_form.pdf").read_bytes())
    v = out["values"]
    assert v["zone.1.share_pct"] == {"raw": "30", "value": 30.0, "page": 2, "label": "Zone 1: Share of sales %"}
    assert v["store.setting"]["value"] == "mall" and v["store.setting"]["page"] == 1
    assert v["footfall.capacity"]["page"] == 4
    assert "zone.9.name" not in v  # a blank field is not a value
    contract = {f["name"] for f in json.loads((R11 / "client_form_fields.json").read_text(encoding="utf-8"))["fields"]}
    assert set(v) <= contract and all(x["page"] >= 1 and x["label"] for x in v.values())


@pytest.mark.parametrize("case,pattern", [("B1", "B1_*.pdf"), ("B2", "B2_*.pdf"), ("B3", "B3_*.pdf")])
def test_client_forms_read_as_expected(client, case, pattern):
    path = client_file(pattern)
    out = read(client, path.name, path.read_bytes())
    assert out["error"] is None
    want = expected(case)["reading"]
    if case in ("B1", "B3"):
        # Fixture erratum: the PDF's field value and its appearance both say "Jan-Oct" (hyphen); the expected JSON was
        # written from the generator's source text ("Jan–Oct", en dash), which the PDF writer could not encode.
        assert "Jan-Oct" in out["reading"]["sources"]
        want = {**want, "sources": want["sources"].replace("Jan–Oct", "Jan-Oct")}
    assert out["reading"] == want


def test_b3_lists_the_values_it_could_not_read(client):
    path = client_file("B3_*.pdf")
    w = " | ".join(read(client, path.name, path.read_bytes())["warnings"])
    assert "'a few' is not a number" in w and "Zone 12" in w
    assert "'14%' is read as 14" in w


@pytest.mark.parametrize("case,pattern,message", [
    ("B4", "*GROSS*LAYOUT*.pdf", "This is not the Retail Twin client form"),
    ("B6", "B6_*.pdf", "This is not the Retail Twin client form"),
    ("B7", "B7_*.pdf", "This copy of the form has no fillable fields"),
])
def test_not_a_form_reads_nothing(client, case, pattern, message):
    path = client_file(pattern)
    out = read(client, path.name, path.read_bytes())
    assert out["error"].startswith(message)
    assert out["reading"] is None and out["values"] == {}


def test_a_text_file_is_not_the_form(client):
    out = read(client, "notes.txt", b"hello")
    assert out["error"].startswith("This is not the Retail Twin client form") and out["reading"] is None


def test_blank_pdf_download(client):
    r = client.get("/api/v1/client-form/blank.pdf")
    assert r.status_code == 200 and r.headers["content-type"] == "application/pdf"
    assert r.content == (R11 / "B0_client_form_blank.pdf").read_bytes()


def test_blank_pdf_reads_as_an_empty_form(client):
    out = read(client, "B0.pdf", (R11 / "B0_client_form_blank.pdf").read_bytes())
    assert out["error"] is None and out["reading"]["zones"] == [] and out["reading"]["scenarios"] == []


# --- the Word copy ---------------------------------------------------------------------------------------------------

def blank_docx(client) -> bytes:
    r = client.get("/api/v1/client-form/blank.docx")
    assert r.status_code == 200
    assert r.headers["content-type"] == "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    return r.content


def fill_docx(blank: bytes, values: dict[str, str]) -> bytes:
    """Type values into the Word copy's content controls (as Word does: the placeholder flag goes, the text is set)."""
    zin = zipfile.ZipFile(io.BytesIO(blank))
    xml = zin.read("word/document.xml").decode()

    def fill(m: re.Match) -> str:
        sdt = m.group(0)
        tag = re.search(r'<w:tag w:val="([^"]+)"', sdt).group(1)
        if tag not in values:
            return sdt
        text = values[tag].replace("&", "&amp;").replace("<", "&lt;").replace('"', "&quot;")
        sdt = sdt.replace("<w:showingPlcHdr/>", "")
        return re.sub(r"<w:t(?: [^>]*)?>[^<]*</w:t>", f'<w:t xml:space="preserve">{text}</w:t>', sdt, count=1)

    xml = re.sub(r"<w:sdt>.*?</w:sdt>", fill, xml, flags=re.S)
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        for item in zin.infolist():
            z.writestr(item, xml if item.filename == "word/document.xml" else zin.read(item))
    return out.getvalue()


def test_blank_docx_has_one_tagged_control_per_field(client):
    xml = zipfile.ZipFile(io.BytesIO(blank_docx(client))).read("word/document.xml").decode()
    tags = re.findall(r'<w:tag w:val="([^"]+)"', xml)
    contract = [f["name"] for f in json.loads((R11 / "client_form_fields.json").read_text(encoding="utf-8"))["fields"]]
    assert tags == contract


def test_docx_filled_with_b5_values_reads_the_same_as_b5(client):
    pdf = read(client, "B5_S1_form.pdf", (R11 / "B5_S1_form.pdf").read_bytes())
    filled = fill_docx(blank_docx(client), {k: v["raw"] for k, v in pdf["values"].items()})
    out = read(client, "B5_S1_form.docx", filled)
    assert out["error"] is None
    assert out["reading"] == pdf["reading"]
    assert out["values"] == pdf["values"]


def test_blank_docx_reads_as_an_empty_form(client):
    out = read(client, "blank.docx", blank_docx(client))
    assert out["error"] is None and out["values"] == {"form_id": out["values"]["form_id"]}


def test_docx_with_a_changed_template_is_refused(client):
    blank = blank_docx(client)
    zin = zipfile.ZipFile(io.BytesIO(blank))
    xml = zin.read("word/document.xml").decode().replace('w:val="zone.3.name"', 'w:val="my own field"')
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w") as z:
        for item in zin.infolist():
            z.writestr(item, xml if item.filename == "word/document.xml" else zin.read(item))
    res = read(client, "changed.docx", out.getvalue())
    assert res["error"] and "changed" in res["error"] and res["reading"] is None


def test_unknown_form_version_gets_a_message(client):
    filled = fill_docx(blank_docx(client), {"form_id": "retailtwin-client-form-v9"})
    res = read(client, "v9.docx", filled)
    assert res["error"] and "v9" in res["error"] and res["reading"] is None
