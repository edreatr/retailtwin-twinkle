"""LTA DataMall "Passenger Volume by Train Stations": download, average and cache.

LTA publishes each month's counts by the 15th of the next month, and serves the last few months. This module keeps
the latest MONTHS published months as one cached JSON file, refreshed on a schedule while the backend runs (see
start_scheduler) and on demand (POST /api/v1/lta/refresh, or `python -m app.lta.station_volume`).

What is cached, per station code as LTA writes it (e.g. "NS24/NE6/CC1"): the average number of TAP-OUTS per day for
each hour 0-23, separately for weekdays and for weekend days + public holidays (LTA's own split), averaged over the
months. The frontend turns these into area volumes and hourly patterns (frontend/src/domain/ltaDerive.ts), since it
holds the station -> area table. Nothing is fetched or cached without LTA_ACCOUNT_KEY in the environment.
"""
from __future__ import annotations

import asyncio
import calendar
import csv
import io
import json
import logging
import os
import urllib.error
import urllib.request
import zipfile
from datetime import UTC, date, datetime
from pathlib import Path

import holidays

log = logging.getLogger("uvicorn.error")  # shown in the server console alongside uvicorn's own messages

API = "https://datamall2.mytransport.sg/ltaodataservice/PV/Train"
MONTHS = 3
CACHE = Path(__file__).resolve().parents[2] / "data" / "lta_station_volume.json"
REFRESH_EVERY_S = 12 * 3600
SOURCE = "LTA DataMall: Passenger Volume by Train Stations"


def account_key() -> str | None:
    return (os.environ.get("LTA_ACCOUNT_KEY") or "").strip() or None


def _get(url: str, headers: dict[str, str] | None = None, timeout: float = 60) -> bytes:
    req = urllib.request.Request(url, headers=headers or {})
    with urllib.request.urlopen(req, timeout=timeout) as r:  # noqa: S310 (fixed https URLs)
        return r.read()


def fetch_month(ym: str, key: str) -> bytes | None:
    """The month's zip ("YYYY-MM"), or None if LTA has not published it (404 or no download link)."""
    try:
        body = _get(f"{API}?Date={ym.replace('-', '')}", {"AccountKey": key, "accept": "application/json"})
    except urllib.error.HTTPError as e:
        if e.code == 404:
            return None
        raise
    link = (json.loads(body).get("value") or [{}])[0].get("Link")
    return _get(link, timeout=120) if link else None


def day_counts(ym: str) -> dict[str, int]:
    """Days of each LTA day type in a month: WEEKDAY, and WEEKENDS/HOLIDAY (Sat, Sun and Singapore public holidays,
    including days observed in lieu)."""
    y, m = map(int, ym.split("-"))
    sg = holidays.Singapore(years=y)
    out = {"WEEKDAY": 0, "WEEKENDS/HOLIDAY": 0}
    for d in range(1, calendar.monthrange(y, m)[1] + 1):
        day = date(y, m, d)
        out["WEEKENDS/HOLIDAY" if day.weekday() >= 5 or day in sg else "WEEKDAY"] += 1
    return out


def parse_month(zip_bytes: bytes) -> tuple[str, list[dict[str, str]]]:
    """The month ("YYYY-MM") and rows of LTA's CSV."""
    with zipfile.ZipFile(io.BytesIO(zip_bytes)) as z:
        name = next(n for n in z.namelist() if n.lower().endswith(".csv"))
        rows = list(csv.DictReader(io.StringIO(z.read(name).decode("utf-8-sig"))))
    return rows[0]["YEAR_MONTH"], rows


def average(months: list[tuple[str, list[dict[str, str]]]]) -> dict[str, dict[str, list[float]]]:
    """Per station code: average tap-outs per day for each hour, by day kind, averaged over the months."""
    stations: dict[str, dict[str, list[float]]] = {}
    for ym, rows in months:
        days = day_counts(ym)
        for r in rows:
            kind = "weekday" if r["DAY_TYPE"] == "WEEKDAY" else "weekend"
            per = stations.setdefault(r["PT_CODE"], {"weekday": [0.0] * 24, "weekend": [0.0] * 24})
            per[kind][int(r["TIME_PER_HOUR"])] += int(r["TOTAL_TAP_OUT_VOLUME"]) / days[r["DAY_TYPE"]] / len(months)
    return {code: {k: [round(v, 1) for v in vals] for k, vals in s.items()} for code, s in sorted(stations.items())}


