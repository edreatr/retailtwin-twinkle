"""AI suggestions for inputs the lookup tables do not cover (docs/MODEL.md, "Context and AI suggestions").

Built-in scenarios and built-in categories take their numbers from lookup tables in the front end, each with a short
written justification. The AI is called only for what those tables cannot cover:

- suggest_mix:     the mission mix for a CUSTOM scenario, from the user's description of it. Location is NOT sent: the
                   area lookup table applies location on top, so location is counted once.
- suggest_weights: relative category weights when the store has CUSTOM categories.

The AI never suggests behaviour values (speed, stop chance, dwell): those come from the cited model in
frontend/src/domain/model.ts. Answers are hypotheses to edit and replace with measured counts. The API key is read from
the backend's environment (ANTHROPIC_API_KEY) and never reaches the front end. Any failure returns documented defaults,
labelled 'default-fallback', so the workflow never depends on the AI.
"""
from __future__ import annotations

import json
import logging
import os
from datetime import datetime, timezone
from typing import Any, Callable, Literal

import anthropic
from pydantic import BaseModel, Field, ValidationError, field_validator

MISSIONS = ("quick", "considered", "exploratory", "social")
DEFAULT_MIX = {"quick": 32, "considered": 43, "exploratory": 14, "social": 11}
FALLBACK_RANGE = 0.25  # ± around each default; a labelled assumption
MODEL = os.environ.get("RETAILTWIN_SUGGEST_MODEL", "claude-opus-5-5")
logger = logging.getLogger(__name__)

ClientFactory = Callable[[], Any]


def default_client() -> anthropic.Anthropic:
    # Reads ANTHROPIC_API_KEY (or another configured credential) from the backend environment.
    return anthropic.Anthropic(timeout=180.0, max_retries=1)


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


# --------------------------------------------------------------------------------------------------------------------
# Request / response models
# --------------------------------------------------------------------------------------------------------------------

class WeightsRequest(BaseModel):
    location: str | None = Field(default=None, max_length=200)
    storeType: str = Field(min_length=1, max_length=100)
    categories: list[str] = Field(min_length=1, max_length=30)

    @field_validator("categories")
    @classmethod
    def _names(cls, v: list[str]) -> list[str]:
        out = [c.strip() for c in v]
        if any(not c or len(c) > 80 for c in out):
            raise ValueError("each category name must be 1-80 characters")
        if len({c.lower() for c in out}) != len(out):
            raise ValueError("category names must be unique")
        return out


class MixRequest(BaseModel):
    storeType: str = Field(min_length=1, max_length=100)
    scenarioName: str = Field(min_length=1, max_length=120)
    description: str = Field(min_length=3, max_length=1000)
    dayType: Literal["weekday", "weekend", "custom"] = "weekday"


class MixRange(BaseModel):
    base: float
    low: float
    high: float


class CategorySuggestion(BaseModel):
    name: str
    weight: float
    low: float
    high: float
    type: Literal["destination", "impulse"]
    rationale: str
    sources: list[str]
    confidence: Literal["low", "medium", "high"]


class WeightSuggestion(BaseModel):
    status: Literal["ai-suggested", "default-fallback"]
    categories: list[CategorySuggestion]
    model: str | None
    generatedAt: str
    inputs: WeightsRequest
    error: str | None = None


class MixSuggestion(BaseModel):
    status: Literal["ai-suggested", "default-fallback"]
    missionMix: dict[str, MixRange]
    rationale: str
    model: str | None
    generatedAt: str
    inputs: MixRequest
    error: str | None = None


# --------------------------------------------------------------------------------------------------------------------
# Prompts and output schemas
# --------------------------------------------------------------------------------------------------------------------

_RULES = """Rules:
- For every number give a base value and a plausible low and high, with low <= base <= high.
- Keep rationales to one short sentence, specific to the input.
- Never estimate behaviour values (walking speed, stop probability, dwell time, crowd tolerance).
- Never invent a source, a statistic or a URL."""

MIX_SYSTEM = """You help a store designer set up a shopper simulation. Estimate the mission mix (share of shoppers on
each of four shopping missions) for a custom scenario the designer describes. Shoppers differ by mission only:
- quick: a quick trip for a known item. High goal orientation, low engagement.
- considered: a considered purchase, comparing options. High goal orientation, high engagement.
- exploratory: browsing without a fixed goal, open to discovery. Low goal orientation, moderate engagement.
- social: shopping as a social or leisure outing, often in a group. Low goal orientation, high engagement.
A generic baseline is 32 / 43 / 14 / 11 (weak evidence from a hypermarket survey). Shift it for what the scenario
describes (an event, a promotion, a season...) and say why. Do NOT adjust for the store's location: the simulation
applies location separately, and doing it here would count it twice.
""" + _RULES

WEIGHTS_SYSTEM = """You help a store designer set up a shopper simulation. Estimate the relative demand weight of each
product category in the store, on a 0-100 scale (they will be normalised to sum to 100). Classify each category as
'destination' (shoppers come in for it) or 'impulse' (mostly bought when seen).
- Return every given category exactly once, spelled exactly as given.
- In 'sources', list only real publications or datasets you are confident exist; otherwise return an empty list.
- Use 'low' confidence unless you have specific evidence for this store type and market.
""" + _RULES

