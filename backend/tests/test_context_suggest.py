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


REPORT_URL = "https://example.org/beauty-report"


def cite(url=REPORT_URL, title="Beauty report", quote="Skincare leads beauty sales"):
    return SimpleNamespace(type="web_search_result_location", url=url, title=title, cited_text=quote)


def research_reply(*blocks, stop_reason="end_turn"):
    """A research turn: text blocks given as (text, [citations])."""
    content = [SimpleNamespace(type="text", text=t, citations=c) for t, c in blocks]
    return SimpleNamespace(content=content, stop_reason=stop_reason, model="claude-opus-5-5")


class FakeClient:
    """Stands in for anthropic.Anthropic: records the request, returns a canned response or raises. The zone
    estimate's web research (the only call with `tools`) is answered from `research` and recorded apart."""

    def __init__(self, text=None, stop_reason="end_turn", raises=None, research=None):
        self.calls = []
        self.research_calls = []
        self._text, self._stop, self._raises = text, stop_reason, raises
        self._research = research if research is not None else [research_reply(("Skincare leads.", [cite()]))]
        self.beta = SimpleNamespace(messages=SimpleNamespace(create=self._create))

    def _create(self, **kw):
        if "tools" in kw:
            self.research_calls.append(kw)
            if isinstance(self._research, Exception):
                raise self._research
            return self._research[min(len(self.research_calls), len(self._research)) - 1]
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
        "groups": {"quick": {"inGroupsPct": 10, "avgSize": 2.2}, "considered": {"inGroupsPct": 40, "avgSize": 2.3},
                   "exploratory": {"inGroupsPct": 150, "avgSize": 9}, "social": {"inGroupsPct": 90, "avgSize": 1}},  # last two out of bounds
        "groupsRationale": "Mall shoppers often come in pairs.",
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
    g = body["groups"]
    assert g["quick"] == {"inGroupsPct": 10, "avgSize": 2.2}
    assert g["exploratory"] == {"inGroupsPct": 95, "avgSize": 4} and g["social"]["avgSize"] == 2  # clamped
    assert body["groupsRationale"] == "Mall shoppers often come in pairs."


def test_context_falls_back_to_neutral_defaults(client, monkeypatch):
    use(monkeypatch, FakeClient(raises=anthropic.APIConnectionError(request=httpx2.Request("POST", "https://api.anthropic.com"))))
    body = post(client, "/api/v1/context/suggest", CONTEXT_REQ)
    assert body["status"] == "default-fallback" and body["error"]
    assert body["groups"] is None  # the app keeps its built-in group values
    assert {m: r["base"] for m, r in body["missionMix"].items()} == DEFAULT_MIX
    assert all(c["dwellSec"] == {"base": 30, "low": 30, "high": 30} and c["stopMultiplier"] == 1 for c in body["categories"])


def test_invalid_context_requests_are_rejected(client):
    assert client.post("/api/v1/context/suggest", json={**CONTEXT_REQ, "categories": ["A", "a"]}).status_code == 422
    assert client.post("/api/v1/context/suggest", json={**CONTEXT_REQ, "categories": []}).status_code == 422


# ---------------------------------------------------------------- category estimates (Design page)

CATS_REQ = {"location": "Orchard MRT, Singapore", "storeSetting": "Shopping mall", "storeType": "Beauty & Wellness",
            "categories": [{"name": "Skincare", "notes": "Best seller, about half of sales"}, {"name": "Makeup"}, {"name": "Fragrance"}]}


def cat(name, pull, kind, dwell, mult=1.0, ids=(1,), designer=False):
    return {"name": name, "pull": pull, "type": kind, "rationale": "r", "sourceIds": list(ids), "usedDesignerInfo": designer,
            "confidence": "low", "dwellSec": {"base": dwell, "low": dwell * 0.7, "high": dwell * 1.3}, "stopMultiplier": mult}


class SeqClient(FakeClient):
    """Returns the canned answers in turn (the second for the retry)."""

    def __init__(self, answers):
        super().__init__(None)
        self._answers = [json.dumps(a) for a in answers]

    def _create(self, **kw):
        if "tools" not in kw:
            self._text = self._answers[min(len(self.calls), len(self._answers) - 1)]
        return super()._create(**kw)


