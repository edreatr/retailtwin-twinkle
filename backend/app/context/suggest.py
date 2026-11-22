"""AI suggestion of the mission mix and category weights for a store (docs/MODEL.md, "Context and AI suggestions").

The model suggests ONLY the mission mix and relative category weights, each with a low/high range, never behaviour
values (speed, stop chance, dwell): those come from the cited model in frontend/src/domain/model.ts. The answer is a
hypothesis for the user to edit and replace with measured counts. The API key is read from the environment
(ANTHROPIC_API_KEY) on the backend; it never reaches the front end. Any failure returns the documented defaults,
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


class SuggestRequest(BaseModel):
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


class ContextSuggestion(BaseModel):
    status: Literal["ai-suggested", "default-fallback"]
    missionMix: dict[str, MixRange]
    mixRationale: str
    categories: list[CategorySuggestion]
    model: str | None
    generatedAt: str
    inputs: SuggestRequest
    error: str | None = None


# --------------------------------------------------------------------------------------------------------------------
# Prompt and output schema
# --------------------------------------------------------------------------------------------------------------------

SYSTEM = """You help a store designer set up a shopper simulation. You estimate two inputs only:
1. the mission mix: the share of shoppers on each of four shopping missions;
2. the relative demand weight of each product category in the store.

You never estimate behaviour values such as walking speed, stop probability, dwell time or crowd tolerance; the
simulation takes those from a separate, cited model.

The four missions (shoppers differ by mission only, not by demographics):
- quick: a quick trip for a known item. High goal orientation, low engagement.
- considered: a considered purchase, comparing options. High goal orientation, high engagement.
- exploratory: browsing without a fixed goal, open to discovery. Low goal orientation, moderate engagement.
- social: shopping as a social or leisure outing, often in a group. Low goal orientation, high engagement.
A generic survey-weight proxy for these four is 32 / 43 / 14 / 11 (weak evidence from a hypermarket survey). Adjust it
for the store type and location you are given, and say why.

Category weights are relative demand on a 0-100 scale across the given categories (they will be normalised to sum to
100). Classify each category as 'destination' (shoppers come in for it) or 'impulse' (mostly bought when seen).

Rules:
- Return every given category exactly once, with its name spelled exactly as given.
- For every number give a base value and a plausible low and high, with low <= base <= high.
- Keep rationales short (one or two sentences) and specific to this store type and location.
- In 'sources', list only real publications or datasets you are confident exist and that bear on the number. If you
  are not confident, return an empty list. Never invent a source, a statistic or a URL. The user will verify sources.
