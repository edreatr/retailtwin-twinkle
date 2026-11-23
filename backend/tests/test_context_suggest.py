"""AI suggestion endpoints for custom inputs: validated answers, labelled fallbacks, no real API calls."""
import json
from types import SimpleNamespace

import anthropic
import httpx2
import pytest

import app.context.suggest as sg
from app.context.suggest import DEFAULT_MIX, WeightsRequest, normalise_weights

CATS = ["Skincare", "Makeup", "Fragrance"]
WEIGHTS_REQ = {"location": "Orchard MRT, Singapore", "storeType": "Beauty & Wellness", "categories": CATS}
MIX_REQ = {"storeType": "Beauty & Wellness", "scenarioName": "K-beauty pop-up", "description": "A weekend pop-up with a K-pop idol signing.", "dayType": "weekend"}


def mix_answer():
    return {
        "missionMix": {
            "quick": {"base": 15, "low": 10, "high": 20},
            "considered": {"base": 30, "low": 25, "high": 35},
            "exploratory": {"base": 25, "low": 20, "high": 30},
            "social": {"base": 35, "low": 40, "high": 30},  # inverted range on purpose
        },
        "rationale": "A fan event draws groups and browsers.",
    }


def weights_answer():
    return {
        "categories": [
            {"name": "Skincare", "weight": 50, "low": 40, "high": 60, "type": "destination", "rationale": "Core category.", "sources": [], "confidence": "low"},
            {"name": "makeup", "weight": 30, "low": 35, "high": 25, "type": "impulse", "rationale": "Trial-driven.", "sources": ["A real report"], "confidence": "medium"},
            {"name": "Fragrance", "weight": 20, "low": 10, "high": 30, "type": "destination", "rationale": "Gifting.", "sources": [], "confidence": "low"},
        ],
    }


class FakeClient:
    """Stands in for anthropic.Anthropic: records the request, returns a canned response or raises."""

    def __init__(self, text=None, stop_reason="end_turn", raises=None):
        self.calls = []
        self._text, self._stop, self._raises = text, stop_reason, raises
        self.beta = SimpleNamespace(messages=SimpleNamespace(create=self._create))

    def _create(self, **kw):
        self.calls.append(kw)
        if self._raises:
            raise self._raises
        content = [SimpleNamespace(type="text", text=self._text)] if self._text is not None else []
        return SimpleNamespace(content=content, stop_reason=self._stop, model="claude-opus-5-5")


def use(monkeypatch, fake):
    monkeypatch.setattr(sg, "default_client", lambda: fake)
    return fake


def post(client, path, body):
    r = client.post(path, json=body)
    assert r.status_code == 200
    return r.json()


# ---------------------------------------------------------------- mix (custom scenarios)

def test_mix_answer_is_normalised_and_location_is_not_sent(client, monkeypatch):
    fake = use(monkeypatch, FakeClient(json.dumps(mix_answer())))
    body = post(client, "/api/v1/scenario/suggest-mix", MIX_REQ)
    assert body["status"] == "ai-suggested"
    mix = body["missionMix"]
    assert sum(mix[m]["base"] for m in DEFAULT_MIX) == 100
    assert all(mix[m]["low"] <= mix[m]["base"] <= mix[m]["high"] for m in DEFAULT_MIX)
    sent = fake.calls[0]["messages"][0]["content"]
    assert "location" not in json.loads(sent)  # location is applied by the area table, so it is counted once
    assert "K-pop" in sent
    assert fake.calls[0]["output_config"]["format"]["type"] == "json_schema"


def test_mix_falls_back_to_the_survey_proxy(client, monkeypatch):
    use(monkeypatch, FakeClient("{not json"))
    body = post(client, "/api/v1/scenario/suggest-mix", MIX_REQ)
    assert body["status"] == "default-fallback"
    assert {m: body["missionMix"][m]["base"] for m in DEFAULT_MIX} == DEFAULT_MIX
    assert "expected format" in body["error"]


@pytest.mark.parametrize("bad", [{**MIX_REQ, "description": ""}, {**MIX_REQ, "scenarioName": ""}, {k: v for k, v in MIX_REQ.items() if k != "storeType"}])
def test_invalid_mix_requests_are_rejected(client, bad):
    assert client.post("/api/v1/scenario/suggest-mix", json=bad).status_code == 422


# ---------------------------------------------------------------- weights (custom categories)

def test_weights_answer_is_normalised(client, monkeypatch):
    fake = use(monkeypatch, FakeClient(json.dumps(weights_answer())))
    body = post(client, "/api/v1/context/suggest-weights", WEIGHTS_REQ)
    assert body["status"] == "ai-suggested"
    assert [c["name"] for c in body["categories"]] == CATS
    assert sum(c["weight"] for c in body["categories"]) == pytest.approx(100, abs=0.2)
    assert all(c["low"] <= c["weight"] <= c["high"] for c in body["categories"])
    assert "dwell" not in json.dumps(fake.calls[0]["output_config"]["format"]["schema"])


def test_missing_category_gets_mean_weight_and_extras_are_dropped():
    raw = weights_answer()
    raw["categories"] = [raw["categories"][0], {**raw["categories"][2], "name": "Not asked for"}]
    s = normalise_weights(raw, WeightsRequest(**WEIGHTS_REQ), "m")
    assert [c.name for c in s.categories] == CATS
    assert "Not returned" in s.categories[1].rationale
    assert sum(c.weight for c in s.categories) == pytest.approx(100, abs=0.2)