def test_category_estimate_uses_the_designers_information(client, monkeypatch):
    good = {"categories": [cat("Skincare", 9, "destination", 60), cat("Makeup", 7.4, "destination", 45, 1.3), cat("Fragrance", 14, "impulse", 25, 1.5)]}
    fake = use(monkeypatch, SeqClient([good]))
    body = post(client, "/api/v1/context/suggest-categories", CATS_REQ)
    assert body["status"] == "ai-suggested" and body["warnings"] == [] and len(fake.calls) == 1
    assert [c["name"] for c in body["categories"]] == ["Skincare", "Makeup", "Fragrance"]
    assert [c["weight"] for c in body["categories"]] == [9, 7, 10]  # each zone's own 1-10 pull: rounded, clamped, never shared out
    sent = json.loads(fake.calls[0]["messages"][0]["content"])
    assert "location" not in sent and "storeSetting" not in sent  # general demand: location is applied in Scenario
    assert sent["categories"][0] == {"name": "Skincare", "notes": "Best seller, about half of sales"}
    assert sent["categories"][1] == {"name": "Makeup"}


def test_an_estimate_that_makes_no_sense_is_retried_once_then_flagged(client, monkeypatch):
    req = {**CATS_REQ, "categories": [{"name": "Skincare"}, {"name": "Makeup"}, {"name": "Fragrance"}]}
    odd = {"categories": [cat("Skincare", 5, "destination", 20), cat("Makeup", 5, "impulse", 120), cat("Fragrance", 5, "destination", 30)]}
    fixed = {"categories": [cat("Skincare", 8, "destination", 60), cat("Makeup", 6, "impulse", 20), cat("Fragrance", 5, "destination", 40)]}
    fake = use(monkeypatch, SeqClient([odd, fixed]))
    body = post(client, "/api/v1/context/suggest-categories", req)
    assert len(fake.calls) == 2 and "previous answer had these problems" in fake.calls[1]["messages"][0]["content"]
    assert body["status"] == "ai-suggested" and body["warnings"] == []

    fake = use(monkeypatch, SeqClient([odd, odd]))
    body = post(client, "/api/v1/context/suggest-categories", req)
    assert len(fake.calls) == 2 and len(body["warnings"]) == 1


def test_category_estimate_falls_back_to_labelled_placeholders(client, monkeypatch):
    use(monkeypatch, FakeClient(raises=anthropic.APIConnectionError(request=httpx2.Request("POST", "https://api.anthropic.com"))))
    body = post(client, "/api/v1/context/suggest-categories", CATS_REQ)
    assert body["status"] == "default-fallback" and body["error"]
    assert all(c["weight"] == 5 and c["dwellSec"]["base"] == 30 and c["stopMultiplier"] == 1 and "Placeholder" in c["rationale"] for c in body["categories"])


def test_an_ai_service_error_says_what_the_service_said(client, monkeypatch):
    """R5 8: a bare "(400)" left nobody able to tell a request problem from a billing one."""
    req = httpx2.Request("POST", "https://api.anthropic.com/v1/messages")
    err = anthropic.BadRequestError("Your credit balance is too low to access the Anthropic API.", response=httpx2.Response(400, request=req), body=None)
    use(monkeypatch, FakeClient(raises=err))
    body = post(client, "/api/v1/context/suggest-categories", CATS_REQ)
    assert body["status"] == "default-fallback"
    assert "(400)" in body["error"] and "credit balance is too low" in body["error"]


def test_category_estimate_includes_the_stores_checkout_share(client, monkeypatch):
    base = [cat("Skincare", 8, "destination", 60), cat("Makeup", 6, "impulse", 20), cat("Fragrance", 5, "destination", 40)]
    use(monkeypatch, SeqClient([{"categories": base, "checkoutPct": 120, "checkoutRationale": " Specialist store. "}]))
    body = post(client, "/api/v1/context/suggest-categories", CATS_REQ)
    assert body["checkoutPct"] == 95 and body["checkoutRationale"] == "Specialist store."  # clamped to 2-95%
    use(monkeypatch, SeqClient([{"categories": base}]))  # no share given: none, the app uses its built-in one
    assert post(client, "/api/v1/context/suggest-categories", CATS_REQ)["checkoutPct"] is None
    assert "checkoutPct" in sg.CATEGORIES_SCHEMA["required"] and "conversion" in sg.CATEGORIES_SYSTEM


def test_invalid_category_requests_are_rejected(client):
    assert client.post("/api/v1/context/suggest-categories", json={**CATS_REQ, "categories": [{"name": "A"}, {"name": "a"}]}).status_code == 422
    assert client.post("/api/v1/context/suggest-categories", json={**CATS_REQ, "categories": []}).status_code == 422


def test_zone_name_and_description_go_to_the_ai_together(client, monkeypatch):
    good = {"categories": [cat("Discovery zone", 8, "destination", 90), cat("Checkout", 4, "impulse", 20)]}
    fake = use(monkeypatch, SeqClient([good]))
    req = {**CATS_REQ, "categories": [{"name": "Discovery zone", "description": "new arrivals, new equipment"}, {"name": "Checkout"}]}
    post(client, "/api/v1/context/suggest-categories", req)
    sent = json.loads(fake.calls[0]["messages"][0]["content"])
    assert sent["categories"] == [{"name": "Discovery zone", "description": "new arrivals, new equipment"}, {"name": "Checkout"}]
    assert "zone" in fake.calls[0]["system"].lower()