def _month_before(ym: str) -> str:
    y, m = map(int, ym.split("-"))
    return f"{y - 1}-12" if m == 1 else f"{y}-{m - 1:02d}"


def read_cache() -> dict | None:
    try:
        return json.loads(CACHE.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


def refresh(force: bool = False, today: date | None = None) -> dict:
    """Make sure the cache holds the latest MONTHS published months. Returns {"status": ..., "months": [...]}:
    'no-key', 'up-to-date', 'updated' or 'none-published'."""
    key = account_key()
    if not key:
        return {"status": "no-key", "months": []}
    today = today or date.today()
    cached = read_cache()
    # Look back from last month for the newest published month (at most a few months back).
    ym = _month_before(f"{today.year}-{today.month:02d}")
    newest = None
    for _ in range(6):
        if cached and not force and cached["months"][-1] == ym:
            return {"status": "up-to-date", "months": cached["months"]}
        data = fetch_month(ym, key)
        if data:
            newest = (ym, data)
            break
        ym = _month_before(ym)
    if not newest:
        return {"status": "none-published", "months": cached["months"] if cached else []}
    parsed = [parse_month(newest[1])]
    ym = newest[0]
    while len(parsed) < MONTHS:
        ym = _month_before(ym)
        data = fetch_month(ym, key)
        if not data:
            break
        parsed.append(parse_month(data))
    parsed.sort()
    payload = {
        "source": SOURCE,
        "url": "https://datamall.lta.gov.sg/content/datamall/en/dynamic-data.html",
        "measure": "Average tap-outs per day for each hour 0-23; weekends include Singapore public holidays",
        "months": [m for m, _ in parsed],
        "fetchedAt": datetime.now(UTC).isoformat(timespec="seconds"),
        "stations": average(parsed),
    }
    CACHE.parent.mkdir(parents=True, exist_ok=True)
    CACHE.write_text(json.dumps(payload, separators=(",", ":")), encoding="utf-8")
    return {"status": "updated", "months": payload["months"]}


def snapshot_text(data: dict) -> str:
    """The cache as JSON with one line per station, so a committed snapshot stays readable in diffs."""
    head = {k: v for k, v in data.items() if k != "stations"}
    lines = [f"  {json.dumps(code)}: {json.dumps(v, separators=(',', ':'))}" for code, v in data["stations"].items()]
    return json.dumps(head, indent=1)[:-2] + ',\n "stations": {\n' + ",\n".join(lines) + "\n }\n}\n"


async def _loop() -> None:
    while True:
        try:
            result = await asyncio.to_thread(refresh)
            log.info("LTA station volume: %s %s", result["status"], ", ".join(result["months"]))
        except Exception:  # network or format trouble must never stop the backend
            log.exception("LTA station volume refresh failed")
        await asyncio.sleep(REFRESH_EVERY_S)


def start_scheduler() -> asyncio.Task | None:
    """Check for a newly published month now and every 12 hours. Does nothing without LTA_ACCOUNT_KEY."""
    return asyncio.create_task(_loop()) if account_key() else None


if __name__ == "__main__":
    import argparse

    p = argparse.ArgumentParser(description="Refresh the LTA station volume cache.")
    p.add_argument("--snapshot", type=Path, help="also copy the cache here (e.g. frontend/src/domain/ltaStationVolume.json)")
    p.add_argument("--force", action="store_true", help="download again even if up to date")
    a = p.parse_args()
    from app.main import _load_env_file  # reads backend/.env

    _load_env_file(Path(__file__).resolve().parents[2] / ".env")
    print(refresh(force=a.force or bool(a.snapshot)))
    if a.snapshot and CACHE.is_file():
        a.snapshot.write_text(snapshot_text(read_cache()), encoding="utf-8")
        print("snapshot written to", a.snapshot)
