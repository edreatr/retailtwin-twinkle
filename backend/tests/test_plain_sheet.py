"""A plain PDF or Word sheet (not the fillable client form) fills the store and scenario details.

Fixtures: fixtures/plain_sheets (synthetic; regenerate with `uv run --project backend python fixtures/plain_sheets/generate.py`)."""
from pathlib import Path

import pytest

from app.clientform.reader import read_form
from app.clientform.text import read_text_lines

SHEETS = Path(__file__).resolve().parents[2] / "fixtures" / "plain_sheets"
STORE = Path(__file__).resolve().parents[2] / "fixtures" / "client_store"


def read(name: str) -> dict:
    return read_form((SHEETS / name).read_bytes())


def test_location_and_mall_only():
    out = read("T1_location_only.pdf")
    assert out["error"] is None and out["formId"] == "plain-document"
    assert out["reading"]["context"] == {"address": "Example Mall", "mrtStation": "Somerset Road", "siteType": "mall"}
    assert out["values"]["store.mrt"]["label"] == "Location" and out["values"]["store.mrt"]["page"] == 1


@pytest.mark.parametrize("name, preset, per_day", [("T2_festive.pdf", "festive", 2000), ("T3_sale.pdf", "promo", 20000),
                                                   ("T5_sale_sheet.docx", "promo", 20000)])
def test_occasion_shoppers_a_day_and_one_kind_of_shopper(name, preset, per_day):
    r = read(name)["reading"]
    assert r["scenarios"] == [{"row": 1, "preset": preset, "dayType": None, "window": None, "arrivalsPerHour": None, "notes": None}]
    # A day figure with no weekday / weekend is the typical day for whichever day the scenario is.
    assert r["footfall"] == {"weekday_per_day": per_day, "weekend_per_day": per_day}
    assert r["missionMix"] == {"quick": 20, "considered": None, "exploratory": None, "social": None}


def test_full_sheet():
    r = read("T4_full_sheet.pdf")["reading"]
    assert r["context"] == {"name": "Example Beauty", "mrtStation": "Bugis", "siteType": "mall", "openingHours": {"open": 10, "close": 22}, "retailType": "beauty"}
    assert r["footfall"] == {"weekday_per_day": 1500, "weekend_per_day": 2400, "capacity": 150}
    assert r["missionMix"] == {"quick": 25, "considered": 35, "exploratory": 30, "social": 10}
    assert r["groups"] == {"inGroupsPct": 40, "avgSize": 2.5}
    assert r["scenarios"][0]["preset"] == "normal" and r["scenarios"][0]["dayType"] == "weekend"


def test_a_letter_is_not_guessed_at():
    out = read("T6_letter_not_read.pdf")
    assert out["reading"] is None and out["error"].startswith("This is not the Retail Twin client form")


@pytest.mark.parametrize("name", ["S1_zoning.pdf", "S1_zoning_rot90.pdf"])
def test_zoning_plans_are_not_sheets(name):
    out = read_form((STORE / name).read_bytes())
    assert out["reading"] is None and out["error"].startswith("This is not the Retail Twin client form")


def test_the_fillable_form_is_still_read_as_the_form():
    assert read_form((STORE / "B5_S1_form.pdf").read_bytes())["formId"] == "retailtwin-client-form-v1"


def lines(*text: str) -> dict | None:
    return read_text_lines([(1, t) for t in text])


def test_wordings():
    r = lines("Nearest MRT: Orchard", "Opening hours 10:00–22:00 daily", "2,000 shoppers a day", "Weekend visitors per day: 3,100",
              "Visitors per hour 180", "Time 15:00 - 19:00", "Exploratory 30", "Social leisure 10%", "Store capacity (max inside) 250")
    v = {k: x["value"] for k, x in r["values"].items()}
    assert v["store.mrt"] == "Orchard" and (v["store.opens"], v["store.closes"]) == (10, 22)
    assert v["footfall.weekday_per_day"] == 2000 and v["footfall.weekend_per_day"] == 2000  # the first figure wins
    assert v["scenario.1.visitors_per_hour"] == 180 and (v["scenario.1.from"], v["scenario.1.to"]) == (15, 19)
    assert v["mix.exploratory_pct"] == 30 and v["mix.social_pct"] == 10 and v["footfall.capacity"] == 250
    assert any("given twice" in w for w in r["warnings"])


def test_headings_placeholders_and_sentences_are_not_values():
    assert lines("4. Footfall", "Nearest MRT station —", "Address (mall, level)") is None
    assert lines("We think about 2,100 people a day come in on weekdays and maybe 3,200 at weekends.", "Thanks") is None
    # An occasion the app has no preset for is listed, not guessed.
    r = lines("Location Bugis", "Mall name Example Mall", "Period Anniversary party")
    assert "scenario.1.occasion" not in r["values"] and any("Anniversary" in w for w in r["warnings"])


def test_one_detail_is_not_enough_to_call_it_a_sheet():
    assert lines("Location Bugis") is None


@pytest.mark.parametrize("name", sorted(p.name for p in SHEETS.iterdir() if p.suffix in (".pdf", ".docx")))
def test_frontend_fixtures_match_the_reader(name):
    """The frontend tests apply these stored readings: they must be exactly what the reader returns."""
    import json
    stored = json.loads((SHEETS / f"{Path(name).stem}.read.json").read_text(encoding="utf-8"))
    assert read(name) == stored