def test_custom_scenario_call_sends_the_scenario_and_each_zones_description(client, monkeypatch):
    fake = use(monkeypatch, FakeClient(json.dumps(context_answer())))
    req = {**CONTEXT_REQ, "scenarioDescription": "Weekend tasting event", "dayType": "weekend", "categoryDescriptions": ["serums, moisturisers", None, "gift sets"]}
    post(client, "/api/v1/context/suggest", req)
    sent = json.loads(fake.calls[0]["messages"][0]["content"])
    assert sent["scenario"] == "Weekend tasting event" and sent["dayType"] == "weekend"
    assert sent["categories"] == [{"name": "Skincare", "description": "serums, moisturisers"}, {"name": "Makeup"}, {"name": "Fragrance", "description": "gift sets"}]


# ---------------------------------------------------------------- sources for the zone estimate (web research)

def test_every_zone_cites_real_pages_found_by_the_web_search(client, monkeypatch):
    other = "https://example.org/fragrance-survey"
    research = [research_reply(("Skincare leads; ", [cite(quote="Skincare leads beauty sales")]),
                               ("six in ten discover scents by sampling.", [cite(other, "Fragrance survey", "Six in ten discover fragrance by sampling"),
                                                                             cite(quote="Fragrance | is **28%** of prestige")]))]
    good = {"categories": [cat("Skincare", 9, "destination", 60, ids=(1, 1, 99), designer=True), cat("Makeup", 7, "destination", 45),
                           cat("Fragrance", 6, "impulse", 25, ids=(2, 1))]}
    fake = use(monkeypatch, SeqClient([good]))
    fake._research = research
    body = post(client, "/api/v1/context/suggest-categories", CATS_REQ)
    assert body["status"] == "ai-suggested" and body["warnings"] == []
    # The research call searches directly (so results come back as citations) and is told only the zones, not notes.
    tool = fake.research_calls[0]["tools"][0]
    assert tool["name"] == "web_search" and tool["allowed_callers"] == ["direct"] and tool["max_uses"] >= 1
    assert "notes" not in fake.research_calls[0]["messages"][0]["content"]
    # The estimate sees the research with [n] markers and the numbered pages.
    sent = json.loads(fake.calls[0]["messages"][0]["content"])
    assert sent["sources"] == [{"id": 1, "title": "Beauty report", "url": REPORT_URL}, {"id": 2, "title": "Fragrance survey", "url": other}]
    assert "[1]" in sent["research"] and "[2][1]" in sent["research"]
    sk, mk, fr = body["categories"]
    assert [r["url"] for r in sk["references"]] == [REPORT_URL]  # repeats and an unknown number (99) dropped
    assert sk["sources"][0] == "Designer's information"
    assert [r["id"] for r in fr["references"]] == [2, 1]
    # Each zone shows the passage that names it; table marks are cleaned out of quotes.
    assert fr["references"][1]["quote"] == "Fragrance is 28% of prestige" and sk["references"][0]["quote"] == "Skincare leads beauty sales"
    assert "quotes" not in sk["references"][0]


def test_a_zone_without_a_source_is_retried_once_then_flagged(client, monkeypatch):
    bare = {"categories": [cat("Skincare", 9, "destination", 60), cat("Makeup", 7, "destination", 45, ids=()), cat("Fragrance", 6, "impulse", 25)]}
    fake = use(monkeypatch, SeqClient([bare, bare]))
    body = post(client, "/api/v1/context/suggest-categories", CATS_REQ)
    assert len(fake.calls) == 2 and "No source cited for Makeup" in fake.calls[1]["messages"][0]["content"]
    assert body["warnings"] == [w for w in body["warnings"] if "Makeup" in w] and len(body["warnings"]) == 1


def test_a_failed_search_still_estimates_and_says_there_are_no_sources(client, monkeypatch):
    good = {"categories": [cat("Skincare", 9, "destination", 60, ids=()), cat("Makeup", 7, "destination", 45, ids=()), cat("Fragrance", 6, "impulse", 25, ids=())]}
    fake = use(monkeypatch, SeqClient([good]))
    fake._research = anthropic.APIConnectionError(request=httpx2.Request("POST", "https://api.anthropic.com"))
    body = post(client, "/api/v1/context/suggest-categories", CATS_REQ)
    assert body["status"] == "ai-suggested" and len(fake.calls) == 1
    assert "research" not in json.loads(fake.calls[0]["messages"][0]["content"])
    assert all(c["references"] == [] for c in body["categories"])
    assert any(w.startswith("No web sources") for w in body["warnings"])