_RANGE = {"type": "object", "properties": {"base": {"type": "number"}, "low": {"type": "number"}, "high": {"type": "number"}}, "required": ["base", "low", "high"], "additionalProperties": False}

MIX_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "missionMix": {"type": "object", "properties": {m: _RANGE for m in MISSIONS}, "required": list(MISSIONS), "additionalProperties": False},
        "rationale": {"type": "string"},
    },
    "required": ["missionMix", "rationale"],
    "additionalProperties": False,
}

WEIGHTS_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "categories": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "name": {"type": "string"},
                    "weight": {"type": "number"},
                    "low": {"type": "number"},
                    "high": {"type": "number"},
                    "type": {"type": "string", "enum": ["destination", "impulse"]},
                    "rationale": {"type": "string"},
                    "sources": {"type": "array", "items": {"type": "string"}},
                    "confidence": {"type": "string", "enum": ["low", "medium", "high"]},
                },
                "required": ["name", "weight", "low", "high", "type", "rationale", "sources", "confidence"],
                "additionalProperties": False,
            },
        },
    },
    "required": ["categories"],
    "additionalProperties": False,
}


# --------------------------------------------------------------------------------------------------------------------
# Normalisation of the model's answers
# --------------------------------------------------------------------------------------------------------------------

def _ordered(low: float, base: float, high: float, lo: float = 0.0, hi: float = float("inf")) -> tuple[float, float, float]:
    """Clamp to [lo, hi] and force low <= base <= high."""
    base = min(hi, max(lo, base))
    low = min(base, max(lo, low))
    high = max(base, min(hi, high))
    return low, base, high


