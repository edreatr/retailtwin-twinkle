"""Read a filled client form (fillable PDF or its Word copy) into `{formId, values, reading, warnings, error}`.

`values` holds every filled field as `{raw, value, page, label}`; `reading` is the same data grouped as the app uses it
(the shape of `fixtures/client_store/B*.expected.json → reading`). A value that is not a number, or not one of a dropdown's
options, is kept in `values` with `value: null` and listed in `warnings`; a blank field is not a value."""
import io
import json
import re
import zipfile
from functools import cache
from pathlib import Path
from xml.etree import ElementTree as ET

import pdfplumber
from pdfminer.psparser import PSLiteral
from pdfminer.pdftypes import resolve1
from pdfminer.utils import decode_text

from .brief import is_prose, read_brief
from .text import document_lines, read_text_lines

# shortcut: the contract and blank PDF are read from the repo's fixtures; package them with the backend if it is ever deployed alone.
FORM_DIR = Path(__file__).resolve().parents[3] / "fixtures" / "client_store"
BLANK_PDF = FORM_DIR / "B0_client_form_blank.pdf"
FORM_ID = "retailtwin-client-form-v1"

NOT_A_FORM = ("This is not the Retail Twin client form, and no store details were found in it. Use the blank form, or "
              "a short sheet with one detail per line, such as 'Location  Orchard Road' or 'Shoppers per day  2000' "
              "(a zoning plan goes in the zoning plan slot).")
FLATTENED = ("This copy of the form has no fillable fields (it was printed or scanned). "
             "Please send the filled form file.")
CHANGED_DOCX = ("This Word copy of the form has been changed (its fields were removed, renamed or copied), so it "
                "can't be read safely. Please fill in a fresh blank form.")

SITES = {"Inside a shopping mall": "mall", "MRT station or linkway": "mrt", "Street front or shophouse": "street",
         "Neighbourhood centre (HDB)": "neighbourhood", "Office building or podium": "office",
         "Tourist attraction or airport": "attraction", "Other / not sure": "other"}
STORE_TYPES = {"Beauty": "beauty", "Fashion": "fashion", "Electronics": "electronics", "Grocery": "grocery",
               "Lifestyle": "lifestyle", "Other": "custom"}
ROLES = {"Destination": "destination", "Impulse": "impulse", "Service (no sales share)": "service", "Staff only": "staff"}
OCCASIONS = {"Normal day": "normal", "Sale or promotion": "promo", "Launch or pop-up": "collab",
             "Festive season": "festive", "Other": "custom"}
DAYS = {"Weekday": "weekday", "Weekend": "weekend"}
NUMBERS = re.compile(r"^(zone\.\d+\.share_pct|scenario\.\d+\.visitors_per_hour|footfall\.(weekday|weekend)_per_day|"
                     r"footfall\.capacity|mix\.\w+_pct|groups\.(pct|avg_size))$")
CLOCK = re.compile(r"^(store\.(opens|closes)|footfall\.peak_(from|to)|scenario\.\d+\.(from|to))$")


@cache
def contract() -> dict[str, dict]:
    return {f["name"]: f for f in json.loads((FORM_DIR / "client_form_fields.json").read_text(encoding="utf-8"))["fields"]}


@cache
def pages() -> dict[str, int]:
    """Page of each field on the blank PDF (the Word copy reports the same pages)."""
    fields, _ = _pdf_fields(BLANK_PDF.read_bytes())
    return {k: p for k, (_, p) in fields.items()}


def _text(v) -> str:
    v = resolve1(v)
    if isinstance(v, bytes):
        return decode_text(v).strip()
    if isinstance(v, PSLiteral):
        return str(v.name).strip()
    return str(v).strip() if isinstance(v, str) else ""


def _pdf_fields(data: bytes) -> tuple[dict[str, tuple[str, int]], bool]:
    """Every named field's text and page, and, when there are none, whether this is some other document (it has text
    that is not the form's) rather than a printed or scanned copy of the form."""
    out: dict[str, tuple[str, int]] = {}
    with pdfplumber.open(io.BytesIO(data)) as pdf:
        for i, page in enumerate(pdf.pages, 1):
            for a in page.annots:
                d = a.get("data") or {}
                if "T" not in d and d.get("Parent") is not None:  # a widget of a field with several widgets
                    d = {**resolve1(d["Parent"]), **({"V": d["V"]} if "V" in d else {})}
                if d.get("T") is not None:
                    out.setdefault(_text(d["T"]), (_text(d.get("V")), i))
        text = "" if out else "".join(p.extract_text() or "" for p in pdf.pages)
    return out, bool(text.strip()) and "retailtwin-client-form" not in text


W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"