def test_a_paused_search_turn_is_resumed(client, monkeypatch):
    fake = use(monkeypatch, SeqClient([{"categories": [cat("Skincare", 9, "destination", 60), cat("Makeup", 7, "destination", 45), cat("Fragrance", 6, "impulse", 25)]}]))
    paused = research_reply(("Searching...", []), stop_reason="pause_turn")
    fake._research = [paused, research_reply(("Skincare leads.", [cite()]))]
    body = post(client, "/api/v1/context/suggest-categories", CATS_REQ)
    assert len(fake.research_calls) == 2
    assert fake.research_calls[1]["messages"][-1] == {"role": "assistant", "content": paused.content}
    assert body["categories"][0]["references"][0]["url"] == REPORT_URL


def test_zone_brands_reach_the_research_and_the_estimate(client, monkeypatch):
    """Round 11: brands from the client form are sent with each zone, to the web research and to the estimate."""
    req = {**CATS_REQ, "categories": [{"name": "Skincare", "description": "Prestige skincare", "brands": ["Brand A", " Brand B ", ""]},
                                      {"name": "Makeup"}, {"name": "Fragrance"}]}
    fake = use(monkeypatch, SeqClient([{"categories": [cat("Skincare", 9, "destination", 60), cat("Makeup", 7, "destination", 45), cat("Fragrance", 6, "impulse", 25)]}]))
    fake._research = [research_reply(("Skincare leads.", [cite()]))]
    post(client, "/api/v1/context/suggest-categories", req)
    zones = json.loads(fake.research_calls[0]["messages"][0]["content"])["zones"]
    assert zones[0] == {"name": "Skincare", "description": "Prestige skincare", "brands": ["Brand A", "Brand B"]}
    assert zones[1] == {"name": "Makeup"}
    sent = json.loads(fake.calls[0]["messages"][0]["content"])
    assert sent["categories"][0] == {"name": "Skincare", "description": "Prestige skincare", "brands": ["Brand A", "Brand B"]}


# --- live progress (the streamed zone estimate) ---------------------------------------------------------------------

class _FakeStream:
    """Stands in for `client.beta.messages.stream(...)`: yields content_block_stop events, then the final message."""

    def __init__(self, blocks, final):
        self._blocks, self._final = blocks, final

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def __iter__(self):
        for b in self._blocks:
            yield SimpleNamespace(type="content_block_stop", content_block=b)

    def get_final_message(self):
        return self._final


def test_streamed_estimate_reports_real_searches_and_pages_in_order():
    search = SimpleNamespace(type="server_tool_use", name="web_search", input={"query": "beauty store skincare footfall"})
    results = SimpleNamespace(type="web_search_tool_result", content=[
        SimpleNamespace(type="web_search_result", url="https://example.org/skincare", title="Skincare shoppers 2026"),
        SimpleNamespace(type="web_search_result", url="https://example.org/makeup", title=""),
    ])
    failed = SimpleNamespace(type="web_search_tool_result", content=SimpleNamespace(type="web_search_tool_result_error", error_code="max_uses_exceeded"))
    client = FakeClient()  # no estimate text: the estimate falls back, the research progress is what is checked here
    client.beta.messages.stream = lambda **kw: (client.research_calls.append(kw), _FakeStream([search, results, failed], research_reply(("Skincare leads.", [cite()]))))[1]
    events = []
    out = sg.suggest_categories(sg.CategoriesRequest(storeType="beauty", categories=[{"name": "Skincare"}, {"name": "Makeup"}]), client_factory=lambda: client, on_event=events.append)

    kinds = [e["type"] for e in events]
    assert kinds[0] == "stage" and "Searching the web" in events[0]["text"]
    assert {"type": "search", "query": "beauty store skincare footfall"} in events
    # pages come from the search tool's own results; an error result reports nothing; a missing title falls back to the URL
    assert {"type": "source", "title": "Skincare shoppers 2026", "url": "https://example.org/skincare"} in events
    assert {"type": "source", "title": "https://example.org/makeup", "url": "https://example.org/makeup"} in events
    assert kinds.index("search") < kinds.index("source")
    assert any(e["type"] == "stage" and "Found 1 source" in e["text"] for e in events)
    assert len(client.research_calls) == 1 and out is not None


def test_unstreamed_estimate_reports_nothing_and_still_uses_create():
    client = FakeClient()
    client.beta.messages.stream = lambda **kw: (_ for _ in ()).throw(AssertionError("stream must not be used without on_event"))
    sg.suggest_categories(sg.CategoriesRequest(storeType="beauty", categories=[{"name": "Skincare"}]), client_factory=lambda: client)
    assert len(client.research_calls) == 1