def _largest_remainder(values: dict[str, float], total: int = 100) -> dict[str, int]:
    s = sum(values.values())
    if s <= 0:
        even = {k: total // len(values) for k in values}
        even[next(iter(values))] += total - sum(even.values())
        return even
    exact = {k: v / s * total for k, v in values.items()}
    out = {k: int(v) for k, v in exact.items()}
    for k in sorted(exact, key=lambda k: exact[k] - out[k], reverse=True)[: total - sum(out.values())]:
        out[k] += 1
    return out


def normalise_mix(raw: dict[str, Any], req: MixRequest, model: str) -> MixSuggestion:
    """Mix bases become integers summing to 100; every range is ordered and within 0-100."""
    mix_raw = raw["missionMix"]
    bases = {m: max(0.0, float(mix_raw[m]["base"])) for m in MISSIONS}
    scale = 100 / sum(bases.values()) if sum(bases.values()) > 0 else 0
    ints = _largest_remainder(bases)
    mix: dict[str, MixRange] = {}
    for m in MISSIONS:
        lo, b, hi = _ordered(float(mix_raw[m]["low"]) * scale, ints[m], float(mix_raw[m]["high"]) * scale, 0, 100)
        mix[m] = MixRange(base=b, low=round(lo), high=round(hi))
    return MixSuggestion(status="ai-suggested", missionMix=mix, rationale=str(raw.get("rationale", ""))[:400], model=model, generatedAt=_now(), inputs=req)


def normalise_weights(raw: dict[str, Any], req: WeightsRequest, model: str) -> WeightSuggestion:
    """Weights sum to 100, ranges are ordered, and exactly the requested categories come back (a missing one gets the
    mean weight, labelled; extras are dropped)."""
    by_name = {str(c["name"]).strip().lower(): c for c in raw["categories"]}
    found = [by_name.get(n.lower()) for n in req.categories]
    known = [float(c["weight"]) for c in found if c is not None]
    mean_w = (sum(known) / len(known)) if known else 1.0
    weights = [max(0.0, float(c["weight"])) if c is not None else mean_w for c in found]
    total = sum(weights)
    k = 100 / total if total > 0 else 0
    cats: list[CategorySuggestion] = []
    for name, c, w in zip(req.categories, found, weights):
        base = w * k if total > 0 else 100 / len(req.categories)
        if c is None:
            cats.append(CategorySuggestion(name=name, weight=round(base, 1), low=round(base * (1 - FALLBACK_RANGE), 1), high=round(base * (1 + FALLBACK_RANGE), 1),
                                           type="destination", rationale="Not returned by the model; mean weight used.", sources=[], confidence="low"))
            continue
        lo, b, hi = _ordered(float(c["low"]) * k, base, float(c["high"]) * k, 0, 100)
        cats.append(CategorySuggestion(name=name, weight=round(b, 1), low=round(lo, 1), high=round(hi, 1), type=c["type"], rationale=str(c["rationale"])[:300],
                                       sources=[str(s)[:300] for s in c.get("sources", [])][:5], confidence=c["confidence"]))
    return WeightSuggestion(status="ai-suggested", categories=cats, model=model, generatedAt=_now(), inputs=req)


def fallback_mix(req: MixRequest, error: str) -> MixSuggestion:
    """Documented default: the survey-proxy mix (32/43/14/11) with ±25% ranges."""
    return MixSuggestion(
        status="default-fallback",
        missionMix={m: MixRange(base=v, low=round(v * (1 - FALLBACK_RANGE)), high=round(v * (1 + FALLBACK_RANGE))) for m, v in DEFAULT_MIX.items()},
        rationale="Default mix: survey-weight proxy (Anić, Radas & Miller 2008). Weak evidence.",
        model=None, generatedAt=_now(), inputs=req, error=error,
    )


def fallback_weights(req: WeightsRequest, error: str) -> WeightSuggestion:
    """Documented default: equal category weights with ±25% ranges."""
    eq = 100 / len(req.categories)
    return WeightSuggestion(
        status="default-fallback",
        categories=[CategorySuggestion(name=n, weight=round(eq, 1), low=round(eq * (1 - FALLBACK_RANGE), 1), high=round(eq * (1 + FALLBACK_RANGE), 1), type="destination",
                                       rationale="Equal weights: no evidence available.", sources=[], confidence="low") for n in req.categories],
        model=None, generatedAt=_now(), inputs=req, error=error,
    )


# --------------------------------------------------------------------------------------------------------------------
# The call
# --------------------------------------------------------------------------------------------------------------------

class _Failed(Exception):
    """A call that should fall back; the message is shown to the user."""


def _call(system: str, schema: dict[str, Any], user: str, client_factory: ClientFactory | None) -> tuple[dict[str, Any], str]:
    """One structured Claude call. Returns (parsed JSON, serving model) or raises _Failed with a user-facing reason."""
    try:
        client = (client_factory or default_client)()
        response = client.beta.messages.create(
            model=MODEL,
            max_tokens=16000,
            betas=["server-side-fallback-2026-07-01"],
            fallbacks="default",  # on a policy decline the API retries on a fallback model inside the same call
            output_config={"effort": "medium", "format": {"type": "json_schema", "schema": schema}},
            system=system,
            messages=[{"role": "user", "content": user}],
        )
    except anthropic.AuthenticationError:
        raise _Failed("The backend has no valid API key (set ANTHROPIC_API_KEY where the backend runs).")
    except anthropic.RateLimitError:
        raise _Failed("The AI service is rate-limited; try again in a minute.")
    except anthropic.APIStatusError as e:
        raise _Failed(f"The AI service returned an error ({e.status_code}).")
    except anthropic.APIConnectionError:
        raise _Failed("Could not reach the AI service.")
    except anthropic.AnthropicError as e:
        raise _Failed(f"AI client not configured: {e}"[:300])
    except TypeError as e:
        # The SDK raises a plain TypeError ("Could not resolve authentication method") when no credential is set.
        if "authentication" in str(e).lower():
            raise _Failed("AI client not configured: no API key (set ANTHROPIC_API_KEY where the backend runs).")
        logger.exception("suggest: unexpected client error")
        raise _Failed("Unexpected error calling the AI service.")
    except Exception:  # the endpoints must always answer with the labelled fallback, never a 500
        logger.exception("suggest: unexpected error")
        raise _Failed("Unexpected error calling the AI service.")

    if response.stop_reason == "refusal":
        raise _Failed("The AI model declined the request.")
    if response.stop_reason == "max_tokens":
        raise _Failed("The AI answer was cut off.")
    text = next((b.text for b in response.content if getattr(b, "type", None) == "text"), None)
    if not text:
        raise _Failed("The AI answer had no content.")
    try:
        return json.loads(text), getattr(response, "model", MODEL) or MODEL
    except json.JSONDecodeError:
        raise _Failed("The AI answer did not match the expected format (JSONDecodeError).")


_FORMAT_ERRORS = (KeyError, TypeError, ValueError, ValidationError)


def suggest_mix(req: MixRequest, client_factory: ClientFactory | None = None) -> MixSuggestion:
    user = json.dumps({"storeType": req.storeType, "scenario": req.scenarioName, "description": req.description, "dayType": req.dayType}, ensure_ascii=False)
    try:
        raw, model = _call(MIX_SYSTEM, MIX_SCHEMA, user, client_factory)
        return normalise_mix(raw, req, model)
    except _Failed as e:
        return fallback_mix(req, str(e))
    except _FORMAT_ERRORS as e:
        return fallback_mix(req, f"The AI answer did not match the expected format ({type(e).__name__}).")


def suggest_weights(req: WeightsRequest, client_factory: ClientFactory | None = None) -> WeightSuggestion:
    user = json.dumps({"storeType": req.storeType, "location": req.location or "Singapore", "categories": req.categories}, ensure_ascii=False)
    try:
        raw, model = _call(WEIGHTS_SYSTEM, WEIGHTS_SCHEMA, user, client_factory)
        return normalise_weights(raw, req, model)
    except _Failed as e:
        return fallback_weights(req, str(e))
    except _FORMAT_ERRORS as e:
        return fallback_weights(req, f"The AI answer did not match the expected format ({type(e).__name__}).")
