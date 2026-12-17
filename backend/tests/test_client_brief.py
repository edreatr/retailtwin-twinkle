"""A client brief written as prose is read by the AI onto the form's fields (app/clientform/brief.py). No network: the
AI client is faked."""
import json
from pathlib import Path
from types import SimpleNamespace

from app.clientform.brief import is_prose, read_brief
from app.clientform.reader import read_form

SHEETS = Path(__file__).resolve().parents[2] / "fixtures" / "plain_sheets"

BRIEF = [(1, "Harbourlane Market is a mid-market neighbourhood supermarket in Tampines, refitting its store this year."),
         (1, "Store type Supermarket (neighbourhood, mid-market)"), (1, "Opening hours 8 am to 11 pm daily")] + \
        [(2, f"Line {i} of the brief describes the shoppers and the zones in a full sentence like this one.") for i in range(6)]

ANSWER = {
    "fields": [
        {"name": "store.name", "value": "Harbourlane Market", "page": 1},
        {"name": "store.mrt", "value": "Tampines", "page": 1},
        {"name": "store.type", "value": "Grocery", "page": 1},
        {"name": "store.opens", "value": "08:00", "page": 1},
        {"name": "store.closes", "value": "23:00", "page": 1},
        {"name": "zone.2.name", "value": "Fresh produce", "page": 2},
        {"name": "zone.2.sells", "value": "Leafy greens, fruit, tofu, eggs", "page": 2},
        {"name": "zone.2.brands", "value": "Zespri, Sunkist", "page": 2},
        {"name": "zone.6.name", "value": "Back of house", "page": 3},  # page 3 is not in the brief: page 1 instead
        {"name": "zone.6.role", "value": "Staff only", "page": 2},
        {"name": "store.setting", "value": "In a mall", "page": 1},  # not one of the options: listed, not applied
        {"name": "zone.99.name", "value": "Made up", "page": 1},  # not a field of the form: dropped
        {"name": "footfall.weekday_per_day", "value": "", "page": 1},  # empty: no value
    ],
    "storeNotes": "Mostly residents of nearby HDB estates; about 1,000 m�.",
}


class FakeClient:
    def __init__(self, answer):
        self.calls = 0
        self._text = json.dumps(answer)
        self.beta = SimpleNamespace(messages=SimpleNamespace(create=self._create))

    def _create(self, **kwargs):
        self.calls += 1
        self.kwargs = kwargs
        return SimpleNamespace(content=[SimpleNamespace(type="text", text=self._text)], stop_reason="end_turn", model="claude-opus-5-5")


def test_a_prose_brief_fills_the_forms_fields():
    client = FakeClient(ANSWER)
    out = read_brief(BRIEF, client_factory=lambda: client)
    assert out["formId"] == "plain-document-ai" and out["error"] is None
    r = out["reading"]
    assert r["context"] == {"name": "Harbourlane Market", "mrtStation": "Tampines", "openingHours": {"open": 8, "close": 23}, "retailType": "grocery"}
    assert [(z["row"], z["name"], z["description"], z["brands"], z["role"]) for z in r["zones"]] == [
        (2, "Fresh produce", "Leafy greens, fruit, tofu, eggs", ["Zespri", "Sunkist"], None), (6, "Back of house", None, [], "staff")]
    assert out["values"]["zone.6.name"]["page"] == 1 and out["values"]["zone.2.name"]["label"].startswith("Zone 2")
    assert any("In a mall" in w for w in out["warnings"]) and "zone.99.name" not in out["values"]
    assert r["storeNotes"] == "Mostly residents of nearby HDB estates; about 1,000 m."
    # The brief goes as data with its pages marked; the form's options are in the instructions.
    assert "--- page 2" in client.kwargs["messages"][0]["content"] and "Neighbourhood centre (HDB)" in client.kwargs["system"]


def test_prose_is_told_from_a_sheet():
    assert is_prose(BRIEF)
    assert not is_prose([(1, "Location Orchard Road"), (1, "Shoppers per day 2000")])


def test_the_upload_reads_a_letter_with_the_ai_but_a_sheet_without():
    letter = (SHEETS / "T6_letter_not_read.pdf").read_bytes()
    client = FakeClient(ANSWER)
    assert read_form(letter, ai=True, client_factory=lambda: client)["formId"] == "plain-document-ai" and client.calls == 1
    sheet = FakeClient(ANSWER)
    assert read_form((SHEETS / "T4_full_sheet.pdf").read_bytes(), ai=True, client_factory=lambda: sheet)["formId"] == "plain-document" and sheet.calls == 0
    # Without ai (tests, scripts), nothing calls the AI and the letter is still not guessed at.
    assert read_form(letter)["error"].startswith("This is not the Retail Twin client form")


def test_without_the_ai_the_line_readers_answer_stands():
    def broken():
        raise TypeError("Could not resolve authentication method")
    out = read_form((SHEETS / "T6_letter_not_read.pdf").read_bytes(), ai=True, client_factory=broken)
    assert out["reading"] is None and out["error"].startswith("This is not the Retail Twin client form")


def test_an_answer_with_nothing_in_it_is_no_reading():
    assert read_brief(BRIEF, client_factory=lambda: FakeClient({"fields": [], "storeNotes": ""})) is None
