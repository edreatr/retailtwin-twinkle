"""LTA station volume: day counts, averaging, the cache endpoints and refresh, without calling LTA."""
import io
import json
import zipfile
from datetime import date

from fastapi.testclient import TestClient

from app.lta import station_volume as sv
from app.main import app

HEADER = "YEAR_MONTH,DAY_TYPE,TIME_PER_HOUR,PT_TYPE,PT_CODE,TOTAL_TAP_IN_VOLUME,TOTAL_TAP_OUT_VOLUME"


def month_zip(ym: str, rows: list[str]) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr(f"transport_node_train_{ym.replace('-', '')}.csv", "\n".join([HEADER, *rows]))
    return buf.getvalue()


def test_day_counts_put_public_holidays_with_weekends():
    # August 2026: 10 weekend days, plus Monday 10 August (National Day observed).
    assert sv.day_counts("2026-08") == {"WEEKDAY": 20, "WEEKENDS/HOLIDAY": 11}
    assert sv.day_counts("2026-09") == {"WEEKDAY": 22, "WEEKENDS/HOLIDAY": 8}


def test_average_is_per_day_and_per_month():
    sep = sv.parse_month(month_zip("2026-09", ["2026-09,WEEKDAY,18,TRAIN,NS22/TE14,0,2200", "2026-09,WEEKENDS/HOLIDAY,13,TRAIN,NS22/TE14,0,800"]))
    out = sv.average([sep])
    assert out["NS22/TE14"]["weekday"][18] == 100.0  # 2200 tap-outs over 22 weekdays
    assert out["NS22/TE14"]["weekend"][13] == 100.0  # 800 over 8 weekend days
    assert len(out["NS22/TE14"]["weekday"]) == 24


def test_refresh_keeps_the_latest_published_months(tmp_path, monkeypatch):
    monkeypatch.setattr(sv, "CACHE", tmp_path / "cache.json")
    monkeypatch.setenv("LTA_ACCOUNT_KEY", "test-key")
    published = {m: month_zip(m, [f"{m},WEEKDAY,9,TRAIN,EW13/NS25,0,100"]) for m in ["2026-07", "2026-08", "2026-09", "2026-10"]}
    calls: list[str] = []

    def fake_fetch(ym, key):
        calls.append(ym)
        return published.get(ym)

    monkeypatch.setattr(sv, "fetch_month", fake_fetch)
    # 7 December: November is not published yet, so the newest three are August to October.
    assert sv.refresh(today=date(2026, 12, 7)) == {"status": "updated", "months": ["2026-08", "2026-09", "2026-10"]}
    calls.clear()
    assert sv.refresh(today=date(2026, 12, 7))["status"] == "up-to-date"
    assert calls == ["2026-11"]  # one check for the next month, nothing downloaded


def test_refresh_without_a_key_does_nothing(tmp_path, monkeypatch):
    monkeypatch.setattr(sv, "CACHE", tmp_path / "cache.json")
    monkeypatch.delenv("LTA_ACCOUNT_KEY", raising=False)
    assert sv.refresh()["status"] == "no-key"
    assert not (tmp_path / "cache.json").exists()


def test_station_volume_endpoint(tmp_path, monkeypatch):
    client = TestClient(app)
    monkeypatch.setattr(sv, "CACHE", tmp_path / "cache.json")
    assert client.get("/api/v1/lta/station-volume").status_code == 404
    (tmp_path / "cache.json").write_text(json.dumps({"months": ["2026-10"], "stations": {"CG2": {"weekday": [0] * 24, "weekend": [0] * 24}}}))
    r = client.get("/api/v1/lta/station-volume")
    assert r.status_code == 200 and r.json()["months"] == ["2026-10"]


def test_snapshot_text_is_valid_json_with_one_line_per_station():
    data = {"source": "s", "months": ["2026-10"], "stations": {"CG2": {"weekday": [1] * 24, "weekend": [2] * 24}, "NS1/EW24": {"weekday": [0] * 24, "weekend": [0] * 24}}}
    text = sv.snapshot_text(data)
    assert json.loads(text) == data
    assert sum(1 for line in text.splitlines() if line.lstrip().startswith('"CG2"') or line.lstrip().startswith('"NS1/EW24"')) == 2