def _docx_fields(data: bytes) -> dict[str, str] | None:
    """Content controls by tag; None when the template's controls are not exactly the contract's fields."""
    root = ET.fromstring(zipfile.ZipFile(io.BytesIO(data)).read("word/document.xml"))
    out: dict[str, str] = {}
    for sdt in root.iter(f"{W}sdt"):
        tag = sdt.find(f"{W}sdtPr/{W}tag")
        name = tag.get(f"{W}val") if tag is not None else None
        if name is None or name in out:
            return None
        blank = sdt.find(f"{W}sdtPr/{W}showingPlcHdr") is not None
        out[name] = "" if blank else "".join(t.text or "" for t in sdt.iter(f"{W}t")).strip()
    return out if set(out) == set(contract()) else None


def _num(raw: str, label: str, warnings: list[str]) -> float | None:
    s = raw.replace(",", "").strip()
    pct = s.endswith("%")
    s = s.rstrip("%").strip()
    if not re.fullmatch(r"\d+(\.\d+)?", s):
        warnings.append(f"{label}: '{raw}' is not a number: not applied")
        return None
    n = float(s)
    if pct:
        warnings.append(f"{label}: '{raw}' is read as {n:g}")
    return n


def _dwell(raw: str, label: str, warnings: list[str]) -> dict | None:
    m = re.fullmatch(r"\s*(\d+(?:\.\d+)?)\s*(?:-|–|to)\s*(\d+(?:\.\d+)?)\s*(?:min)?\s*", raw)
    if m:
        lo, hi = sorted((float(m.group(1)), float(m.group(2))))
        return {"base": round((lo + hi) / 2 * 60), "low": round(lo * 60), "high": round(hi * 60)}
    n = _num(re.sub(r"\s*min\s*$", "", raw), label, warnings)
    return None if n is None else {"base": round(n * 60)}


def _value(name: str, raw: str, warnings: list[str]):
    """The app value of one filled field (None when it can't be used, with a warning)."""
    label = contract()[name]["label"]
    if NUMBERS.match(name):
        return _num(raw, label, warnings)
    if name.endswith(".browse_min"):
        return _dwell(raw, label, warnings)
    if name.endswith(".brands"):
        return [b.strip() for b in raw.split(",") if b.strip()]
    if CLOCK.match(name):
        m = re.fullmatch(r"(\d{1,2})(?::00)?", raw)
        if m and int(m.group(1)) < 24:
            return int(m.group(1))
    else:
        table = (SITES if name == "store.setting" else STORE_TYPES if name == "store.type" else ROLES if name.endswith(".role")
                 else OCCASIONS if name.endswith(".occasion") else DAYS if name.endswith(".day") else None)
        if table is None:
            return raw
        if raw in table:
            return table[raw]
    warnings.append(f"{label}: '{raw}' is not one of the form's options: not applied")
    return None


def _reading(values: dict[str, dict], warnings: list[str]) -> dict:
    v = lambda k: values[k]["value"] if k in values else None  # noqa: E731
    raw = lambda k: values[k]["raw"] if k in values else None  # noqa: E731

    ctx = {}
    for key, field in (("name", "store.name"), ("address", "store.address"), ("mrtStation", "store.mrt"), ("siteType", "store.setting")):
        if v(field) is not None:
            ctx[key] = v(field)
    if v("store.opens") is not None and v("store.closes") is not None:
        ctx["openingHours"] = {"open": v("store.opens"), "close": v("store.closes")}
    if v("store.type") is not None:
        ctx["retailType"] = v("store.type")
    if v("store.type_other") is not None:
        ctx["customStoreType"] = v("store.type_other")

    def rows(prefix: str, n: int, keys: list[str]):
        for i in range(1, n + 1):
            filled = [k for k in keys if f"{prefix}.{i}.{k}" in values]
            if filled:
                yield i, filled

    entrances = []
    for i, filled in rows("entrance", 8, ["name", "used_by"]):
        if "name" not in filled:
            warnings.append(f"Entrance {i} has no name: not read")
            continue
        entrances.append({"row": i, "name": v(f"entrance.{i}.name"), "used_by": raw(f"entrance.{i}.used_by")})

    zones = []
    zone_keys = ["name", "sells", "brands", "share_pct", "browse_min", "role", "notes"]
    for i, filled in rows("zone", 24, zone_keys):
        f = lambda k: v(f"zone.{i}.{k}")  # noqa: E731
        if "name" not in filled:
            warnings.append(f"Zone {i} has no name: not read")
            continue
        zones.append({"row": i, "name": f("name"), "description": f("sells"), "brands": f("brands") or [],
                      "weight_pct": f("share_pct"), "dwell_s": f("browse_min"), "role": f("role"), "notes": f("notes"),
                      "refs": {k: f"zone.{i}.{k}" for k in filled}})

    footfall = {k: v(f"footfall.{k}") for k in ("weekday_per_day", "weekend_per_day", "capacity") if v(f"footfall.{k}") is not None}
    if v("footfall.peak_from") is not None and v("footfall.peak_to") is not None:
        footfall["peak"] = [raw("footfall.peak_from"), raw("footfall.peak_to")]

    mix_keys = ("quick", "considered", "exploratory", "social")
    mix = {m: v(f"mix.{m}_pct") for m in mix_keys} if any(f"mix.{m}_pct" in values for m in mix_keys) else None
    groups = {"inGroupsPct": v("groups.pct"), "avgSize": v("groups.avg_size")} if "groups.pct" in values or "groups.avg_size" in values else None

    scenarios = []
    for i, _ in rows("scenario", 4, ["occasion", "day", "from", "to", "visitors_per_hour", "notes"]):
        s = lambda k: v(f"scenario.{i}.{k}")  # noqa: E731
        window = [s("from"), s("to")] if s("from") is not None and s("to") is not None else None
        scenarios.append({"row": i, "preset": s("occasion"), "dayType": s("day"), "window": window,
                          "arrivalsPerHour": s("visitors_per_hour"), "notes": s("notes")})

    return {"context": ctx, "entrances": entrances, "zones": zones, "footfall": footfall, "missionMix": mix,
            "groups": groups, "scenarios": scenarios, "sources": v("sources")}


