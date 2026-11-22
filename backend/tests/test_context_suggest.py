"""POST /api/v1/context/suggest: validated AI suggestion of mix and weights, with a labelled fallback. No real API calls."""
import json
from types import SimpleNamespace

import anthropic
import httpx2
import pytest

import app.context.suggest as sg
from app.context.suggest import DEFAULT_MIX, SuggestRequest, normalise

CATS = ["Skincare", "Makeup", "Fragrance"]
REQ = {"location": "Orchard MRT, Singapore", "storeType": "Beauty & Wellness", "categories": CATS}


def answer(**over):
    body = {
        "missionMix": {
            "quick": {"base": 30, "low": 20, "high": 40},
            "considered": {"base": 40, "low": 30, "high": 50},
            "exploratory": {"base": 20, "low": 10, "high": 25},
            "social": {"base": 15, "low": 10, "high": 20},
        },
        "mixRationale": "Orchard draws leisure shoppers.",
        "categories": [
            {"name": "Skincare", "weight": 50, "low": 40, "high": 60, "type": "destination", "rationale": "Core category.", "sources": [], "confidence": "low"},
            {"name": "makeup", "weight": 30, "low": 35, "high": 25, "type": "impulse", "rationale": "Trial-driven.", "sources": ["A real report"], "confidence": "medium"},
            {"name": "Fragrance", "weight": 20, "low": 10, "high": 30, "type": "destination", "rationale": "Gifting.", "sources": [], "confidence": "low"},
        ],
    }
    body.update(over)
    return body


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


def post(client):
    r = client.post("/api/v1/context/suggest", json=REQ)
    assert r.status_code == 200
    return r.json()


def test_valid_answer_is_normalised(client, monkeypatch):
    fake = use(monkeypatch, FakeClient(json.dumps(answer())))
    body = post(client)
    assert body["status"] == "ai-suggested"
    assert body["error"] is None
    mix = body["missionMix"]
    assert sum(mix[m]["base"] for m in DEFAULT_MIX) == 100
    assert all(mix[m]["low"] <= mix[m]["base"] <= mix[m]["high"] for m in DEFAULT_MIX)
    names = [c["name"] for c in body["categories"]]
    assert names == CATS  # exactly the requested categories, spelled as requested, in order
    assert sum(c["weight"] for c in body["categories"]) == pytest.approx(100, abs=0.2)
    assert all(c["low"] <= c["weight"] <= c["high"] for c in body["categories"])  # makeup's inverted range is fixed
    assert body["inputs"]["categories"] == CATS
    # The request asked for structured JSON and never sent behaviour parameters to suggest.
    kw = fake.calls[0]
    assert kw["output_config"]["format"]["type"] == "json_schema"
    assert kw["fallbacks"] == "default"
    assert "dwell" not in json.dumps(kw["output_config"]["format"]["schema"])


def test_missing_category_gets_mean_weight_and_extras_are_dropped(monkeypatch):
    raw = answer()
    raw["categories"] = [raw["categories"][0], {**raw["categories"][2], "name": "Not asked for"}]
    s = normalise(raw, SuggestRequest(**REQ), "m")
    assert [c.name for c in s.categories] == CATS
    assert "Not returned" in s.categories[1].rationale
    assert sum(c.weight for c in s.categories) == pytest.approx(100, abs=0.2)


def check_fallback(body, reason):
    assert body["status"] == "default-fallback"
    assert reason in body["error"]
    assert {m: body["missionMix"][m]["base"] for m in DEFAULT_MIX} == DEFAULT_MIX
    assert [c["weight"] for c in body["categories"]] == [pytest.approx(33.3, abs=0.1)] * 3
    assert body["model"] is None


def test_no_api_key_falls_back(client, monkeypatch):
    req = httpx2.Request("POST", "https://api.anthropic.com/v1/messages")
    err = anthropic.AuthenticationError("bad key", response=httpx2.Response(401, request=req), body=None)
    use(monkeypatch, FakeClient(raises=err))
    check_fallback(post(client), "API key")


def test_unconfigured_client_falls_back(client, monkeypatch):
    def boom():
        raise anthropic.AnthropicError("no credentials")

    monkeypatch.setattr(sg, "default_client", boom)
    check_fallback(post(client), "not configured")


def test_real_client_without_any_credential_falls_back(client, monkeypatch):
    """The real SDK with no key raises a plain TypeError at request time; that must still give the fallback, not a 500."""
    for var in ("ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_PROFILE", "ANTHROPIC_FEDERATION_RULE_ID"):
        monkeypatch.delenv(var, raising=False)
    check_fallback(post(client), "not configured")


def test_any_other_error_falls_back(client, monkeypatch):
    use(monkeypatch, FakeClient(raises=RuntimeError("boom")))
    check_fallback(post(client), "Unexpected error")


@pytest.mark.parametrize("fake,reason", [
    (FakeClient("{not json"), "expected format"),
    (FakeClient(json.dumps({"missionMix": {}})), "expected format"),
    (FakeClient(json.dumps(answer()), stop_reason="refusal"), "declined"),
    (FakeClient(json.dumps(answer()), stop_reason="max_tokens"), "cut off"),
    (FakeClient(None), "no content"),
])
def test_bad_answers_fall_back(client, monkeypatch, fake, reason):
    use(monkeypatch, fake)
    check_fallback(post(client), reason)


@pytest.mark.parametrize("bad", [
    {"storeType": "Beauty", "categories": []},
    {"storeType": "", "categories": ["A"]},
    {"storeType": "Beauty", "categories": ["A", "a"]},
])
def test_invalid_requests_are_rejected(client, bad):
    assert client.post("/api/v1/context/suggest", json=bad).status_code == 422
