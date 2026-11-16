import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.main import app

FIX = Path(__file__).resolve().parents[2] / "fixtures"
STORE = FIX / "store_24x16"
CASE = FIX / "test_case"


@pytest.fixture(scope="session")
def client():
    return TestClient(app)


@pytest.fixture(scope="session")
def store_expected():
    return json.loads((STORE / "expected.json").read_text())


@pytest.fixture(scope="session")
def case_expected():
    return json.loads((CASE / "expected.json").read_text())


def parse(client, path: Path):
    r = client.post("/api/v1/import/parse", files={"file": (path.name, path.read_bytes())})
    assert r.status_code == 200, r.text
    return r.json()


def map_raw(client, raw, metresPerUnit=None):
    body = {"raw": raw} if metresPerUnit is None else {"raw": raw, "metresPerUnit": metresPerUnit}
    r = client.post("/api/v1/import/map", json=body)
    assert r.status_code == 200, r.text
    return r.json()


def kinds(result, *names):
    return [o for o in result["floorPlan"]["objects"] if o["kind"] in names]