def _failed(error: str, form_id: str | None = None) -> dict:
    return {"formId": form_id, "values": {}, "reading": None, "warnings": [], "error": error}


def _has_form_controls(data: bytes) -> bool:
    """A Word file with any of the form's content controls is (a changed copy of) the form, not a plain document."""
    root = ET.fromstring(zipfile.ZipFile(io.BytesIO(data)).read("word/document.xml"))
    names = set(contract())
    return any((t := sdt.find(f"{W}sdtPr/{W}tag")) is not None and t.get(f"{W}val") in names for sdt in root.iter(f"{W}sdt"))


def _plain(data: bytes, error: str, ai: bool = False, client_factory=None) -> dict:
    """A file that is not the fillable form: the store and scenario details it gives as plain text, or `error`.
    With `ai`, a document written as prose (a client brief) is read by the AI (`brief.py`); when the AI can't be
    used, the line reader's answer stands."""
    lines = document_lines(data)
    if ai and is_prose(lines):
        brief = read_brief(lines, client_factory)
        if brief is not None:
            return brief
    got = read_text_lines(lines)
    if got is None:
        return _failed(error)
    got["reading"] = _reading(got["values"], got["warnings"])
    return got


def read_form(data: bytes, ai: bool = False, client_factory=None) -> dict:
    """Read a filled client form, or the store and scenario details of a plain PDF or Word file that is not the form.
    `ai`: a written brief may be read by the AI (the upload endpoint; tests pass a fake `client_factory`).
    Never raises for a bad file: `error` says what is wrong and nothing is read."""
    try:
        if data[:2] == b"PK":  # a .docx is a zip
            texts = _docx_fields(data)
            if texts is None:
                return _failed(CHANGED_DOCX) if _has_form_controls(data) else _plain(data, NOT_A_FORM, ai, client_factory)
            fields = {k: (t, pages().get(k, 1)) for k, t in texts.items()}
        elif data[:5] == b"%PDF-":
            fields, other_doc = _pdf_fields(data)
            if not fields:
                return _plain(data, NOT_A_FORM, ai, client_factory) if other_doc else _failed(FLATTENED)
        else:
            return _failed(NOT_A_FORM)
    except Exception:  # a damaged zip or PDF (pdfminer raises many kinds of syntax error)
        return _failed(NOT_A_FORM)

    form_id = fields.get("form_id", ("", 0))[0]
    if form_id != FORM_ID:
        if form_id.startswith("retailtwin-client-form-"):
            # An older version would be read through its field map here; there is none yet.
            return _failed(f"This form is version {form_id.rsplit('-', 1)[-1]}; this app reads {FORM_ID}. "
                           "Download the current blank form and copy the values across.", form_id)
        return _failed(NOT_A_FORM, form_id or None)

    spec = contract()
    warnings: list[str] = []
    values = {}
    for name in spec:  # contract order, so warnings read top to bottom
        raw, page = fields.get(name, ("", 0))
        if raw:
            values[name] = {"raw": raw, "value": _value(name, raw, warnings), "page": page, "label": spec[name]["label"]}
    unknown = sorted(set(fields) - set(spec))
    if unknown:
        warnings.append(f"{len(unknown)} field(s) not on the form were ignored: {', '.join(unknown[:5])}")
    return {"formId": form_id, "values": values, "reading": _reading(values, warnings), "warnings": warnings, "error": None}