def check_weights_fallback(body, reason):
    assert body["status"] == "default-fallback"
    assert reason in body["error"]
    assert [c["weight"] for c in body["categories"]] == [pytest.approx(33.3, abs=0.1)] * 3
    assert body["model"] is None


def test_no_api_key_falls_back(client, monkeypatch):
    req = httpx2.Request("POST", "https://api.anthropic.com/v1/messages")
    use(monkeypatch, FakeClient(raises=anthropic.AuthenticationError("bad key", response=httpx2.Response(401, request=req), body=None)))
    check_weights_fallback(post(client, "/api/v1/context/suggest-weights", WEIGHTS_REQ), "API key")


def test_real_client_without_any_credential_falls_back(client, monkeypatch):
    """The real SDK with no key raises a plain TypeError at request time; that must still give the fallback, not a 500."""
    for var in ("ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_PROFILE", "ANTHROPIC_FEDERATION_RULE_ID"):
        monkeypatch.delenv(var, raising=False)
    check_weights_fallback(post(client, "/api/v1/context/suggest-weights", WEIGHTS_REQ), "not configured")
    assert post(client, "/api/v1/scenario/suggest-mix", MIX_REQ)["status"] == "default-fallback"


@pytest.mark.parametrize("fake,reason", [
    (FakeClient("{not json"), "expected format"),
    (FakeClient(json.dumps({"categories": [{"name": "Skincare"}]})), "expected format"),
    (FakeClient(json.dumps(weights_answer()), stop_reason="refusal"), "declined"),
    (FakeClient(json.dumps(weights_answer()), stop_reason="max_tokens"), "cut off"),
    (FakeClient(None), "no content"),
    (FakeClient(raises=RuntimeError("boom")), "Unexpected error"),
])
def test_bad_answers_fall_back(client, monkeypatch, fake, reason):
    use(monkeypatch, fake)
    check_weights_fallback(post(client, "/api/v1/context/suggest-weights", WEIGHTS_REQ), reason)


@pytest.mark.parametrize("bad", [
    {"storeType": "Beauty", "categories": []},
    {"storeType": "", "categories": ["A"]},
    {"storeType": "Beauty", "categories": ["A", "a"]},
])
def test_invalid_weight_requests_are_rejected(client, bad):
    assert client.post("/api/v1/context/suggest-weights", json=bad).status_code == 422


# ---- combined Context suggestion: mix, category properties and arrivals in one call ----

CONTEXT_REQ = {"location": "Orchard MRT, Singapore", "storeSetting": "Inside a shopping mall", "storeType": "Beauty & Wellness", "categories": CATS}


def context_answer():
    cats = weights_answer()["categories"]
    props = [
        {"dwellSec": {"base": 45, "low": 30, "high": 60}, "stopMultiplier": 1.2},
        {"dwellSec": {"base": 2, "low": 1, "high": 9000}, "stopMultiplier": 9},  # out of bounds on purpose
        {"dwellSec": {"base": 40, "low": 50, "high": 35}, "stopMultiplier": 0.1},  # inverted, too low
    ]
    return {
        "missionMix": mix_answer()["missionMix"], "mixRationale": "Shopping belt, mall setting.",
        "categories": [{**c, **p} for c, p in zip(cats, props)],
        "arrivalsPerHour": {"base": 120, "low": 150, "high": 80}, "arrivalsRationale": "Busy mall.",
    }


def test_context_answer_is_normalised_and_bounded(client, monkeypatch):
    fake = use(monkeypatch, FakeClient(json.dumps(context_answer())))
    body = post(client, "/api/v1/context/suggest", CONTEXT_REQ)
    assert body["status"] == "ai-suggested"
    assert sum(r["base"] for r in body["missionMix"].values()) == 100
    by = {c["name"]: c for c in body["categories"]}
    assert [c["name"] for c in body["categories"]] == CATS
    assert by["Skincare"]["dwellSec"] == {"base": 45, "low": 30, "high": 60} and by["Skincare"]["stopMultiplier"] == 1.2
    assert by["Makeup"]["dwellSec"] == {"base": 5, "low": 5, "high": 600} and by["Makeup"]["stopMultiplier"] == 2.0
    assert by["Fragrance"]["dwellSec"]["low"] <= by["Fragrance"]["dwellSec"]["base"] <= by["Fragrance"]["dwellSec"]["high"]
    assert by["Fragrance"]["stopMultiplier"] == 0.5
    a = body["arrivalsPerHour"]
    assert a["low"] <= a["base"] <= a["high"] and a["base"] == 120
    sent = json.loads(fake.calls[0]["messages"][0]["content"])
    assert sent["location"] == "Orchard MRT, Singapore" and sent["categories"] == CATS


def test_context_falls_back_to_neutral_defaults(client, monkeypatch):
    use(monkeypatch, FakeClient(raises=anthropic.APIConnectionError(request=httpx2.Request("POST", "https://api.anthropic.com"))))
    body = post(client, "/api/v1/context/suggest", CONTEXT_REQ)
    assert body["status"] == "default-fallback" and body["error"]
    assert {m: r["base"] for m, r in body["missionMix"].items()} == DEFAULT_MIX
    assert all(c["dwellSec"] == {"base": 30, "low": 30, "high": 30} and c["stopMultiplier"] == 1 for c in body["categories"])


def test_invalid_context_requests_are_rejected(client):
    assert client.post("/api/v1/context/suggest", json={**CONTEXT_REQ, "categories": ["A", "a"]}).status_code == 422
    assert client.post("/api/v1/context/suggest", json={**CONTEXT_REQ, "categories": []}).status_code == 422