- Use 'low' confidence unless you have specific evidence for this store type and market."""

_RANGE = {"type": "object", "properties": {"base": {"type": "number"}, "low": {"type": "number"}, "high": {"type": "number"}}, "required": ["base", "low", "high"], "additionalProperties": False}

OUTPUT_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "missionMix": {"type": "object", "properties": {m: _RANGE for m in MISSIONS}, "required": list(MISSIONS), "additionalProperties": False},
        "mixRationale": {"type": "string"},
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
    "required": ["missionMix", "mixRationale", "categories"],
    "additionalProperties": False,
}


def _user_message(req: SuggestRequest) -> str:
    return json.dumps({"storeType": req.storeType, "location": req.location or "Singapore", "categories": req.categories}, ensure_ascii=False)


# --------------------------------------------------------------------------------------------------------------------
# Validation and normalisation of the model's answer
# --------------------------------------------------------------------------------------------------------------------

def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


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


def normalise(raw: dict[str, Any], req: SuggestRequest, model: str) -> ContextSuggestion:
    """Validate the model's JSON and normalise it: mix bases are integers summing to 100, category weights sum to 100,
    every range is ordered, and exactly the requested categories come back (missing ones get the mean weight, labelled)."""
    mix_raw = raw["missionMix"]
    bases = {m: max(0.0, float(mix_raw[m]["base"])) for m in MISSIONS}
    scale = 100 / sum(bases.values()) if sum(bases.values()) > 0 else 0
    ints = _largest_remainder(bases)
    mix: dict[str, MixRange] = {}
    for m in MISSIONS:
        lo, b, hi = _ordered(float(mix_raw[m]["low"]) * scale, ints[m], float(mix_raw[m]["high"]) * scale, 0, 100)
        mix[m] = MixRange(base=b, low=round(lo), high=round(hi))

    by_name = {str(c["name"]).strip().lower(): c for c in raw["categories"]}
    found = [by_name.get(n.lower()) for n in req.categories]
    known = [float(c["weight"]) for c in found if c is not None]
    mean_w = (sum(known) / len(known)) if known else 1.0
    weights = [max(0.0, float(c["weight"])) if c is not None else mean_w for c in found]
    total = sum(weights)
    k = 100 / total if total > 0 else 0
    cats: list[CategorySuggestion] = []
    for name, c, w in zip(req.categories, found, weights):
        if total <= 0:
            w = 100 / len(req.categories)
        if c is None:
            base = w * k if total > 0 else w
            cats.append(CategorySuggestion(name=name, weight=round(base, 1), low=round(base * (1 - FALLBACK_RANGE), 1), high=round(base * (1 + FALLBACK_RANGE), 1),
                                           type="destination", rationale="Not returned by the model; mean weight used.", sources=[], confidence="low"))
            continue
        base = w * k if total > 0 else w
        lo, b, hi = _ordered(float(c["low"]) * k, base, float(c["high"]) * k, 0, 100)
        cats.append(CategorySuggestion(name=name, weight=round(b, 1), low=round(lo, 1), high=round(hi, 1), type=c["type"], rationale=str(c["rationale"])[:600],
                                       sources=[str(s)[:300] for s in c.get("sources", [])][:5], confidence=c["confidence"]))
    return ContextSuggestion(status="ai-suggested", missionMix=mix, mixRationale=str(raw.get("mixRationale", ""))[:800], categories=cats, model=model,
                             generatedAt=_now(), inputs=req, error=None)


def fallback(req: SuggestRequest, error: str) -> ContextSuggestion:
    """The documented defaults: survey-proxy mix (32/43/14/11) and equal category weights, ±25% ranges."""
    eq = 100 / len(req.categories)
    return ContextSuggestion(
        status="default-fallback",
        missionMix={m: MixRange(base=v, low=round(v * (1 - FALLBACK_RANGE)), high=round(v * (1 + FALLBACK_RANGE))) for m, v in DEFAULT_MIX.items()},
        mixRationale="Default mix: survey-weight proxy (Anić, Radas & Miller 2008). Weak evidence. Ranges are ±25%, an assumption.",
        categories=[CategorySuggestion(name=n, weight=round(eq, 1), low=round(eq * (1 - FALLBACK_RANGE), 1), high=round(eq * (1 + FALLBACK_RANGE), 1), type="destination",
                                       rationale="Equal weights: no evidence available. Replace with measured counts.", sources=[], confidence="low") for n in req.categories],
        model=None,
        generatedAt=_now(),
        inputs=req,
        error=error,
    )


# --------------------------------------------------------------------------------------------------------------------
# The call
# --------------------------------------------------------------------------------------------------------------------

def default_client() -> anthropic.Anthropic:
    # Reads ANTHROPIC_API_KEY (or another configured credential) from the backend environment.
    return anthropic.Anthropic(timeout=180.0, max_retries=1)


ClientFactory = Callable[[], Any]


def suggest(req: SuggestRequest, client_factory: ClientFactory | None = None) -> ContextSuggestion:
    try:
        client = (client_factory or default_client)()
        response = client.beta.messages.create(
            model=MODEL,
            max_tokens=16000,
            betas=["server-side-fallback-2026-07-01"],
            fallbacks="default",  # on a policy decline the API retries on a fallback model inside the same call
            output_config={"effort": "medium", "format": {"type": "json_schema", "schema": OUTPUT_SCHEMA}},
            system=SYSTEM,
            messages=[{"role": "user", "content": _user_message(req)}],
        )
    except anthropic.AuthenticationError:
        return fallback(req, "The backend has no valid API key (set ANTHROPIC_API_KEY where the backend runs).")
    except anthropic.RateLimitError:
        return fallback(req, "The AI service is rate-limited; try again in a minute.")
    except anthropic.APIStatusError as e:
        return fallback(req, f"The AI service returned an error ({e.status_code}).")
    except anthropic.APIConnectionError:
        return fallback(req, "Could not reach the AI service.")
    except anthropic.AnthropicError as e:
        return fallback(req, f"AI client not configured: {e}"[:300])
    except TypeError as e:
        # The SDK raises a plain TypeError ("Could not resolve authentication method") when no credential is set.
        if "authentication" in str(e).lower():
            return fallback(req, "AI client not configured: no API key (set ANTHROPIC_API_KEY where the backend runs).")
        logger.exception("context suggest: unexpected client error")
        return fallback(req, "Unexpected error calling the AI service.")
    except Exception:  # the endpoint must always answer with the labelled fallback, never a 500
        logger.exception("context suggest: unexpected error")
        return fallback(req, "Unexpected error calling the AI service.")

    if response.stop_reason == "refusal":
        return fallback(req, "The AI model declined the request.")
    if response.stop_reason == "max_tokens":
        return fallback(req, "The AI answer was cut off.")
    text = next((b.text for b in response.content if getattr(b, "type", None) == "text"), None)
    if not text:
        return fallback(req, "The AI answer had no content.")
    try:
        return normalise(json.loads(text), req, getattr(response, "model", MODEL) or MODEL)
    except (json.JSONDecodeError, KeyError, TypeError, ValueError, ValidationError) as e:
        return fallback(req, f"The AI answer did not match the expected format ({type(e).__name__}).")
